# Synthetic feedback dataset

This folder contains the synthetic customer feedback used to develop and test the tagging pipeline. It also contains the design documents, scripts and records that show how the dataset was produced.

No real customer feedback is included. The final dataset has:

| Set | Comments | Purpose |
|---|---:|---|
| Tuning | 100 | Develop the prompts, tag wording, confidence threshold and evaluation approach |
| Test | 400 | Run the final evaluation once after development is complete |

## Start here

Open these files first:

| What you need | File |
|---|---|
| The final tuning comments and tags | [`data/slots-tuning.csv`](data/slots-tuning.csv) |
| The final test comments and tags | [`data/slots-test.csv`](data/slots-test.csv) |
| The meaning of every topic and comment type | [`design/labelling-guide.md`](design/labelling-guide.md) |
| How the 500 scenarios were distributed | [`design/scenario-matrix.md`](design/scenario-matrix.md) |
| The human review decisions | [`records/human/`](records/human/) |
| The complete generation and checking audit trail | [`records/model-runs/`](records/model-runs/) |

The `text` column in each CSV is the reviewed comment used by the pipeline. The `generated_text` column preserves the latest model output before human review. In most rows they are identical.

## Folder layout

```text
dataset/
├── README.md
├── data/                   Final tuning and test datasets
├── design/                 Dataset design and labelling rules
├── scripts/                Generation, checking and review tools
└── records/                Evidence from generation and review
    ├── checker/            Checker decisions and human review queues
    ├── generation/         Auto-fix history
    ├── human/              Human reviews and time log
    └── model-runs/         Bedrock requests, responses and feedback files
```

### `data/`

| File | Type | Purpose |
|---|---|---|
| `slots-tuning.csv` | Final data | The 100-comment development set. IDs start with `U-`. |
| `slots-test.csv` | Final data | The 400-comment evaluation set. IDs start with `T-`. |

Both files use the same columns:

| Column | Meaning |
|---|---|
| `id` | Stable comment identifier |
| `set` | `tuning` or `test` |
| `intended_topic` | Expected topic label |
| `intended_type` | Expected `bug`, `feature_request` or `other` label |
| `style` | Writing style requested during generation |
| `note` | Extra constraint, such as `near_request`, when one applied |
| `generator` | Bedrock model that wrote the latest generated version |
| `generated_text` | Latest generated wording before human review |
| `text` | Reviewed wording used for evaluation |

### `design/`

| File | Type | Purpose |
|---|---|---|
| `scenario-matrix.md` | Input | Defines the number of comments required for each topic, type and style. |
| `labelling-guide.md` | Input | Defines the labels, decision order, edge cases and examples used by the checker and human reviewer. |

### `scripts/`

| File | Purpose |
|---|---|
| `generate_slots.py` | Creates empty tuning and test rows from the scenario matrix encoded in the script. |
| `generate_comments.py` | Generates comment text through Amazon Bedrock and checks for duplicate wording. |
| `check_comments.py` | Compares generated comments with their intended tags and prepares a smaller human review queue. |
| `autofix.py` | Regenerates checker mismatches with the checker's reason as feedback, then checks them again. |
| `review_tool.py` | Runs the local swipe-style human review application on `127.0.0.1`. |
| `review_tool.html` | Browser interface served by `review_tool.py`. It is not run directly. |

### `records/checker/`

| File | Purpose |
|---|---|
| `checker-calibration.json` | Checker decisions for comments already reviewed by a human. Used to measure agreement. |
| `checker-tuning.json` | Latest checker decision and reason for tuning comments. |
| `checker-test.json` | Latest checker decision and reason for test comments. |
| `queue-tuning.json` | Tuning IDs selected for a final human review. |
| `queue-test.json` | Test IDs selected for a final human review. |

The queue files are one-off snapshots. They show which checker flags and passed-comment samples were presented to the human reviewer at that stage.

### `records/generation/`

| File | Purpose |
|---|---|
| `autofix-history.json` | IDs regenerated during each auto-fix round. |

### `records/human/`

