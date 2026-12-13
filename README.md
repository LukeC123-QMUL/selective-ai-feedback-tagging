# Selective AI for customer feedback tagging

Proof of concept for QMUL module IOT6000U (Assignment 002). It compares two ways of tagging free-text customer feedback with a **topic** and a **comment type** (`bug`, `feature_request` or `other`):

1. **Baseline:** every comment is tagged by Amazon Nova Micro on Bedrock.
2. **Confidence-gated hybrid:** Strands Decider E4B v2 tags each comment and reports a confidence for each answer. Answers above a threshold are kept; everything else falls back to Nova Micro.

The evaluation measures accuracy, coverage (the share of comments the Decider handles alone), calibration and cost.

## Repository layout

| Folder | Language | Contents |
|---|---|---|
| `dataset/` | Python | Synthetic evaluation dataset and the tools used to build and review it |
| `pipeline/` | TypeScript | Tagging pipeline and evaluation (in progress) |

## Dataset

All comments are synthetic. They were written by LLMs on Amazon Bedrock to fill a scenario matrix of topic, comment type and writing style, then checked by an LLM checker and reviewed by hand. No real customer feedback is included.

| Set | Size | Generator | Use |
|---|---|---|---|
| Tuning | 100 | Claude Sonnet 5.5 | Choosing option wording, thresholds and calibration |
| Test | 400 | Llama 4 Maverick (345), Claude Sonnet 5.5 (55) | Final evaluation, run once |

Key files:

- `scenario-matrix-2026-11-12.md`: how many comments of each kind, and why
- `labelling-guide-2026-11-12.md`: definitions and edge cases for every tag
- `slots-tuning.csv`, `slots-test.csv`: the dataset. `generated_text` is the model output; `text` is the reviewed version
- `reviews-*.json`, `checker-*.json`, `autofix-history.json`, `time-log.csv`: review and checking records
- `runs/`: every Bedrock request and response

Scripts (run with [uv](https://docs.astral.sh/uv/)):

| Script | Purpose |
|---|---|
| `generate_slots.py` | Builds the slot files from the scenario matrix |
| `generate_comments.py` | Generates comment text with raw Bedrock Converse calls |
| `review_tool.py` | Local swipe-style review UI (binds to 127.0.0.1 only) |
| `check_comments.py` | LLM checker: calibration against human reviews, screening, review queues |
| `autofix.py` | Regenerates checker-flagged comments using the checker's reason as feedback |
