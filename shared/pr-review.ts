/**
 * A review written on a PR's description (docs/prs.md#reviews-on-the-description, invariants 384 and 385): comments on
 * quoted text of the description, kept per host until the developer (or an agent, planned) sends them as one GitHub
 * review with a verdict. GitHub has no thread for text outside the diff, so each comment becomes a quoted section of
 * the review's body, under the summary (design option A, 2026-12-10).
 *
 * Pure: the quote selector, the body GitHub gets, the refusals, the words and the agent's view. The store and the
 * GitHub calls are server/pr-review.ts; the pane is client/pr-review.tsx.
 */
import { z } from "zod";
import { imageAt, markdownText } from "./markdown";
import { bodyMarkdown, REPLY_MAX } from "./pr-inbox";
import { changeNoun, forgeOf, gitlabUpload, refOf, parsePrKey, isGiteaRepo } from "./forge";
import { lazySchema } from "./lazy-schema";

/** The three verdicts a review is sent with (GitHub's COMMENT, APPROVE, REQUEST_CHANGES). */
export const REVIEW_EVENTS = ["comment", "approve", "request_changes"] as const;
export type ReviewEvent = typeof REVIEW_EVENTS[number];
export const GITHUB_EVENT: Record<ReviewEvent, "COMMENT" | "APPROVE" | "REQUEST_CHANGES"> = { comment: "COMMENT", approve: "APPROVE", request_changes: "REQUEST_CHANGES" };
/** The row's `yourReview.state` a sent review leaves (the pane's submit, before GitHub's search shows it). */
export const REVIEW_STATE: Record<ReviewEvent, "approved" | "changes" | "commented"> = { comment: "commented", approve: "approved", request_changes: "changes" };
export const EVENT_LABEL: Record<ReviewEvent, string> = { comment: "Comment", approve: "Approve", request_changes: "Request changes" };

/** Characters of context kept on each side of a quote (a text-quote selector), so it finds its place again. */
export const QUOTE_CONTEXT = 32;
/** The longest quote kept (a selection across the whole description is still one comment). */
export const QUOTE_MAX = 4000;
/** Comments one PR's review holds. */
export const REVIEW_COMMENTS_MAX = 50;
export const SUMMARY_MAX = REPLY_MAX;

export const quoteSchema = lazySchema(() => z.object({ exact: z.string().min(1).max(QUOTE_MAX), prefix: z.string().max(QUOTE_CONTEXT * 2).default(""), suffix: z.string().max(QUOTE_CONTEXT * 2).default("") }));
export type Quote = z.infer<typeof quoteSchema>;
/** A box on an image, as fractions of its width and height from the top left (design §3, part 2). */
const fraction = lazySchema(() => z.number().min(0).max(1));
export const boxSchema = lazySchema(() => z.object({ x: fraction, y: fraction, w: fraction, h: fraction }));
export type Box = z.infer<typeof boxSchema>;
/** Images one description can be commented on (the pane loads at most 12; the rest stay link chips). */
export const REVIEW_IMAGES_MAX = 50;
/**
 * A comment on a description image: its place (1-based, in description order), its alt words and its source as the
 * body writes it (never the signed bodyHTML URL, which expires), and a box, or none for the whole image.
 */