| File | Purpose |
|---|---|
| `reviews-tuning.json` | Human verdict, reasons, note, reviewed text and timestamp for each reviewed tuning comment. |
| `reviews-test.json` | Human verdict, reasons, note, reviewed text and timestamp for each reviewed test comment. |
| `time-log.csv` | Time spent on each human review session. |

### `records/model-runs/`

This folder is the detailed audit trail. It contains 69 one-off record files from the completed dataset build:

| Filename pattern | Files | Purpose |
|---|---:|---|
| `*-tuning.jsonl`, `*-test.jsonl` | 50 | Generation requests, model responses, token usage, latency and validation failures |
| `*-check-*.jsonl` | 12 | Checker requests, responses, token usage and latency |
| `autofix-feedback-*.json` | 5 | Checker feedback supplied to regeneration rounds |
| `human-feedback-test-r4.json` | 1 | Human feedback supplied to the final test regeneration |
| `queue-test-round1.json` | 1 | Saved first-round queue used during the auto-fix process |

Timestamped JSONL filenames use UTC in `YYYY-MM-DDTHHMMSS` form. Each line is one Bedrock request attempt, including either the response or the recorded error. These files are evidence for the report and are not inputs to the final tagging pipeline.

## How the dataset was produced

```text
Scenario matrix
      |
      v
Empty slots with intended tags
      |
      v
Bedrock comment generation
      |
      v
Automated checker
      |
      +---- mismatch ----> auto-fix regeneration ----+
      |                                               |
      +<----------------------------------------------+
      |
      v
Human review of flags and a sample of passes
      |
      v
Final tuning and test CSV files
```

The process was:

1. `generate_slots.py` created 100 tuning rows and 400 test rows from the scenario matrix.
2. `generate_comments.py` filled those rows with synthetic comments and recorded every model call.
3. `check_comments.py` compared each comment with its intended topic, type and style.
4. `autofix.py` regenerated checker mismatches with a specific reason explaining what needed to change.
5. `review_tool.py` supported a full human review of the tuning set and the first 100 test comments. Later rounds focused on checker flags and a random sample of checker passes.
6. Accepted comments remained in the two CSV files as the evaluation ground truth.

The ground truth therefore comes from intended generation tags, automated checking and human review. It is not an independently labelled real-world dataset. This is a limitation of the proof of concept.

## Running the tools

Run commands from the repository root. The Python scripts use [uv](https://docs.astral.sh/uv/) to install their declared dependencies.

### Create empty slots

```bash
uv run dataset/scripts/generate_slots.py slots
```

This command refuses to overwrite the existing dataset. `--force` would replace both final CSV files, so do not use it unless you intend to rebuild the dataset.

### Preview generation without calling Bedrock

```bash
uv run dataset/scripts/generate_comments.py generate --set tuning --dry-run
```

This prints the model, system prompt and first user prompt. It makes no model calls and changes no files.

To check existing comments for duplicates without calling Bedrock:

```bash
uv run dataset/scripts/generate_comments.py check --set tuning
uv run dataset/scripts/generate_comments.py check --set test
```

The optional real-comment overlap check runs only when `REAL_SAMPLE_PATH` points to a private local JSON file. That file is not part of this repository.

### Run the automated checker

Preparing a queue from existing checker results makes no Bedrock calls, but it overwrites the matching queue record. Run it on a clean copy or a new branch if you need to preserve the completed evidence exactly:

```bash
uv run dataset/scripts/check_comments.py queue --set test --sample 30
```

The following commands do call Bedrock and overwrite checker records:

```bash
uv run dataset/scripts/check_comments.py calibrate
uv run dataset/scripts/check_comments.py screen --set test
```

### Run the human review tool

```bash
uv run dataset/scripts/review_tool.py --set tuning
```

Open `http://localhost:8765`. The server binds only to `127.0.0.1`, and every decision is saved immediately in `records/human/`.

Use `--queue` to review only the IDs in the matching queue file:

```bash
uv run dataset/scripts/review_tool.py --set test --queue
```

### Run auto-fix

```bash
uv run dataset/scripts/autofix.py --rounds 2
```

Auto-fix calls Bedrock, changes dataset text and updates the generation, checker and model-run records. It is included for reproducibility, but it should not be run against the frozen dataset unless a new version is being created.
