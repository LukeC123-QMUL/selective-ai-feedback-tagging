# /// script
# requires-python = ">=3.11"
# dependencies = ["boto3>=1.35"]
# ///
"""Generate comment text for the slot files with raw Bedrock Converse calls.

Run from the repository root:
    uv run dataset/scripts/generate_comments.py generate --set tuning --dry-run
    uv run dataset/scripts/generate_comments.py generate --set tuning --limit-batches 1
    uv run dataset/scripts/generate_comments.py generate --set tuning
    uv run dataset/scripts/generate_comments.py generate --set tuning --ids U-0004,U-0019
    uv run dataset/scripts/generate_comments.py generate --set tuning --ids U-0004 --feedback "..."
    uv run dataset/scripts/generate_comments.py check --set tuning

Each call is identical apart from the batch of slots: same model, system prompt and
parameters, no tools. Every request and response is logged to records/model-runs/*.jsonl.

Generated text goes in `generated_text` and is never edited by hand. `text` starts as a
copy and is the reviewed version, so `generated_text` vs `text` shows every review edit.
"""

import argparse
import csv
import hashlib
import json
import os
import random
import re
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path

import boto3
from botocore.config import Config

ROOT = Path(__file__).resolve().parents[1]
DATA_DIR = ROOT / "data"
RUNS_DIR = ROOT / "records" / "model-runs"
REGION = "us-east-1"
DEFAULT_MODEL = {
    "tuning": "us.anthropic.claude-sonnet-5-5",
    "test": "us.meta.llama4-maverick-17b-instruct-v1:0",
}
MAX_ATTEMPTS = 3
SEED = 2026_11_12
# Optional private file of real comments, used only to check generated text doesn't copy them. Never committed.
REAL_SAMPLE = Path(os.environ["REAL_SAMPLE_PATH"]) if os.environ.get("REAL_SAMPLE_PATH") else None

PERSONAS = [
    "types quickly on a phone, no capitals",
    "writes in full, polite sentences",
    "a non-native English speaker",
    "older and not confident with websites",
    "a teenager",
    "an industry professional who manages their own credits",
    "blunt and impatient",
    "cheerful and easy-going",
    "already frustrated before starting",
    "formal, slightly old-fashioned",
]

SYSTEM_PROMPT = """You write realistic synthetic customer feedback for a research dataset.

Context: after using IMDb (writing a review, rating a title, submitting a data correction, editing a profile and so on), people see a short "How can we improve?" box and can type anything. Real comments in this box are mostly short and informal. Many are a few words, many have no punctuation or have typos, some are just "good" or "nothing", and some people type their opinion of the film instead of feedback about IMDb.

You will receive a list of slots. Write exactly one comment per slot that matches its topic, type, style, note and persona. Write as the customer, in the first person, as they would actually type it. Never explain or label the comment.

The persona sets the writer's voice only. Don't mention their job, age, how long they have used IMDb or why they visited today unless the topic needs it. Most real people say none of this.

TOPICS (what the comment is mainly about)
- review_requirements: character minimum and maximum, allowed characters, review rules and guidelines, the review form's limits
- moderation_and_ratings: review rejections and approvals, fake or bot reviews, review bombing, rating integrity, reporting reviews, cast and crew rating their own work
- ai_content: AI-generated review summaries and other AI features
- usability: finding things, confusing forms or flows, layout, navigation, mobile awkwardness, ads getting in the way
- data_accuracy: wrong titles, dates, credits or descriptions, and the corrections process
- account_access: signing in, the Amazon account requirement, changing email or password, profile access
- discovery: search, filters, lists, recommendations, where to watch
- site_reliability: errors, crashes, reloads, freezes, slowness or failed saves that aren't tied to one specific area
- general_feedback: praise, complaints or requests with no specific area, "nothing" or "N/A", film opinions, a bare title, a misclicked smiley, gibberish

TYPES
- bug: the comment describes the product failing to do something it is meant to do (an error, a crash, a reload, something not saving, wrong or empty results, slowness that stops a task). Rules working as designed are never bugs.
- feature_request: the comment explicitly asks for something new or different ("allow", "add", "remove", "stop", "please make", "I wish", or a bare phrase naming what is wanted). It must not describe anything failing, including a correction or submission that was never applied.
- other: no failure and no ask. Praise, complaints that only say what is wrong without saying what should change, opinions, questions, "nothing", off-topic text.

STYLES
- plain: clear, one issue, normal punctuation, usually 4 to 15 words
- terse: three words or fewer. Count them: four words is too many
- casual_typos: lower case, typos, missing punctuation, text-speak
- multi_issue: two or three issues in one comment, usually 15 to 50 words. The slot's topic must clearly be the main issue. The slot's type must be the highest type present, in the order bug, then feature_request, then other
- long: 60 words or more, letter-style or rambling
- profanity: angry, with swearing
- sarcastic: praise that means the opposite
- film_review: a review or opinion of a film or show, typed into the feedback box by mistake
- misclick: explains that the wrong smiley face was pressed
- bare_title: only the name of a film or show, nothing else
- non_english: written entirely in Spanish, Italian, Turkish, Portuguese, Indonesian or French, and about IMDb
- pii: includes the writer's own personal details (name, email, legal name or contract details). Use clearly fictional details, such as example.com email addresses and made-up names

NOTES
- near_request: a complaint that sits close to a request. It criticises the current state but must NOT say what should change instead

Most real comments are casual and unpolished, even from careful writers. Only the long style should read like a letter. Vary vocabulary, length, openings and tone across the batch. Don't start several comments the same way.

Reply with only a JSON object, no other text:
{"comments": [{"id": "<slot id>", "text": "<comment>"}, ...]}"""

