"""Generate the comment slot files from the scenario matrix, and the blind labelling files.

Run from the repository root:
    uv run dataset/scripts/generate_slots.py slots
    uv run dataset/scripts/generate_slots.py labelling

Outputs are written to dataset/data/.

The slot files are the authoring record: fill in `text` for each row. The labelling
files contain only `id` and `text`, shuffled, so labelling is blind to the intended cell.
"""

import argparse
import csv
import random
import sys
from collections import Counter
from pathlib import Path

SEED = 2026_11_12
ROOT = Path(__file__).resolve().parents[1]
DATA_DIR = ROOT / "data"

TYPES = ("bug", "feature_request", "other")

# Topic -> (bug, feature_request, other), copied from design/scenario-matrix.md
MATRIX = {
    "test": {
        "general_feedback": (0, 5, 95),
        "review_requirements": (10, 25, 15),
        "moderation_and_ratings": (8, 20, 20),
        "usability": (6, 15, 20),
        "discovery": (8, 12, 18),
        "data_accuracy": (8, 10, 15),
        "site_reliability": (30, 0, 10),
        "account_access": (10, 7, 13),
        "ai_content": (0, 6, 14),
    },
    "tuning": {
        "general_feedback": (0, 1, 24),
        "review_requirements": (2, 6, 4),
        "moderation_and_ratings": (2, 5, 5),
        "usability": (1, 4, 5),
        "discovery": (2, 3, 4),
        "data_accuracy": (2, 3, 3),
        "site_reliability": (8, 0, 3),
        "account_access": (3, 2, 3),
        "ai_content": (0, 1, 4),
    },
}

STYLES = {
    "test": {
        "plain": 100, "terse": 80, "casual_typos": 50, "multi_issue": 40, "long": 30,
        "profanity": 20, "sarcastic": 20, "film_review": 20, "misclick": 10,
        "bare_title": 10, "non_english": 10, "pii": 10,
    },
    "tuning": {
        "plain": 25, "terse": 20, "casual_typos": 12, "multi_issue": 10, "long": 8,
        "profanity": 5, "sarcastic": 5, "film_review": 5, "misclick": 3,
        "bare_title": 2, "non_english": 3, "pii": 2,
    },
}

ID_PREFIX = {"tuning": "U", "test": "T"}
GENERAL = "general_feedback"
GENERAL_ONLY_STYLES = ("film_review", "misclick", "bare_title")
PII_MIN_TOPICS = {"test": 4, "tuning": 2}

SLOT_FIELDS = ["id", "set", "intended_topic", "intended_type", "style", "note", "text"]


def build_cells(set_name):
    cells = []
    for topic, counts in MATRIX[set_name].items():
        for comment_type, n in zip(TYPES, counts):
            cells += [{"intended_topic": topic, "intended_type": comment_type}] * n
    return [dict(c) for c in cells]


def take(rng, slots, eligible, n, style):
    pool = [s for s in slots if s["style"] is None and eligible(s)]
    if len(pool) < n:
        sys.exit(f"Not enough eligible slots for {style}: need {n}, have {len(pool)}")
    for s in rng.sample(pool, n):
        s["style"] = style


def assign_styles(rng, set_name, slots):
    quota = dict(STYLES[set_name])
    for s in slots:
        s["style"] = None

    # Most restricted styles first, so they always find eligible slots.
    for style in GENERAL_ONLY_STYLES:
        take(rng, slots, lambda s: s["intended_topic"] == GENERAL and s["intended_type"] == "other",
             quota.pop(style), style)
    for style in ("sarcastic", "multi_issue"):
        take(rng, slots, lambda s: s["intended_topic"] != GENERAL, quota.pop(style), style)

    # PII round-robin across shuffled topics, so it spans as many topics as possible.
    topics = sorted({s["intended_topic"] for s in slots})
    rng.shuffle(topics)
    for i in range(quota.pop("pii")):
        topic = topics[i % len(topics)]
        take(rng, slots, lambda s, t=topic: s["intended_topic"] == t, 1, "pii")

    remaining = [style for style, n in quota.items() for _ in range(n)]
    rng.shuffle(remaining)
    for s, style in zip([s for s in slots if s["style"] is None], remaining):
        s["style"] = style


