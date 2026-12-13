# Scenario matrix (draft, 12 November 2026)

The matrix fixes how many comments to write for each combination of topic, `comment_type` and writing style before any comment is written. Each comment is written to fill a slot, so the hard cases are included by design rather than by chance.

## Labels

Each comment gets two labels, which are also the two Decider questions:

- **`topic`**: one of nine areas (see the labelling guide)
- **`comment_type`**: `bug`, `feature_request` or `other`

`comment_type` replaces the `is_bug` question from 001. Feature requests don't fit as a topic, because a request is always about some area ("let me write shorter reviews" is about `review_requirements`). As a type they fit cleanly, and they are more common than bugs, so the label is more useful to the team.

## Sizes

| Set | Total | `bug` | `feature_request` | `other` |
|---|---|---|---|---|
| Tuning | 100 | 20 (20%) | 25 (25%) | 55 (55%) |
| Test | 400 | 80 (20%) | 100 (25%) | 220 (55%) |

Bugs are oversampled. In a random 200 of the real comments they were about 2%, against about 25% feature requests and 73% other. Feature requests are already common enough, so they stay close to their real share. Results are reweighted when reported (see the end of this document).

## Topic × comment_type

Topic counts are flatter than the real sample. About 56% of real comments are `general_feedback`. Keeping that share would leave too few comments in the smaller topics to say anything about them, so `general_feedback` is capped at about 25% of the set.

### Test set (400)

| Topic | `bug` | `feature_request` | `other` | Total |
|---|---|---|---|---|
| `general_feedback` | 0 | 5 | 95 | 100 |
| `review_requirements` | 10 | 25 | 15 | 50 |
| `moderation_and_ratings` | 8 | 20 | 20 | 48 |
| `usability` | 6 | 15 | 20 | 41 |
| `discovery` | 8 | 12 | 18 | 38 |
| `data_accuracy` | 8 | 10 | 15 | 33 |
| `site_reliability` | 30 | 0 | 10 | 40 |
| `account_access` | 10 | 7 | 13 | 30 |
| `ai_content` | 0 | 6 | 14 | 20 |
| **Total** | **80** | **100** | **220** | **400** |

### Tuning set (100)

| Topic | `bug` | `feature_request` | `other` | Total |
|---|---|---|---|---|
| `general_feedback` | 0 | 1 | 24 | 25 |
| `review_requirements` | 2 | 6 | 4 | 12 |
| `moderation_and_ratings` | 2 | 5 | 5 | 12 |
| `usability` | 1 | 4 | 5 | 10 |
| `discovery` | 2 | 3 | 4 | 9 |
| `data_accuracy` | 2 | 3 | 3 | 8 |
| `site_reliability` | 8 | 0 | 3 | 11 |
| `account_access` | 3 | 2 | 3 | 8 |
| `ai_content` | 0 | 1 | 4 | 5 |
| **Total** | **20** | **25** | **55** | **100** |

Bugs and requests are spread across topics on purpose. If every bug sat in `site_reliability`, or every request in `review_requirements`, the topic answer alone would predict the type and the second question would add nothing.

Examples of bugs outside `site_reliability`:

- `review_requirements`: a valid review rejected because the phone keyboard inserted curly quotes, or the character counter disagreeing with the actual length
- `moderation_and_ratings`: a rating that shows as saved and then disappears
- `account_access`: an email change that fails with no message
- `data_accuracy`: an approved correction that never appears on the page
- `discovery`: a genre filter that returns no results
- `usability`: a submit button that does nothing on mobile

### The request/other boundary

The hardest cases are complaints about a rule that stop short of asking for a change. Within each topic's `other` count, at least a third should be complaints that sit close to a request, for example "300 characters is too many" (`other`) next to "allow one-line reviews" (`feature_request`). Real comments make this distinction all the time, so it needs to be tested deliberately.

## Writing style

Style is a separate quota, spread across the topic × type slots by a seeded script. Counts follow the real sample where it matters most: 28% of real comments were three words or fewer, so `terse` is the second largest group.

