# Labelling guide (draft, 12 November 2026)

This guide defines the two labels given to each comment: `topic` and `comment_type`. It's written so that the same comment gets the same labels on a second pass a week later, and so the Decider option descriptions can be drawn from it.

The examples below are written for this guide, not taken from real feedback, so the guide can go in the public repo.

## Procedure

1. Label from the shuffled labelling file only. Don't open the slot file while labelling.
2. Read only the comment text. Labels must be inferable from the words alone.
3. Give each comment one `topic`, one `comment_type` and a `sure` / `unsure` flag.
4. Label in sessions of 50–100 and note the date of each session.
5. Don't go back and change earlier labels within a session. If a rule turns out to be unclear, write it down, and update this guide before the next session.
6. About a week later, re-label a random 10% of each set without looking at the first labels.

The `unsure` flag is worth keeping honest. If the comments I was unsure about are the same ones the Decider gives low confidence, that supports the gate design.

## `comment_type`

Each comment gets one of three types. Work down the list and stop at the first that applies.

1. **`bug`** when the comment describes the product failing to do something it is meant to do: an error, a crash, a page that reloads or freezes, something that doesn't save, a duplicate submission, a feature that returns wrong or empty results, or slowness bad enough to stop a task.
2. **`feature_request`** when the comment explicitly asks for something new or different. The ask can be direct ("allow", "add", "remove", "stop", "please make", "you should", "I wish", "I'd like") or a bare phrase naming something wanted ("dark mode", "more pictures?").
3. **`other`** for everything else: praise, complaints that don't ask for anything, opinions, questions, "nothing", off-topic text and gibberish.

### Decision rules

- **Bug or decision?** Ask: *would an engineer treat this as a defect to fix, or as a product decision to reconsider?* A defect is `bug`. Rules and restrictions working as designed are never bugs, however much the writer dislikes them (character minimum, Amazon sign-in requirement, rejection of a review that breaks guidelines).
- **Request or complaint?** Ask: *does the comment say what the writer wants instead?* If it does, it's `feature_request`. If it only says what's wrong with the current state, it's `other`. A complaint phrased as a question ("why is it mandatory?") is `other`.
- **Precedence.** If a comment contains more than one type, the higher one wins: `bug`, then `feature_request`, then `other`. "Great site, please add dark mode, and the rating didn't save" is `bug`.
- **Not enough to tell.** Use the lower type and mark it `unsure`.
- **Vague asks.** "Please do something about X" or "fix this" counts as `feature_request` only if it names what should change (for example "let us report fake ratings"). A bare "do something" is `other`.

### Edge cases

| Comment | `comment_type` | Why |
|---|---|---|
| "300 characters is way too many for a short review" | `other` | A complaint about a rule working as designed, with no ask |
| "Let me post one-line reviews" | `feature_request` | Asks for a change to the rule |
| "Why is the minimum 300 characters?" | `other` | A complaint phrased as a question |
| "Counter said 312 characters but it still said too short" | `bug` | The product contradicts itself |
| "My review got rejected and I don't know why" | `other`, `unsure` | Could be moderation working as designed. No failure and no ask |
| "Tell me why my review was rejected" | `feature_request` | Asks for something that doesn't exist yet |
| "Rejected because of an apostrophe from my phone keyboard" | `bug` | A valid character is rejected. That's a defect, not a policy |
| "Page reloaded and said error, had to type it all again" | `bug` | Clear failure |
| "Slow" | `other`, `unsure` | Could be about the site or the film. Not enough to tell |
| "Site is so slow it times out before I can submit" | `bug` | Slowness that stops the task |
| "This movie was slow as hell" | `other` | About the film |
| "Wish I could log in with Google" | `feature_request` | "Wish" plus the thing wanted |
| "Login loop, keeps sending me back to sign in" | `bug` | Clear failure |
| "Make the site less buggy" | `bug` | Says the product is failing, even though it's phrased as an ask |
| "Used to crash but works fine now, thanks" | `other` | Fixed |
| "Great site but the rating didn't save, twice" | `bug` | Any described failure wins |
| "No AI summaries" | `feature_request` | A bare phrase naming what's wanted |
| "The AI summary is rubbish" | `other` | A complaint with no ask |
| "Your ratings are fake and broken" | `other`, `unsure` | "Broken" here is an opinion about integrity, not a malfunction |
| "Please do something about the fake ratings" | `other` | A vague ask that doesn't name a change |
| "Let us report fake ratings" | `feature_request` | Names the change wanted |
| "Genre filter shows films from the wrong genre" | `bug` | Wrong results |
| "Search isn't very helpful" | `other` | A complaint with no failure and no ask |