def mark_near_request(rng, slots):
    """Flag a third (rounded up) of each topic's `other` slots as complaints close to a request."""
    for topic in sorted({s["intended_topic"] for s in slots} - {GENERAL}):
        others = [s for s in slots if s["intended_topic"] == topic and s["intended_type"] == "other"]
        for s in rng.sample(others, -(-len(others) // 3)):
            s["note"] = "near_request"


def validate(set_name, slots):
    expected_cells = Counter(
        (t, ty) for t, counts in MATRIX[set_name].items() for ty, n in zip(TYPES, counts) for _ in range(n)
    )
    assert Counter((s["intended_topic"], s["intended_type"]) for s in slots) == expected_cells
    assert Counter(s["style"] for s in slots) == Counter(STYLES[set_name])
    for s in slots:
        if s["style"] in GENERAL_ONLY_STYLES:
            assert s["intended_topic"] == GENERAL and s["intended_type"] == "other", s
        if s["style"] in ("sarcastic", "multi_issue"):
            assert s["intended_topic"] != GENERAL, s
    pii_topics = {s["intended_topic"] for s in slots if s["style"] == "pii"}
    assert len(pii_topics) >= PII_MIN_TOPICS[set_name], pii_topics
    assert len({s["id"] for s in slots}) == len(slots)


def generate_slots(set_name, rng):
    slots = build_cells(set_name)
    assign_styles(rng, set_name, slots)
    for s in slots:
        s.setdefault("note", "")
    mark_near_request(rng, slots)
    # Shuffle before numbering, so an ID reveals nothing about its cell.
    rng.shuffle(slots)
    for i, s in enumerate(slots, 1):
        s.update(id=f"{ID_PREFIX[set_name]}-{i:04d}", set=set_name, text="")
    validate(set_name, slots)
    return slots


def write_csv(path, fields, rows):
    with open(path, "w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=fields, extrasaction="ignore")
        writer.writeheader()
        writer.writerows(rows)


def cmd_slots(force):
    rng = random.Random(SEED)
    for set_name in ("tuning", "test"):
        path = DATA_DIR / f"slots-{set_name}.csv"
        if path.exists() and not force:
            sys.exit(f"{path.name} exists and may hold written comments. Use --force to overwrite.")
        slots = generate_slots(set_name, rng)
        write_csv(path, SLOT_FIELDS, slots)
        print(f"Wrote {len(slots)} slots to {path.name}")


def cmd_labelling():
    rng = random.Random(SEED + 1)
    for set_name in ("tuning", "test"):
        with open(DATA_DIR / f"slots-{set_name}.csv", encoding="utf-8") as f:
            slots = list(csv.DictReader(f))
        missing = [s["id"] for s in slots if not s["text"].strip()]
        if missing:
            sys.exit(f"{set_name}: {len(missing)} slots have no text yet, e.g. {missing[:5]}")
        rng.shuffle(slots)
        path = DATA_DIR / f"labelling-{set_name}.csv"
        write_csv(path, ["id", "text"], slots)
        print(f"Wrote {len(slots)} comments to {path.name}")


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="command", required=True)
    slots = sub.add_parser("slots", help="Generate empty slot files from the matrix")
    slots.add_argument("--force", action="store_true", help="Overwrite existing slot files")
    sub.add_parser("labelling", help="Export shuffled id + text files for blind labelling")
    args = parser.parse_args()
    if args.command == "slots":
        cmd_slots(args.force)
    else:
        cmd_labelling()


if __name__ == "__main__":
    main()
