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

The repository contains 100 synthetic tuning comments and 400 synthetic test comments. LLMs generated the comments from a scenario matrix, then an automated checker and human reviewer checked them against their intended topic, type and writing style. No real customer feedback is included.

See [`dataset/README.md`](dataset/README.md) for the final CSV files, label definitions, end-to-end process, evidence records and commands for rerunning the tools.
