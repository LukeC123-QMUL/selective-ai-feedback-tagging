# /// script
# requires-python = ">=3.11"
# dependencies = []
# ///
"""Swipe-style review of generated comments.

Run from the repository root:
    uv run dataset/scripts/review_tool.py --set tuning
    uv run dataset/scripts/review_tool.py --set tuning --port 8800

Binds to 127.0.0.1 only. From a laptop, forward the port first:
    ssh -L 8765:localhost:8765 <dev-desktop>

Reviews are saved to dataset/records/human/reviews-<set>.json after every swipe, so the tab can
be closed at any time. A review is tied to the exact text it was made against: if a comment is
later regenerated or edited, it shows up as unreviewed again.
"""

import argparse
import csv
import json
import threading
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

SCRIPTS_DIR = Path(__file__).resolve().parent
ROOT = SCRIPTS_DIR.parent
DATA_DIR = ROOT / "data"
CHECKER_RECORDS_DIR = ROOT / "records" / "checker"
HUMAN_RECORDS_DIR = ROOT / "records" / "human"
HOST = "127.0.0.1"

# Plain-language rules, taken from design/labelling-guide.md and design/scenario-matrix.md.
RULES = {
    "topic": {
        "review_requirements": {
            "label": "Review requirements",
            "covers": "Character minimum and maximum, allowed characters, review rules and guidelines, the review form's limits.",
            "not": "Why a specific review was rejected (that's moderation_and_ratings).",
            "example": "Let me post one-line reviews",
        },
        "moderation_and_ratings": {
            "label": "Moderation and ratings",
            "covers": "Review rejections and approvals, fake or bot reviews, review bombing, rating integrity, reporting reviews, cast and crew rating their own work.",
            "not": "Character rules (that's review_requirements).",
            "example": "Tell me why my review was rejected",
        },
        "ai_content": {
            "label": "AI content",
            "covers": "AI-generated review summaries and other AI features, for or against.",
            "not": "Complaints that reviews themselves are AI-written (that's moderation_and_ratings).",
            "example": "Get rid of the AI summary, I'll read the reviews myself",
        },
        "usability": {
            "label": "Usability",
            "covers": "Finding things, confusing forms or flows, layout, navigation, mobile awkwardness, ads getting in the way.",
            "not": "Search or filter results (that's discovery).",
            "example": "Took ages to find where to write a review",
        },
        "data_accuracy": {
            "label": "Data accuracy",
            "covers": "Wrong titles, dates, credits or descriptions, and the corrections process.",
            "not": "The editing form being confusing (that's usability).",
            "example": "Credited for a film I wasn't in",
        },
        "account_access": {
            "label": "Account access",
            "covers": "Signing in, the Amazon account requirement, changing email or password, profile access.",
            "not": "Profile data being wrong (that's data_accuracy).",
            "example": "Stop making me sign in to Amazon",
        },
        "discovery": {
            "label": "Discovery",
            "covers": "Search, filters, lists, recommendations, where to watch.",
            "not": "Not being able to find a page or button (that's usability).",
            "example": "Filter by streaming service please",
        },
        "site_reliability": {
            "label": "Site reliability",
            "covers": "Errors, crashes, reloads, freezes, slowness or failed saves when the area isn't clear, or is the site as a whole.",
            "not": "A failure clearly inside another topic's area (label that topic instead).",
            "example": "App keeps crashing",
        },
        "general_feedback": {
            "label": "General feedback",
            "covers": "Praise, complaints or requests with no specific area. \"Nothing\" or \"N/A\", film opinions, a bare title, a misclicked smiley, gibberish.",
            "not": "Anything that names a specific area, even inside praise (label that area).",
            "example": "Love IMDb",
        },
    },
    "type": {
        "bug": {
            "label": "Bug",
            "rule": "Describes the product failing to do something it is meant to do: an error, crash, reload, freeze, something not saving, wrong or empty results, or slowness bad enough to stop a task.",
            "check": "Would an engineer treat this as a defect to fix? Rules working as designed are never bugs.",
        },
        "feature_request": {
            "label": "Feature request",
            "rule": "Explicitly asks for something new or different (\"allow\", \"add\", \"remove\", \"stop\", \"please make\", \"I wish\", or a bare phrase naming what is wanted).",
            "check": "Does it say what the writer wants instead? It must not describe anything failing, or it becomes a bug.",
        },
        "other": {
            "label": "Other",
            "rule": "No failure and no ask: praise, complaints that only say what is wrong, opinions, questions, \"nothing\", off-topic text.",
            "check": "If it describes a failure it's a bug. If it says what should change, it's a feature request.",
        },
    },
    "style": {
        "plain": {"label": "Plain", "rule": "Clear, one issue, normal punctuation, usually 4 to 15 words."},
        "terse": {"label": "Terse", "rule": "Three words or fewer, and still carries its type (a terse bug names a failure)."},
        "casual_typos": {"label": "Casual with typos", "rule": "Lower case, typos, missing punctuation, text-speak."},
        "multi_issue": {"label": "Several issues", "rule": "Two or three issues. The intended topic must clearly be the main one. The type is the highest present: bug, then request, then other."},
        "long": {"label": "Long", "rule": "60 words or more, letter-style or rambling."},
        "profanity": {"label": "Profanity", "rule": "Angry, with swearing."},
        "sarcastic": {"label": "Sarcastic", "rule": "Praise that means the opposite."},
        "film_review": {"label": "Film review", "rule": "A review or opinion of a film or show, typed into the feedback box by mistake."},
        "misclick": {"label": "Misclicked smiley", "rule": "Explains that the wrong smiley face was pressed."},
        "bare_title": {"label": "Bare title", "rule": "Only the name of a film or show, nothing else."},
        "non_english": {"label": "Non-English", "rule": "Written entirely in another language, and about IMDb (not gibberish)."},
        "pii": {"label": "Personal details", "rule": "Includes the writer's own personal details (name, email, legal name or contract details). They must be clearly fictional, such as example.com addresses."},
    },
    "note": {
        "near_request": {"label": "Close to a request", "rule": "A complaint that criticises the current state but must NOT say what should change instead."},
    },
    "general": [
        "Reads like something a real person would type into a \"How can we improve?\" box.",
        "Doesn't copy or closely resemble a real comment.",
    ],
}