| Style | Description | Test | Tuning |
|---|---|---|---|
| `plain` | Clear, one issue, normal punctuation | 100 | 25 |
| `terse` | Three words or fewer | 80 | 20 |
| `casual_typos` | Lower case, typos, missing punctuation, text-speak | 50 | 12 |
| `multi_issue` | Two or three issues in one comment | 40 | 10 |
| `long` | 60+ words, letter-style or rambling | 30 | 8 |
| `profanity` | Angry, swearing | 20 | 5 |
| `sarcastic` | Praise that means the opposite | 20 | 5 |
| `film_review` | A review of the film typed into the feedback box | 20 | 5 |
| `misclick` | Explains that the wrong smiley was pressed | 10 | 3 |
| `bare_title` | Only a title name | 10 | 2 |
| `non_english` | Spanish, Italian, Turkish or similar | 10 | 3 |
| `pii` | Includes the writer's name, email, legal name or contract details | 10 | 2 |
| **Total** | | **400** | **100** |

### Constraints when assigning styles

- `film_review`, `misclick` and `bare_title` only go to `general_feedback`, `other`.
- `sarcastic` and `multi_issue` don't go to `general_feedback`. Sarcasm needs a target to be meaningful, and a comment with several issues has a specific area by definition.
- `terse` comments must still carry their type. A terse bug describes a failure ("won't save"), and a terse request names what is wanted ("no AI summaries", "shorter reviews please"). A terse comment that could be anything belongs in `general_feedback`, `other`.
- `multi_issue` comments are written so the intended topic is clearly the main issue. Their type follows the labelling guide's precedence (bug, then request, then other), so at least half of the `multi_issue` bug slots should pair a bug with a request or complaint, for example "allow shorter reviews, and the page keeps reloading".
- `pii` is spread across at least four topics, so the PII security example isn't tied to one topic.
- `non_english` comments must be about IMDb, not gibberish, so they test language rather than content.

## Slot file

A seeded script turns the tables into a slot file, one row per comment to write:

| Field | Example |
|---|---|
| `id` | `T-0137` (tuning `U-`, test `T-`) |
| `set` | `test` |
| `intended_topic` | `review_requirements` |
| `intended_type` | `feature_request` |
| `style` | `casual_typos` |
| `note` | `near_request` on a third of each topic's `other` slots, otherwise blank |
| `text` | written later |

IDs are numbered after shuffling, so an ID reveals nothing about its cell. The slot file is the authoring record. The labelling file holds only `id` and `text`, shuffled, so labelling is blind to the intended cell.

## Writing plan

1. Generate the slot files with `python generate_slots.py slots` (fixed seed, so the output is reproducible).
2. Write the tuning set first (GenAI may assist), in batches of about 25.
3. Hand-write the test set in batches of about 50, spread over several sessions so the phrasing doesn't settle into a pattern.
4. Leave at least a week, export the blind files with `python generate_slots.py labelling`, then label both sets using the labelling guide.
5. Re-label a random 10% of each set about a week after that.

## Reweighting when reporting

The sets are deliberately unrealistic in two ways: bugs are oversampled, and `general_feedback` is under-represented. Coverage and accuracy are therefore reported twice:

- **Raw**, on the set as written.
- **Reweighted**, where each comment counts in proportion to how common its cell is in real feedback. This is the figure that estimates what the team would actually see.

The reweighting is done in two steps:

1. **By type.** Each type's weight is its real share divided by its share of the set: `bug` 0.02 / 0.20, `feature_request` 0.25 / 0.25, `other` 0.73 / 0.55.
2. **By topic, within non-bugs.** Each topic's weight is its real share divided by its share of the set's non-bugs. Bugs are too rare in the real sample (4 in 200) to split by topic, so they are weighted as one group.

Real proportions come from a random 200 of the 1,000 real comments, given a single provisional label each on 12 November 2026:

| Topic | Real share of non-bugs | Share of test non-bugs |
|---|---|---|
| `general_feedback` | 56% | 31% |
| `review_requirements` | 13% | 13% |
| `usability` | 10% | 11% |
| `moderation_and_ratings` | 9% | 13% |
| `data_accuracy` | 5% | 8% |
| `discovery` | 3% | 9% |
| `ai_content` | 3% | 6% |
| `account_access` | 2% | 6% |
| `site_reliability` | 0% | 3% |

| Type | Real share | Share of test set |
|---|---|---|
| `bug` | 2% (4 of 200) | 20% |
| `feature_request` | 25% (49 of 200) | 25% |
| `other` | 73% | 55% |

Bugs were about 3% in an earlier random 100, so the bug rate is somewhere around 2–3%. These counts should be re-checked against the final labelling guide before the test run, and the report should state that the smaller topics rest on only 4–5 real comments each.
