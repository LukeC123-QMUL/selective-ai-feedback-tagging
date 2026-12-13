# /// script
# requires-python = ">=3.11"
# dependencies = ["boto3>=1.35"]
# ///
"""Regenerate checker-flagged comments using the checker's reason as feedback, then re-check.

Run from the repository root:
    uv run dataset/scripts/autofix.py --rounds 2

Round 0 targets: every current checker mismatch, plus calibration disagreements (Luke passed,
checker flagged) whose text is unchanged. Each round regenerates the targets and re-checks them.
"""
import argparse, csv, json, subprocess, sys
from pathlib import Path

SCRIPTS_DIR = Path(__file__).resolve().parent
ROOT = SCRIPTS_DIR.parent
DATA_DIR = ROOT / "data"
CHECKER_RECORDS_DIR = ROOT / "records" / "checker"
GENERATION_RECORDS_DIR = ROOT / "records" / "generation"
RUNS_DIR = ROOT / "records" / "model-runs"


def load(path):
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}


def current_text(set_name):
    with open(DATA_DIR / f"slots-{set_name}.csv", encoding="utf-8") as f:
        return {r["id"]: r["text"] for r in csv.DictReader(f)}


def targets(set_name):
    text = current_text(set_name)
    out = {}
    for path in (
        CHECKER_RECORDS_DIR / f"checker-{set_name}.json",
        CHECKER_RECORDS_DIR / "checker-calibration.json",
    ):
        for i, c in load(path).items():
            if i in text and c["verdict"] == "mismatch" and c["text"] == text[i]:
                out[i] = c["reason"]
    return out


def run(*args):
    r = subprocess.run(["uv", "run", "-q", *args], cwd=SCRIPTS_DIR, capture_output=True, text=True)
    print((r.stdout + r.stderr).strip().splitlines()[-1] if (r.stdout + r.stderr).strip() else "")
    if r.returncode:
        sys.exit(r.stderr)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--rounds", type=int, default=2)
    args = ap.parse_args()
    history_path = GENERATION_RECORDS_DIR / "autofix-history.json"
    history = load(history_path)
    for rnd in range(1, args.rounds + 1):
        for set_name in ("tuning", "test"):
            t = targets(set_name)
            print(f"round {rnd} {set_name}: {len(t)} flagged")
            if not t:
                continue
            fb = {i: f"A checker found this mismatch with the slot's tags: {why} Rewrite so the comment clearly fits its topic, type, style and note." for i, why in t.items()}
            fb_path = RUNS_DIR / f"autofix-feedback-{set_name}-r{rnd}.json"
            fb_path.write_text(json.dumps(fb, indent=1, ensure_ascii=False), encoding="utf-8")
            run("generate_comments.py", "generate", "--set", set_name, "--batch-size", "5", "--feedback-file", str(fb_path))
            run("check_comments.py", "screen", "--set", set_name, "--ids", ",".join(t))
            history.setdefault(set_name, {})[f"round{rnd}"] = sorted(t)
    history_path.write_text(json.dumps(history, indent=1), encoding="utf-8")
    for set_name in ("tuning", "test"):
        print(f"remaining {set_name}: {len(targets(set_name))} {sorted(targets(set_name))}")


if __name__ == "__main__":
    main()