export const imageRefSchema = lazySchema(() => z.object({ index: z.number().int().min(1).max(REVIEW_IMAGES_MAX), alt: z.string().max(300), src: z.string().min(1).max(2000), box: boxSchema.optional() }));
export type ImageRef = z.infer<typeof imageRefSchema>;
/** One pending comment: on quoted text (`quote`) or on an image (`image`), never both. */
export const reviewCommentSchema = lazySchema(() => z.object({
  id: z.string().min(1).max(64), quote: quoteSchema.optional(), image: imageRefSchema.optional(), body: z.string().min(1).max(REPLY_MAX), at: z.number(),
  /** "developer", or "agent:<id>" for an agent's (planned and confirmed) comment. */
  by: z.string().max(200),
  /** The agent's title, for the card's "Added by ...". */
  byName: z.string().max(200).optional(),
}));
export type ReviewComment = z.infer<typeof reviewCommentSchema>;
/** One PR's unsent review: the summary, the comments, and the head the developer saw when they started it. */
export const reviewDraftSchema = lazySchema(() => z.object({ summary: z.string().max(SUMMARY_MAX).default(""), head: z.string().max(200).default(""), comments: z.array(reviewCommentSchema).max(REVIEW_COMMENTS_MAX).default([]), at: z.number().default(0) }));
export type ReviewDraft = z.infer<typeof reviewDraftSchema>;
/** pr-review-drafts.json: PR key -> its unsent review. */
export const reviewDraftsFileSchema = lazySchema(() => z.record(z.string(), reviewDraftSchema));
export type ReviewDrafts = z.infer<typeof reviewDraftsFileSchema>;

/** A review GitHub holds unsent for the developer (one they started on github.com): it goes with Follow-up's. */
export const pendingReviewSchema = lazySchema(() => z.object({ id: z.string(), comments: z.number(), body: z.string() }));
export type PendingReview = z.infer<typeof pendingReviewSchema>;

/** The pane's and pr_detail's view of one PR's review (`follow.pr-review`). */
export const reviewViewSchema = lazySchema(() => z.object({
  key: z.string(), summary: z.string(), head: z.string(),
  comments: z.array(reviewCommentSchema.extend({ found: z.boolean() })),
  /** Comments the developer started on github.com (their pending review there), sent along on Submit. */
  onGithub: z.number(),
}));
export type ReviewView = z.infer<typeof reviewViewSchema>;

export const REVIEW_OPS = ["add", "edit", "remove", "summary", "submit", "discard"] as const;
/** One change to a PR's review: the pane's buttons and pr_review send the same. */
export const reviewActSchema = lazySchema(() => z.object({
  key: z.string().min(1).max(300), op: z.enum(REVIEW_OPS),
  /** add: the quoted text (with its context); an agent gives `exact` only, which must be in the description. */
  quote: quoteSchema.optional(),
  /** add: the description image (1-based) the comment is on, instead of a quote; add, edit: its box (none: the whole image). */
  image: z.number().int().min(1).max(REVIEW_IMAGES_MAX).optional(), box: boxSchema.optional(),
  /** add, edit: the comment's words. */ body: z.string().max(REPLY_MAX).optional(),
  /** edit, remove: which comment. */ id: z.string().min(1).max(64).optional(),
  /** submit: the verdict; summary: the review's top text (submit may carry it too). */
  event: z.enum(REVIEW_EVENTS).optional(), summary: z.string().max(SUMMARY_MAX).optional(),
  /** The head the caller shows (the pane's row): Approve and Request changes are pinned to it. */
  head: z.string().max(200).optional(),
}));
export type ReviewAct = z.infer<typeof reviewActSchema>;
/** What a review change would do (the dry run of pr_review). For submit, `body` is exactly what GitHub gets. */
export const reviewPlanSchema = lazySchema(() => z.object({
  key: z.string(), op: z.enum(REVIEW_OPS), refused: z.string().nullable(),
  /** Where an added or edited comment lands: the quote as the description has it, or that it isn't there. */
  where: z.string().optional(),
  event: z.enum(REVIEW_EVENTS).optional(), body: z.string().optional(), comments: z.number(), onGithub: z.number(),
  /** The head the review is pinned to. */ head: z.string().optional(),
}));
export type ReviewPlan = z.infer<typeof reviewPlanSchema>;
/** `warning`: what didn't go though the rest did (GitLab: the comments published, the approval refused). */
export const reviewResultSchema = lazySchema(() => z.object({ review: reviewViewSchema, sent: z.object({ event: z.enum(REVIEW_EVENTS), comments: z.number(), url: z.string().nullable(), warning: z.string().optional() }).optional() }));
export type ReviewResult = z.infer<typeof reviewResultSchema>;

// ---------- quotes ----------

