# /// script
# requires-python = ">=3.11"
# dependencies = ["boto3>=1.35"]
# ///
"""Screen generated comments against their intended tags with a raw Bedrock checker model.

Run from the repository root:
    uv run dataset/scripts/check_comments.py calibrate
    uv run dataset/scripts/check_comments.py screen --set test
    uv run dataset/scripts/check_comments.py queue --set test --sample 30

The checker sees the same rules as the review tool plus the full labelling guide. It answers
"match" or "mismatch" per comment. It is a screen, not ground truth: Luke reviews everything it
flags, plus a random sample of what it passes, to estimate what it misses.
"""

import argparse
import csv
import hashlib
import json
import random
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path

import boto3
from botocore.config import Config

from review_tool import RULES

ROOT = Path(__file__).resolve().parents[1]
DATA_DIR = ROOT / "data"
DESIGN_DIR = ROOT / "design"
HUMAN_RECORDS_DIR = ROOT / "records" / "human"
CHECKER_RECORDS_DIR = ROOT / "records" / "checker"
RUNS_DIR = ROOT / "records" / "model-runs"
REGION = "us-east-1"
MODEL = "us.anthropic.claude-sonnet-5-5"
BATCH = 10
SEED = 2026_12_13
GUIDE = (DESIGN_DIR / "labelling-guide.md").read_text(encoding="utf-8")


def rules_text():
    lines = ["TOPICS"]
    for k, r in RULES["topic"].items():
        lines.append(f"- {k}: covers {r['covers']} Not: {r['not']}")
    lines.append("\nTYPES")
    for k, r in RULES["type"].items():
        lines.append(f"- {k}: {r['rule']} Check: {r['check']}")
    lines.append("\nSTYLES (each comment has exactly one style; a long comment may still contain several issues)")
    for k, r in RULES["style"].items():
        lines.append(f"- {k}: {r['rule']}")
    lines.append("\nNOTES")
    for k, r in RULES["note"].items():
        lines.append(f"- {k}: {r['rule']}")
    lines.append("\nEVERY COMMENT")
    lines += [f"- {g}" for g in RULES["general"]]
    return "\n".join(lines)


SYSTEM_PROMPT = f"""You check a synthetic dataset of customer feedback comments. Each comment was written by another model to fit intended tags. Decide whether each comment actually fits its tags.

Judge the comment text alone, as a labeller would. The topic and type must be recognisable from the words alone; if a reader couldn't tell the intended topic or type from the text, that is a mismatch.

Rules:
{rules_text()}

The labelling guide below is the authority for topic and type. Apply its decision rules, precedence and edge cases strictly.

<labelling_guide>
{GUIDE}
</labelling_guide>

For each comment answer "match" if it fits its topic, type, style and note (if any) and reads like a real person typed it. Otherwise answer "mismatch" and list which of these failed: topic, type, style, note, realism. Give a one-sentence reason either way.

Reply with only a JSON object:
{{"results": [{{"id": "<id>", "verdict": "match" | "mismatch", "problems": [...], "reason": "..."}}, ...]}}"""

PROMPT_SHA = hashlib.sha256(SYSTEM_PROMPT.encode()).hexdigest()[:12]


def load_slots(set_name):
    with open(DATA_DIR / f"slots-{set_name}.csv", encoding="utf-8") as f:
        return list(csv.DictReader(f))


def load_json(path):
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}


class Checker:
    def __init__(self, log_name):
        self.client = boto3.client("bedrock-runtime", region_name=REGION,
                                   config=Config(retries={"max_attempts": 10, "mode": "adaptive"}, read_timeout=120))
        RUNS_DIR.mkdir(parents=True, exist_ok=True)
        self.log_path = RUNS_DIR / f"{datetime.now():%Y-%m-%dT%H%M%S}-check-{log_name}.jsonl"

    def check_batch(self, items):
        payload = [{"id": i["id"], "topic": i["topic"], "type": i["type"], "style": i["style"],
                    "note": i["note"] or None, "text": i["text"]} for i in items]
        message = "Comments to check:\n" + json.dumps(payload, indent=1, ensure_ascii=False)
        for attempt in range(1, 4):
            record = {"time": datetime.now(timezone.utc).isoformat(), "attempt": attempt, "model": MODEL,
                      "system_prompt_sha": PROMPT_SHA, "request": message}
            started = time.time()
            try:
                r = self.client.converse(modelId=MODEL, system=[{"text": SYSTEM_PROMPT}],
                                         messages=[{"role": "user", "content": [{"text": message}]}],
                                         inferenceConfig={"maxTokens": 4096})
                raw = "".join(b.get("text", "") for b in r["output"]["message"]["content"])
                record.update(response=raw, usage=r.get("usage"), latency_s=round(time.time() - started, 2))
                obj, _ = json.JSONDecoder().raw_decode(raw[raw.index("{"):])
                out = {x["id"]: x for x in obj["results"]}
                if set(out) >= {i["id"] for i in items}:
                    self._log(record)
                    return {i["id"]: {**out[i["id"]], "text": i["text"]} for i in items}
                record["error"] = "missing ids"
            except Exception as e:
                record["error"] = repr(e)
            self._log(record)
        sys.exit(f"Checker failed on batch starting {items[0]['id']}")

    def _log(self, record):
        with open(self.log_path, "a", encoding="utf-8") as f:
            f.write(json.dumps(record, ensure_ascii=False) + "\n")

    def run(self, items):
        batches = [items[i:i + BATCH] for i in range(0, len(items), BATCH)]
        results = {}
        with ThreadPoolExecutor(max_workers=5) as pool:
            for out in pool.map(self.check_batch, batches):
                results.update(out)
        return results