REASONS = [
    {"key": "1", "id": "topic", "label": "Wrong topic"},
    {"key": "2", "id": "type", "label": "Wrong type"},
    {"key": "3", "id": "style", "label": "Style not followed"},
    {"key": "4", "id": "note", "label": "Note not followed"},
    {"key": "5", "id": "realism", "label": "Unrealistic"},
]


class Store:
    def __init__(self, set_name, queue=False):
        self.slots_path = DATA_DIR / f"slots-{set_name}.csv"
        self.queue_path = CHECKER_RECORDS_DIR / f"queue-{set_name}.json" if queue else None
        self.checker_path = CHECKER_RECORDS_DIR / f"checker-{set_name}.json"
        self.reviews_path = HUMAN_RECORDS_DIR / f"reviews-{set_name}.json"
        self.lock = threading.Lock()

    def slots(self):
        with open(self.slots_path, encoding="utf-8") as f:
            rows = [r for r in csv.DictReader(f) if r.get("text", "").strip()]
        if self.queue_path:
            q = json.loads(self.queue_path.read_text(encoding="utf-8"))
            keep = set(q["flagged"]) | set(q["sample_of_passed"])
            rows = [r for r in rows if r["id"] in keep]
        return rows

    def checker(self):
        if not self.checker_path.exists():
            return {}
        return json.loads(self.checker_path.read_text(encoding="utf-8"))

    def reviews(self):
        if not self.reviews_path.exists():
            return {}
        return json.loads(self.reviews_path.read_text(encoding="utf-8"))

    def save(self, slot_id, review):
        with self.lock:
            reviews = self.reviews()
            if review is None:
                reviews.pop(slot_id, None)
            else:
                reviews[slot_id] = review
            tmp = self.reviews_path.with_suffix(".tmp")
            tmp.write_text(json.dumps(reviews, indent=1, ensure_ascii=False), encoding="utf-8")
            tmp.replace(self.reviews_path)


def make_handler(store):
    page = (SCRIPTS_DIR / "review_tool.html").read_bytes()

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def send(self, status, body, content_type="application/json"):
            data = body if isinstance(body, bytes) else json.dumps(body, ensure_ascii=False).encode()
            self.send_response(status)
            self.send_header("Content-Type", content_type)
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def do_GET(self):
            if self.path in ("/", "/index.html"):
                self.send(200, page, "text/html; charset=utf-8")
            elif self.path == "/api/items":
                reviews = store.reviews()
                checker = store.checker()
                items = []
                for r in store.slots():
                    review = reviews.get(r["id"])
                    if review and review.get("text") != r["text"]:
                        review = None  # text changed since this review was made
                    items.append({
                        "id": r["id"], "topic": r["intended_topic"], "type": r["intended_type"],
                        "style": r["style"], "note": r["note"], "text": r["text"], "review": review,
                        "checker": (c if (c := checker.get(r["id"])) and c["text"] == r["text"] and c["verdict"] == "mismatch" else None),
                    })
                self.send(200, {"items": items, "rules": RULES, "reasons": REASONS, "set": store.slots_path.stem})
            else:
                self.send(404, {"error": "not found"})

        def do_POST(self):
            if self.path != "/api/review":
                return self.send(404, {"error": "not found"})
            try:
                body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))))
                slot = next(r for r in store.slots() if r["id"] == body["id"])
            except (ValueError, KeyError, StopIteration):
                return self.send(400, {"error": "bad request"})
            if body.get("verdict") is None:
                store.save(slot["id"], None)
                return self.send(200, {"ok": True})
            if body["verdict"] not in ("ok", "problem"):
                return self.send(400, {"error": "verdict must be ok or problem"})
            valid_reasons = {r["id"] for r in REASONS}
            review = {
                "verdict": body["verdict"],
                "reasons": [x for x in body.get("reasons", []) if x in valid_reasons],
                "note": str(body.get("note", ""))[:2000],
                "text": slot["text"],
                "at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            }
            store.save(slot["id"], review)
            self.send(200, {"ok": True, "review": review})

    return Handler


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--set", choices=["tuning", "test"], required=True)
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--queue", action="store_true", help="Only show comments in queue-<set>.json")
    args = parser.parse_args()
    store = Store(args.set, args.queue)
    server = ThreadingHTTPServer((HOST, args.port), make_handler(store))
    print(f"Reviewing {store.slots_path.name}, saving to {store.reviews_path.name}")
    print(f"Open http://localhost:{args.port}  (bound to {HOST} only, Ctrl+C to stop)")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