/** Whitespace folded to one space, so a DOM selection, its rendered text and the parsed Markdown compare alike. */
export const fold = (s: string) => s.replace(/\s+/g, " ").trim();

/** The description as words a reader sees (what a selection can quote): the parser's plain view of the body. */
export function descriptionText(body: string): string {
  return markdownText(bodyMarkdown(body));
}

/** A selection as a quote: the selected words and up to QUOTE_CONTEXT characters of the text on each side. */
export function quoteOf(text: string, start: number, end: number): Quote {
  const a = Math.max(0, Math.min(start, end)); const b = Math.min(text.length, Math.max(start, end));
  return { exact: text.slice(a, b).trim().slice(0, QUOTE_MAX), prefix: fold(text.slice(Math.max(0, a - QUOTE_CONTEXT), a)).slice(-QUOTE_CONTEXT), suffix: fold(text.slice(b, b + QUOTE_CONTEXT)).slice(0, QUOTE_CONTEXT) };
}

/**
 * Where a quote sits in `text` (folded offsets), or -1 when it isn't there any more. With several matches, the one
 * whose surrounding words agree most with the quote's prefix and suffix wins (a text-quote selector).
 */
export function locateQuote(text: string, q: Pick<Quote, "exact"> & Partial<Quote>): number {
  const hay = fold(text); const exact = fold(q.exact);
  if (!exact) return -1;
  let best = -1; let bestScore = -1;
  for (let i = hay.indexOf(exact); i >= 0; i = hay.indexOf(exact, i + 1)) {
    const before = hay.slice(0, i).trimEnd(); const after = hay.slice(i + exact.length).trimStart();
    const prefix = fold(q.prefix ?? ""); const suffix = fold(q.suffix ?? "");
    const score = common(before, prefix, true) + common(after, suffix, false);
    if (score > bestScore) { best = i; bestScore = score; }
  }
  return best;
}
function common(text: string, context: string, fromEnd: boolean): number {
  let n = 0;
  while (n < context.length && n < text.length && (fromEnd ? text[text.length - 1 - n] === context[context.length - 1 - n] : text[n] === context[n])) n++;
  return n;
}

/**
 * The description cut into blocks the pane draws one by one (so a comment's card sits under its paragraph): split on
 * blank lines outside a code fence or a `<details>` fold, each with its plain words.
 */
export function descriptionBlocks(body: string): { source: string; plain: string }[] {
  const lines = bodyMarkdown(body).split("\n");
  const out: string[][] = []; let cur: string[] = [];
  let fence: string | null = null; let details = 0;
  for (const line of lines) {
    const f = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (fence) { cur.push(line); if (f && f[1]![0] === fence[0] && f[1]!.length >= fence.length) fence = null; continue; }
    if (f) { fence = f[1]!; cur.push(line); continue; }
    details += (line.match(/<details\b/gi) ?? []).length - (line.match(/<\/details\s*>/gi) ?? []).length;
    if (details < 0) details = 0;
    if (!line.trim() && !details) { if (cur.length) out.push(cur); cur = []; continue; }
    cur.push(line);
  }
  if (cur.length) out.push(cur);
  return out.map(l => { const source = l.join("\n"); return { source, plain: markdownText(source) }; });
}

/** Which block a quote ends in (-1: not in the description any more). */
export function blockOfQuote(blocks: readonly { plain: string }[], q: Quote): number {
  const joined = blocks.map(b => fold(b.plain)).join(" ");
  const at = locateQuote(joined, q);
  if (at < 0) return -1;
  const end = at + fold(q.exact).length;
  let start = 0;
  for (let i = 0; i < blocks.length; i++) {
    const len = fold(blocks[i]!.plain).length;
    if (end <= start + len) return i;
    start += len + 1;
  }
  return blocks.length - 1;
}

/** Which block holds an image (by its source as the body writes it); -1 when it isn't in the description any more. */
export const blockOfImage = (blocks: readonly { source: string }[], src: string): number => blocks.findIndex(b => b.source.includes(src));

// ---------- the body GitHub gets ----------