## `topic`

Pick the one topic the comment is mainly about. If it covers several issues, choose the one with the most words. If they're even, choose the first mentioned. A comment that is mostly praise but names one specific area gets that area.

| Topic | Covers | Doesn't cover | Example |
|---|---|---|---|
| `review_requirements` | Character minimum and maximum, allowed characters, review rules and guidelines, the review form's limits | Why a specific review was rejected (`moderation_and_ratings`) | "Let me post one-line reviews" |
| `moderation_and_ratings` | Review rejections and approvals, fake or bot reviews, review bombing, rating integrity, reporting reviews, cast and crew rating their own work | Character rules (`review_requirements`) | "Tell me why my review was rejected" |
| `ai_content` | AI-generated review summaries and other AI features, for or against | Complaints that reviews themselves are AI-written (`moderation_and_ratings`) | "Get rid of the AI summary, I'll read the reviews myself" |
| `usability` | Finding things, confusing forms or flows, layout, navigation, mobile awkwardness, ads getting in the way | Search or filter results (`discovery`) | "Took ages to find where to write a review" |
| `data_accuracy` | Wrong titles, dates, credits or descriptions, and the corrections process | The editing form being confusing (`usability`) | "Credited for a film I wasn't in" |
| `account_access` | Signing in, the Amazon account requirement, changing email or password, profile access | Profile data being wrong (`data_accuracy`) | "Stop making me sign in to Amazon" |
| `discovery` | Search, filters, lists, recommendations, watch availability | Not being able to find a page or button (`usability`) | "Filter by streaming service please" |
| `site_reliability` | Errors, crashes, reloads, freezes, slowness, failed saves when the area isn't clear or is the site as a whole | A failure clearly inside another topic's area (label that topic, type `bug`) | "App keeps crashing" |
| `general_feedback` | Praise, complaints or requests with no specific area, "nothing" or "N/A", film opinions or reviews, a bare title, a misclicked smiley, gibberish | Praise that names a specific area (label that area) | "Love IMDb" |

### Topic tie-breaks

- **Failure in a specific area.** "Filter returns nothing" is `discovery` with type `bug`, not `site_reliability`. Use `site_reliability` only when the failure isn't tied to one area.
- **Film content.** Any comment about the film itself is `general_feedback`, even if it mentions ratings ("deserves a 10").
- **Misclicked smiley.** `general_feedback`, unless the comment goes on to raise a real issue, in which case label the issue.
- **Non-English.** Label by meaning, using a translation if needed.
- **PII.** Label as normal. PII doesn't change the topic.

## Label file format

| Field | Values |
|---|---|
| `id` | Matches the slot file |
| `topic` | One of the nine topics |
| `comment_type` | `bug` / `feature_request` / `other` |
| `sure` | `true` / `false` |
| `session` | Date of the labelling session |

## Changes to this guide

Record every rule change with its date and the comment that prompted it.

| Date | Change | Prompted by |
|---|---|---|
| 13 Dec 2026 | Added the vague-asks rule and four edge cases | Tuning review of U-0068 and U-0071 | Changes made while labelling the tuning set are expected. Changes made while labelling the test set should be rare, and each one is reported as a limitation.