def item(row, text):
    return {"id": row["id"], "topic": row["intended_topic"], "type": row["intended_type"],
            "style": row["style"], "note": row["note"], "text": text}


def cmd_calibrate(_):
    """Check every comment Luke has reviewed, using the exact text he reviewed."""
    items, human = [], {}
    for set_name in ("tuning", "test"):
        rows = {r["id"]: r for r in load_slots(set_name)}
        for slot_id, rv in load_json(HUMAN_RECORDS_DIR / f"reviews-{set_name}.json").items():
            items.append(item(rows[slot_id], rv["text"]))
            human[slot_id] = rv["verdict"] == "ok"
    results = Checker("calibrate").run(items)
    (CHECKER_RECORDS_DIR / "checker-calibration.json").write_text(json.dumps(results, indent=1, ensure_ascii=False), encoding="utf-8")

    tp = [i for i in human if not human[i] and results[i]["verdict"] == "mismatch"]
    fn = [i for i in human if not human[i] and results[i]["verdict"] == "match"]
    fp = [i for i in human if human[i] and results[i]["verdict"] == "mismatch"]
    tn = [i for i in human if human[i] and results[i]["verdict"] == "match"]
    print(f"Compared on {len(human)} human-reviewed comments")
    print(f"  Luke flagged {len(tp) + len(fn)}: checker also flagged {len(tp)}, missed {len(fn)} {fn}")
    print(f"  Luke passed {len(fp) + len(tn)}: checker also passed {len(tn)}, flagged {len(fp)}")
    print(f"  Agreement {round(100 * (len(tp) + len(tn)) / len(human))}%")
    for i in fn + fp:
        print(f"  {i} human={'ok' if human[i] else 'mismatch'} checker={results[i]['verdict']}: {results[i]['reason']}")


def cmd_screen(args):
    rows = load_slots(args.set)
    reviews = load_json(HUMAN_RECORDS_DIR / f"reviews-{args.set}.json")
    only = set(args.ids.split(",")) if args.ids else None
    todo = [item(r, r["text"]) for r in rows
            if (r["id"] in only if only else not (r["id"] in reviews and reviews[r["id"]]["text"] == r["text"]))]
    results = Checker(f"screen-{args.set}").run(todo)
    path = CHECKER_RECORDS_DIR / f"checker-{args.set}.json"
    existing = load_json(path)
    existing.update(results)
    path.write_text(json.dumps(existing, indent=1, ensure_ascii=False), encoding="utf-8")
    flagged = [i for i, r in results.items() if r["verdict"] == "mismatch"]
    print(f"Checked {len(results)}, flagged {len(flagged)}: {sorted(flagged)}")


def cmd_queue(args):
    checker = load_json(CHECKER_RECORDS_DIR / f"checker-{args.set}.json")
    rows = {r["id"]: r for r in load_slots(args.set)}
    reviews = load_json(HUMAN_RECORDS_DIR / f"reviews-{args.set}.json")
    current = {i: c for i, c in checker.items() if i in rows and c["text"] == rows[i]["text"]
               and not (i in reviews and reviews[i]["text"] == rows[i]["text"])}
    flagged = sorted(i for i, c in current.items() if c["verdict"] == "mismatch")
    passed = sorted(i for i, c in current.items() if c["verdict"] == "match")
    sample = sorted(random.Random(SEED).sample(passed, min(args.sample, len(passed))))
    queue = {"flagged": flagged, "sample_of_passed": sample, "created": datetime.now(timezone.utc).isoformat()}
    (CHECKER_RECORDS_DIR / f"queue-{args.set}.json").write_text(json.dumps(queue, indent=1), encoding="utf-8")
    print(f"Queue: {len(flagged)} flagged + {len(sample)} sampled from {len(passed)} passed")


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("calibrate")
    s = sub.add_parser("screen")
    s.add_argument("--set", choices=["tuning", "test"], required=True)
    s.add_argument("--ids", help="Comma-separated ids to check (default: every unreviewed comment)")
    q = sub.add_parser("queue")
    q.add_argument("--set", choices=["tuning", "test"], required=True)
    q.add_argument("--sample", type=int, default=30)
    args = parser.parse_args()
    {"calibrate": cmd_calibrate, "screen": cmd_screen, "queue": cmd_queue}[args.command](args)


if __name__ == "__main__":
    main()