/** A quote as Markdown: every line under `> ` (GitHub's Quote reply). */
export const quoteMarkdown = (exact: string) => exact.trim().split("\n").map(l => l.trim() ? `> ${l.trimEnd()}` : ">").join("\n");
export const REVIEW_RULE = "\n\n---\n\n";

/** A comment's place in the description (folded offset), or -1 when its text or image isn't there any more. */
export function placeIn(c: Pick<ReviewComment, "quote" | "image">, description: string, text = descriptionText(description)): number {
  if (c.quote) return locateQuote(text, c.quote);
  const img = c.image ? imageIn(description, c.image) : null;
  return img ? img.at : -1;
}

/** The comments in description order (a quote or image no longer there goes last, oldest first). */
export function inDescriptionOrder<C extends Pick<ReviewComment, "quote" | "image" | "at">>(comments: readonly C[], description: string): C[] {
  const text = descriptionText(description);
  const at = new Map(comments.map(c => [c, placeIn(c, description, text)] as const));
  return [...comments].sort((a, b) => {
    const x = at.get(a)!; const y = at.get(b)!;
    if (x < 0 || y < 0) return x < 0 && y < 0 ? a.at - b.at : x < 0 ? 1 : -1;
    return x - y || a.at - b.at;
  });
}

// ---------- images ----------

/** The description's images in order: each one's place (1-based), alt words, source as written, and folded offset. */
export function descriptionImages(body: string): { index: number; alt: string; src: string; at: number }[] {
  const md = bodyMarkdown(body); const out: { index: number; alt: string; src: string; at: number }[] = [];
  for (let i = md.indexOf("!["); i >= 0 && out.length < REVIEW_IMAGES_MAX; i = md.indexOf("![", i + 2)) {
    if (i > 0 && md[i - 1] === "\\") continue;
    const img = imageAt(md, i); if (!img) continue;
    out.push({ index: out.length + 1, alt: img.alt, src: img.src, at: fold(markdownText(md.slice(0, i))).length });
  }
  return out;
}
/** Where a comment's image is now: found by its source (images move when the description changes), else null. */
export function imageIn(description: string, ref: Pick<ImageRef, "src">) {
  return descriptionImages(description).find(i => i.src === ref.src) ?? null;
}

const round = (n: number) => String(Math.round(n * 1000) / 1000);
/** Where a box sits, in plain words: "the top right", "the middle", "the left side". */
export function boxWhere(b: Box): string {
  const cx = b.x + b.w / 2; const cy = b.y + b.h / 2;
  const v = cy < 1 / 3 ? "top" : cy > 2 / 3 ? "bottom" : "middle";
  const h = cx < 1 / 3 ? "left" : cx > 2 / 3 ? "right" : "center";
  if (v === "middle") return h === "center" ? "the middle" : `the ${h} side`;
  return `the ${v} ${h === "center" ? "middle" : h}`;
}
/** A box as words people can follow on github.com: "top right, about a third of the width". */
export function areaWords(b: Box): string {
  if (b.w >= 0.9 && b.h >= 0.9) return "most of the image";
  const size = b.w < 0.2 ? "a small area" : b.w < 0.42 ? "about a third of the width" : b.w < 0.6 ? "about half the width" : b.w < 0.9 ? "most of the width" : "the full width";
  return `${boxWhere(b).replace(/^the /, "")}, ${size}`;
}
/** A box kept inside the image (a drag past the edge stops at it); null when it is too small to mean an area. */
export function fitBox(b: Box): Box | null {
  const x = Math.min(Math.max(b.x, 0), 1); const y = Math.min(Math.max(b.y, 0), 1);
  const w = Math.min(Math.max(b.w, 0), 1 - x); const h = Math.min(Math.max(b.h, 0), 1 - y);
  return w < 0.01 || h < 0.01 ? null : { x, y, w, h };
}
/** The hidden marker Follow-up reads back to draw the box (GitHub doesn't show HTML comments). */
export const boxMarker = (image: number, box?: Box) =>
  `<!-- follow-up:box v1 image=${image}${box ? ` x=${round(box.x)} y=${round(box.y)} w=${round(box.w)} h=${round(box.h)}` : ""} -->`;
