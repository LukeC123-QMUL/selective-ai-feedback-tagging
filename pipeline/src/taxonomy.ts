/**
 * The tag options shared by every tagging path. Both Nova Micro and the Decider see these exact
 * descriptions, so the comparison isn't skewed by one model getting better instructions.
 * Condensed from dataset/labelling-guide-2026-11-12.md.
 */

export const TOPICS = {
  review_requirements:
    "Character minimum and maximum, allowed characters, review rules and guidelines, the review form's limits. Not why a specific review was rejected.",
  moderation_and_ratings:
    "Review rejections and approvals, fake or bot reviews, review bombing, rating integrity, reporting reviews, cast and crew rating their own work.",
  ai_content: "AI-generated review summaries and other AI features, for or against.",
  usability:
    "Finding things, confusing forms or flows, layout, navigation, mobile awkwardness, ads getting in the way. Not search or filter results.",
  data_accuracy: "Wrong titles, dates, credits or descriptions, and the corrections process.",
  account_access: "Signing in, the Amazon account requirement, changing email or password, profile access.",
  discovery: "Search, filters, lists, recommendations, where to watch.",
  site_reliability:
    "Errors, crashes, reloads, freezes, slowness or failed saves when the area isn't clear or is the site as a whole. If the failure is in a specific area (for example search, sign-in, ratings, reviews or corrections), choose that area instead.",
  general_feedback:
    "Praise, complaints or requests with no specific area, 'nothing' or 'N/A', film opinions, a bare title, a misclicked smiley, gibberish.",
} as const;

export const COMMENT_TYPES = {
  bug: "Describes the product failing to do something it is meant to do: an error, crash, reload, freeze, something not saving, wrong or empty results, or slowness that stops a task. Rules working as designed are never bugs.",
  feature_request:
    "Explicitly asks for something new or different and names the change wanted. Must not describe anything failing.",
  other: "No failure and no specific ask: praise, complaints that only say what is wrong, opinions, questions, off-topic text.",
} as const;

export type Topic = keyof typeof TOPICS;
export type CommentType = keyof typeof COMMENT_TYPES;

export const TOPIC_IDS = Object.keys(TOPICS) as Topic[];
export const TYPE_IDS = Object.keys(COMMENT_TYPES) as CommentType[];

export interface Tags {
  topic: Topic;
  type: CommentType;
}

export const isTopic = (value: unknown): value is Topic => TOPIC_IDS.includes(value as Topic);
export const isCommentType = (value: unknown): value is CommentType => TYPE_IDS.includes(value as CommentType);