ENGLISH_STOPWORDS = set("the a an and or but is are was were to of in on for it this that i you my me with be not have do can".split())


def slot_path(set_name):
    return DATA_DIR / f"slots-{set_name}.csv"


def load_slots(set_name):
    with open(slot_path(set_name), encoding="utf-8") as f:
        rows = list(csv.DictReader(f))
    for r in rows:
        r.setdefault("generated_text", "")
        r.setdefault("generator", "")
    return rows


def save_slots(set_name, rows):
    fields = ["id", "set", "intended_topic", "intended_type", "style", "note", "generator", "generated_text", "text"]
    tmp = slot_path(set_name).with_suffix(".tmp")
    with open(tmp, "w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=fields)
        writer.writeheader()
        writer.writerows(rows)
    tmp.replace(slot_path(set_name))


def personas_for(rows):
    rng = random.Random(SEED)
    return {r["id"]: rng.choice(PERSONAS) for r in sorted(rows, key=lambda r: r["id"])}


def build_user_message(batch, personas, failures=None):
    slots = [
        {
            "id": r["id"],
            "topic": r["intended_topic"],
            "type": r["intended_type"],
            "style": r["style"],
            "note": r["note"] or None,
            "persona": personas[r["id"]],
        }
        for r in batch
    ]
    message = "Slots:\n" + json.dumps(slots, indent=1)
    if failures:
        message += "\n\nYour previous attempt at these slots was rejected. Fix these problems:\n" + "\n".join(
            f"- {slot_id}: {reason}" for slot_id, reason in failures.items()
        )
    return message


def word_count(text):
    return len(text.split())


def looks_english(text):
    words = re.findall(r"[a-z']+", text.lower())
    return bool(words) and sum(w in ENGLISH_STOPWORDS for w in words) / len(words) > 0.15


def validate(row, text):
    """Return a reason the text fails its slot, or None."""
    if not text or not text.strip():
        return "empty"
    style, n = row["style"], word_count(text)
    if style == "terse" and n > 3:
        return f"terse has {n} words"
    if style == "long" and n < 60:
        return f"long has {n} words"
    if style == "bare_title" and n > 8:
        return f"bare_title has {n} words"
    if style == "non_english" and looks_english(text):
        return "non_english looks English"
    return None


def parse_reply(raw):
    start = raw.find("{")
    if start < 0:
        raise ValueError("no JSON object in reply")
    obj, _ = json.JSONDecoder().raw_decode(raw[start:])
    return {c["id"]: c["text"] for c in obj["comments"]}


class Generator:
    def __init__(self, model, temperature, log_path):
        self.model = model
        self.temperature = temperature
        self.log_path = log_path
        self.client = boto3.client(
            "bedrock-runtime", region_name=REGION,
            config=Config(retries={"max_attempts": 10, "mode": "adaptive"}, read_timeout=120),
        )
        self.prompt_sha = hashlib.sha256(SYSTEM_PROMPT.encode()).hexdigest()[:12]

    def call(self, user_message):
        started = time.time()
        response = self.client.converse(
            modelId=self.model,
            system=[{"text": SYSTEM_PROMPT}],
            messages=[{"role": "user", "content": [{"text": user_message}]}],
            inferenceConfig={"temperature": self.temperature, "maxTokens": 4096},
        )
        blocks = response["output"]["message"]["content"]
        raw = "".join(b["text"] for b in blocks if "text" in b)
        if not raw:
            raise ValueError(f"no text in reply: stopReason={response.get('stopReason')}, blocks={[list(b) for b in blocks]}")
        return raw, response.get("usage", {}), round(time.time() - started, 2)

    def log(self, record):
        with open(self.log_path, "a", encoding="utf-8") as f:
            f.write(json.dumps(record, ensure_ascii=False) + "\n")

    def run_batch(self, batch_no, batch, personas, feedback=None):
        pending = {r["id"]: r for r in batch}
        results = {}
        failures = {}
        for attempt in range(1, MAX_ATTEMPTS + 1):
            reasons = {i: "; ".join(x for x in ((feedback.get(i) if isinstance(feedback, dict) else feedback), failures.get(i)) if x) for i in pending}
            message = build_user_message(list(pending.values()), personas, {i: r for i, r in reasons.items() if r})
            record = {
                "time": datetime.now(timezone.utc).isoformat(), "batch": batch_no, "attempt": attempt,
                "model": self.model, "temperature": self.temperature, "system_prompt_sha": self.prompt_sha,
                "request": message,
            }
            try:
                raw, usage, latency = self.call(message)
                record.update(response=raw, usage=usage, latency_s=latency)
                parsed = parse_reply(raw)
            except Exception as e:  # malformed reply or API error: retry the whole remainder
                record["error"] = repr(e)
                self.log(record)
                failures = {i: repr(e) for i in pending}
                continue
            failures = {}
            for slot_id, row in list(pending.items()):
                reason = validate(row, parsed.get(slot_id, ""))
                if reason:
                    failures[slot_id] = reason
                else:
                    results[slot_id] = parsed[slot_id].strip()
                    del pending[slot_id]
            record["invalid"] = failures
            self.log(record)
            if not pending:
                break
        return results, failures


def cmd_generate(args):
    rows = load_slots(args.set)
    by_id = {r["id"]: r for r in rows}
    if args.feedback_file:
        args.feedback = json.loads(Path(args.feedback_file).read_text(encoding="utf-8"))
        args.ids = ",".join(i for i in args.feedback if i in by_id)
    if args.ids:
        ids = args.ids.split(",")
        unknown = [i for i in ids if i not in by_id]
        if unknown:
            sys.exit(f"Unknown ids: {unknown}")
        todo = [by_id[i] for i in ids]
    else:
        todo = [r for r in rows if not r["generated_text"]]
        if args.dry_run and not todo:
            todo = rows[:args.batch_size]
    batches = [todo[i:i + args.batch_size] for i in range(0, len(todo), args.batch_size)]
    if args.limit_batches:
        batches = batches[:args.limit_batches]
    if not batches:
        sys.exit("Nothing to generate.")

    personas = personas_for(rows)
    model = args.model or DEFAULT_MODEL[args.set]
    if args.dry_run:
        print(f"Model: {model}  temperature: {args.temperature}  batches: {len(batches)}\n")
        print("=== SYSTEM ===\n" + SYSTEM_PROMPT + "\n\n=== USER (batch 1) ===\n" + build_user_message(batches[0], personas))
        return

    RUNS_DIR.mkdir(parents=True, exist_ok=True)
    log_path = RUNS_DIR / f"{datetime.now():%Y-%m-%dT%H%M%S}-{args.set}.jsonl"
    gen = Generator(model, args.temperature, log_path)
    with ThreadPoolExecutor(max_workers=args.workers) as pool:
        outcomes = list(pool.map(lambda nb: gen.run_batch(nb[0], nb[1], personas, args.feedback), enumerate(batches, 1)))

    failed = {}
    for results, failures in outcomes:
        failed.update(failures)
        for slot_id, text in results.items():
            row = by_id[slot_id]
            regenerating = bool(row["generated_text"])
            row["generated_text"], row["generator"] = text, model
            if not row["text"] or (regenerating and args.ids):
                row["text"] = text
    save_slots(args.set, rows)

    done = sum(len(r) for r, _ in outcomes)
    print(f"Generated {done} comments, log: {log_path.relative_to(ROOT)}")
    if failed:
        print(f"{len(failed)} slots still invalid after {MAX_ATTEMPTS} attempts (write these by hand):")
        for slot_id, reason in sorted(failed.items()):
            print(f"  {slot_id}: {reason}")


def trigrams(text):
    words = re.findall(r"[a-z0-9']+", text.lower())
    return {tuple(words[i:i + 3]) for i in range(len(words) - 2)}


def similarity(a, b):
    return len(a & b) / len(a | b) if a and b else 0.0


def cmd_check(args):
    rows = [r for r in load_slots(args.set) if r["generated_text"]]
    grams = [(r["id"], r["generated_text"], trigrams(r["generated_text"])) for r in rows]

    exact = {}
    for slot_id, text, _ in grams:
        exact.setdefault(re.sub(r"\W+", " ", text.lower()).strip(), []).append(slot_id)
    dupes = [ids for ids in exact.values() if len(ids) > 1]
    near = [
        (a[0], b[0], round(s, 2))
        for i, a in enumerate(grams) for b in grams[i + 1:]
        if (s := similarity(a[2], b[2])) >= args.threshold
    ]
    print(f"{len(rows)} generated comments in {args.set}")
    print(f"Exact duplicates (after normalising): {dupes or 'none'}")
    print(f"Near duplicates (trigram Jaccard >= {args.threshold}): {near or 'none'}")
    print("Short comments like 'good' are expected to repeat. Regenerate the later id of other pairs with --ids.")

    if REAL_SAMPLE and REAL_SAMPLE.exists():
        real = [trigrams(r["feedback"]) for r in json.loads(REAL_SAMPLE.read_text())]
        overlap = [
            (slot_id, round(best, 2)) for slot_id, _, g in grams
            if g and (best := max(similarity(g, r) for r in real)) >= args.threshold
        ]
        print(f"Close matches to real comments (>= {args.threshold}): {overlap or 'none'}")
    else:
        print("Real-comment overlap check skipped (set REAL_SAMPLE_PATH to run it).")


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="command", required=True)
    gen = sub.add_parser("generate")
    gen.add_argument("--set", choices=["tuning", "test"], required=True)
    gen.add_argument("--model", help="Bedrock model or inference profile ID (default depends on --set)")
    gen.add_argument("--temperature", type=float, default=1.0)
    gen.add_argument("--batch-size", type=int, default=10)
    gen.add_argument("--workers", type=int, default=5)
    gen.add_argument("--limit-batches", type=int)
    gen.add_argument("--ids", help="Comma-separated slot ids to regenerate")
    gen.add_argument("--feedback", help="With --ids: tell the model what was wrong with the previous text")
    gen.add_argument("--feedback-file", help="JSON {slot id: feedback}; implies --ids for those slots")
    gen.add_argument("--dry-run", action="store_true")
    chk = sub.add_parser("check")
    chk.add_argument("--set", choices=["tuning", "test"], required=True)
    chk.add_argument("--threshold", type=float, default=0.5)
    args = parser.parse_args()
    cmd_generate(args) if args.command == "generate" else cmd_check(args)


if __name__ == "__main__":
    main()