const MARKER = /<!--\s*follow-up:box v1 image=(\d+)(?: x=([\d.]+) y=([\d.]+) w=([\d.]+) h=([\d.]+))?\s*-->/;
export function parseBoxMarker(text: string): { image: number; box?: Box } | null {
  const m = MARKER.exec(text); if (!m) return null;
  const image = Number(m[1]);
  if (!m[2]) return { image };
  const box = boxSchema.safeParse({ x: Number(m[2]), y: Number(m[3]), w: Number(m[4]), h: Number(m[5]) });
  return box.success ? { image, box: box.data } : { image };
}
/** The width the image is embedded at in a review body. */
export const REVIEW_IMAGE_WIDTH = 360;
const attr = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
/** One image comment's section: the image again (its own source, small), the box in words, the words, the marker. */
export function imageSection(image: ImageRef, words: string, index = image.index): string {
  const lead = image.box ? `**In the image above, ${areaWords(image.box)}:**` : "**On the image above:**";
  return `<img src="${attr(image.src)}" width="${REVIEW_IMAGE_WIDTH}" alt="${attr(image.alt)}">\n\n${lead} ${words.trim()}\n${boxMarker(index, image.box)}`;
}
/** A description image embedded again as GitLab markdown (its own upload, unchanged): a box on it goes in words. */
export const originalImage = (image: Pick<ImageRef, "alt" | "src">) => `![${image.alt.replace(/[[\]\n]/g, " ").trim()}](${image.src})`;
/**
 * One comment as a GitLab draft note (invariants 410, 411): a quote and the words, or an image comment. With `uploaded`
 * (GitLab markdown for the image) and a box: `drawn`, the PNG with its box drawn into it, says "In the box drawn above";
 * otherwise (the original image, a type Follow-up doesn't draw on) "In the image above", the box only in words. Without
 * `uploaded` (not one of the project's uploads, or a whole-image comment) it is the GitHub section (the image again from
 * its own source, the area in words). Every image note keeps Follow-up's marker.
 */
export function gitlabNote(c: Pick<ReviewComment, "quote" | "image" | "body">, index: number | undefined, uploaded?: string | null, drawn = true): string {
  if (!c.image) return `${quoteMarkdown(c.quote?.exact ?? "")}\n\n${c.body.trim()}`;
  if (uploaded && c.image.box) return `${uploaded}\n\n**In the ${drawn ? "box drawn" : "image"} above (${areaWords(c.image.box)}):** ${c.body.trim()}\n${boxMarker(index ?? c.image.index, c.image.box)}`;
  return imageSection(c.image, c.body, index ?? c.image.index);
}

/** How a comment is named in the review box and the composer: its quote, or the image and where on it. */
export function commentWhere(c: Pick<ReviewComment, "quote" | "image">): string {
  if (c.quote) return `“${fold(c.quote.exact)}”`;
  const name = c.image?.alt && !/^image$/i.test(c.image.alt) ? c.image.alt : `Image ${c.image?.index ?? ""}`.trim();
  return c.image?.box ? `${name} · box at ${boxWhere(c.image.box)}` : `${name} · whole image`;
}

// ---------- reading a sent review back ----------

export type ReviewSection =
  | { kind: "text"; markdown: string }
  | { kind: "quote"; quote: string; words: string }
  | { kind: "box"; image: number; src: string; alt: string; box?: Box; words: string };
/**
 * A submitted review's body as sections the pane draws: Follow-up's image sections (read by their marker) draw the
 * box on the image, a quoted section can jump to its place in the description, anything else is plain Markdown.
 */
/** A box section's words without their lead ("**In the image above, the top right:**"): the pane draws the box itself. */
export const drawnWords = (words: string) => words.replace(/^\*\*(?:(?:In|On) the image above|In the box drawn above)[^*]*:\*\*\s*/, "");

export function reviewSections(body: string): ReviewSection[] {
  return body.split(/\n\n---\n\n/).map((part): ReviewSection => {
    const marker = parseBoxMarker(part);
    const img = /<img\b[^>]*\bsrc="([^"]+)"[^>]*>/i.exec(part);
    if (marker && img) {
      const alt = /\balt="([^"]*)"/i.exec(img[0])?.[1] ?? "";
      const unattr = (s: string) => s.replace(/&lt;/g, "<").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
      const words = part.replace(img[0], "").replace(MARKER, "").trim();
      return { kind: "box", image: marker.image, src: unattr(img[1]!), alt: unattr(alt), ...(marker.box ? { box: marker.box } : {}), words };
    }
    const lines = part.split("\n"); let n = 0;
    while (n < lines.length && /^>/.test(lines[n]!)) n++;
    if (n > 0 && n < lines.length) return { kind: "quote", quote: lines.slice(0, n).map(l => l.replace(/^> ?/, "")).join("\n").trim(), words: lines.slice(n).join("\n").trim() };
    return { kind: "text", markdown: part.trim() };
  }).filter(s => s.kind !== "text" || s.markdown);
}

/**
 * The review's body as GitHub gets it (design §1, option A): the summary, then one section per comment in description
 * order (the quote, then the words), rules between. A pending review's own body (started on github.com) follows the
 * summary, so nothing written there is lost.
 */
export function reviewBody(summary: string, comments: readonly Pick<ReviewComment, "quote" | "image" | "body" | "at">[], description: string, pendingBody = ""): string {
  const section = (c: Pick<ReviewComment, "quote" | "image" | "body">) => c.image
    ? imageSection(c.image, c.body, imageIn(description, c.image)?.index ?? c.image.index)
    : `${quoteMarkdown(c.quote?.exact ?? "")}\n\n${c.body.trim()}`;
  const parts = [summary.trim(), pendingBody.trim(), ...inDescriptionOrder(comments, description).map(section)].filter(Boolean);
  return parts.join(REVIEW_RULE);
}

/**
 * What GitLab gets on Submit, for pr_review's plan (invariant 410): each draft note in description order (a box on one of
 * the project's uploads goes as that image with the box drawn on it, uploaded first), then the one publish: the summary,
 * the reviewer state, the drafts it takes, and Approve pinned to the head.
 */
export function gitlabPlanBody(repo: string, summary: string, comments: readonly Pick<ReviewComment, "quote" | "image" | "body" | "at">[], description: string, event: ReviewEvent, theirs = 0): string {
  const notes = inDescriptionOrder(comments, description).map((c, i) => {
    // Only a PNG gets the box drawn in (read on Submit; the plan goes by its name), anything else is embedded as it is.
    const upload = c.image?.box && gitlabUpload(repo, c.image.src);
    const drawn = !!upload && /\.png$/i.test(c.image!.src);
    const shown = upload ? drawn ? "![the image with the box drawn on it](uploaded on Submit)" : originalImage(c.image!) : null;
    return `Note ${i + 1} (its own discussion):\n${gitlabNote(c, c.image ? imageIn(description, c.image)?.index : undefined, shown, drawn)}`;
  });
  const state = event === "comment" ? "reviewed" : event === "request_changes" ? "requested_changes" : null;
  const publish = [`Publish ${comments.length} ${comments.length === 1 ? "note" : "notes"}${theirs ? ` and the ${theirs} you started on GitLab` : ""}`,
    summary.trim() ? `with the summary:\n${summary.trim()}` : "with no summary", state ? `reviewer state: ${state}` : "", event === "approve" ? "then approve, pinned to the head you saw" : ""].filter(Boolean).join("; ");
  return [...notes, publish].join(REVIEW_RULE);
}

// ---------- refusals and words ----------

export type ReviewFacts = {
  key: string; event: ReviewEvent; mine: boolean | undefined; open: boolean;
  /** The head the review is pinned to, and the PR's head now. */ pinned: string; head: string;
  comments: number; onGithub: number; summary: string;
};
/** Why a review can't be sent like this, in plain words; null when it can. */
export function reviewRefusal(f: ReviewFacts): string | null {
  const repo = parsePrKey(f.key)?.repo ?? "";
  const lab = forgeOf(repo) === "gitlab" && !isGiteaRepo(repo); const one = changeNoun([repo]).one;
  if (!f.open) return `This ${one} isn't open any more.`;
  // GitLab decides Approve itself: it is sent, and a refusal shows GitLab's own words (invariant 409). Its approvals
  // read (`user_can_approve`) is no answer: gitlab.com says false for an author it then lets approve.
  if (f.event === "approve" && !lab && f.mine) return "You can't approve your own pull request.";
  if (f.mine && f.event === "request_changes") return `You can't request changes on your own ${one}.`;
  if (f.event !== "comment" && f.pinned && f.head && f.pinned !== f.head) return "Commits were pushed since you looked. Read them first, or send it as Comment.";
  // GitHub needs words for Comment and Request changes.
  if (f.event !== "approve" && !f.comments && !f.onGithub && !f.summary.trim()) return "Write a comment or a summary first.";
  return null;
}

/** The toast after a review went: "Approved #2210 with 2 comments". */
export function sentWords(key: string, event: ReviewEvent, comments: number): string {
  const ref = parsePrKey(key) ? refOf(parsePrKey(key)!.repo, parsePrKey(key)!.number) : key;
  const verb = event === "approve" ? `Approved ${ref}` : event === "request_changes" ? `Asked for changes on ${ref}` : `Commented on ${ref}`;
  return comments ? `${verb} with ${comments} ${comments === 1 ? "comment" : "comments"}` : verb;
}
export { submitLabel, submitShort, unsentWhy } from "./pr-inbox";
/**
 * The line under the review box's comments for comments the developer started on the forge itself, which go with this
 * review: GitHub's pending review, or GitLab's draft notes on a host before 19.7, whose publish sends all of them.
 */
export const startedOn = (repo: string, n: number) => `and ${n} ${n === 1 ? "comment" : "comments"} you started on ${changeNoun([repo]).site}`;
/** What the review box starts on: Approve where the developer's review is asked, Comment on their own PR. */
export const startEvent = (o: { mine: boolean; review: boolean }): ReviewEvent => o.mine ? "comment" : o.review ? "approve" : "comment";

/** A draft as the pane and pr_detail see it: each comment says whether its quote is still in the description. */
export function reviewView(key: string, d: ReviewDraft | undefined, description: string | null, onGithub = 0): ReviewView {
  const text = description === null ? null : descriptionText(description);
  return {
    key, summary: d?.summary ?? "", head: d?.head ?? "", onGithub,
    comments: inDescriptionOrder(d?.comments ?? [], description ?? "").map(c => {
      if (text === null) return { ...c, found: true };
      if (!c.image) return { ...c, found: !!c.quote && locateQuote(text, c.quote) >= 0 };
      // An image keeps its comment when it moves; its place follows it.
      const now = imageIn(description!, c.image);
      return { ...c, ...(now ? { image: { ...c.image, index: now.index } } : {}), found: !!now };
    }),
  };
}

/** pr_detail's `review`: the unsent comments and summary, bounded. */
export function reviewForAgent(v: ReviewView) {
  return {
    comments: v.comments.map(c => ({ id: c.id,
      ...(c.quote ? { quote: c.quote.exact.length > 300 ? `${c.quote.exact.slice(0, 300)}…` : c.quote.exact } : {}),
      ...(c.image ? { image: c.image.index, alt: c.image.alt, ...(c.image.box ? { box: c.image.box, area: areaWords(c.image.box) } : { area: "the whole image" }) } : {}),
      body: c.body.length > 1500 ? `${c.body.slice(0, 1500)}…` : c.body, by: c.by,
      ...(c.found ? {} : { gone: c.image ? `This image (${c.image.alt}) isn't in the description anymore; it still sends with its image.` : "This text isn't in the description anymore; it still sends with its quote." }) })),
    summary: v.summary, onGithub: v.onGithub,
  };
}
