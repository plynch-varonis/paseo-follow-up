/**
 * The review written on a PR's description (docs/prs.md#reviews-on-the-description, invariants 384 and 385): the
 * per-host store of unsent comments (`pr-review-drafts.json`) and the one GitHub write that sends them as a review.
 *
 * Nothing reaches GitHub until Submit. Submit reads the PR once (its id, state, head and the developer's pending
 * review there), then sends one review: GraphQL `addPullRequestReview` with the body, the verdict and the pinned
 * commit, or, when the developer has a pending review they started on github.com, `submitPullRequestReview` on it
 * (GitHub keeps one pending review per person per PR), so its comments go along.
 */
import { withGithub } from "./github-usage";
import { cacheAge } from "../shared/cache-age";
import { join } from "node:path";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { WriteBehind } from "./write-behind";
import { actorBy, type Actor } from "../shared/actor";
import { forgeOf, parsePrKey, isGiteaRepo, isGithubRepo, prRef } from "../shared/forge";
import { giteaPr, giteaSubmit } from "./gitea-pr";
import { REPLY_MAX } from "../shared/pr-inbox";
import {
  GITHUB_EVENT, REVIEW_COMMENTS_MAX, QUOTE_MAX, areaWords, descriptionImages, descriptionText, fitBox, gitlabPlanBody, locateQuote, quoteOf, reviewBody, reviewDraftsFileSchema, reviewRefusal, reviewView, fold,
  type PendingReview, type ReviewAct, type ReviewDraft, type ReviewDrafts, type ReviewEvent, type ReviewPlan, type ReviewResult, type ReviewView,
} from "../shared/pr-review";

type Node = Record<string, any>;
import type { ReviewComments as ReviewCommentsMode } from "../shared/pr-workflow";

/** The PR as Submit reads it, once: never guessed from the list. */
export type PrForReview = { id: string; open: boolean; head: string; mine: boolean | undefined; body: string; pending: PendingReview | null };
/** What PrReviews needs of server/gitlab-review.ts, loaded on demand (invariant 335). */
export type GitlabReviewer = Pick<import("./gitlab-review").GitlabReview, "read" | "submit">;
/** How long a GitLab read for the review box's "you started on GitLab" line is kept. */
export const GITLAB_DRAFTS_KEEP_MS = 60_000;

export type PrReviewsDeps = {
  dir: string;
  now?: () => number;
  graphql: (repo: string, query: string, variables: Record<string, string>) => Promise<Node>;
  /** The description the pane last read (no request); null when none is kept. */
  kept?: (key: string) => { body: string; pending: PendingReview | null } | null;
  /** The repository's Review comments setting (invariant 245): an agent's review runs only under "reply". */
  reviewComments?: (repo: string) => ReviewCommentsMode;
  /** After a review is sent: the pane's kept read and the list read again. */
  sent?: (key: string, event: ReviewEvent) => void;
  /** GitLab merge requests (invariant 410): the reader and writer, loaded on the first GitLab review. */
  gitlab?: () => Promise<GitlabReviewer>;
};

export const reviewQuery = (number: number) => `query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { pullRequest(number: ${Math.trunc(number)}) { id state headRefOid viewerDidAuthor body
  reviews(states: [PENDING], first: 5) { nodes { id body viewerDidAuthor comments { totalCount } } } } } }`;
// The commit and the verdict are written into the query text (RepoApi.graphql sends string values only): the commit a
// checked hex object id, the verdict one of GITHUB_EVENT's three words.
const oid = (sha: string) => { if (!/^[0-9a-f]{7,40}$/i.test(sha)) throw new Error("GitHub didn't give this PR a head commit."); return sha; };
const addReview = (commit: string, event: string) => `mutation($pr: ID!, $body: String!) { addPullRequestReview(input: { pullRequestId: $pr, commitOID: "${oid(commit)}", body: $body, event: ${event} }) { pullRequestReview { id url state } } }`;
const submitPending = (event: string) => `mutation($review: ID!, $body: String!) { submitPullRequestReview(input: { pullRequestReviewId: $review, body: $body, event: ${event} }) { pullRequestReview { id url state } } }`;

/** The developer's own pending review in a PR read (GitHub shows a pending review only to its author). */
export function pendingOf(pr: Node | undefined): PendingReview | null {
  const n = (pr?.reviews?.nodes ?? []).find((r: Node) => r && typeof r.id === "string" && r.viewerDidAuthor !== false);
  return n ? { id: n.id, comments: Number(n.comments?.totalCount) || 0, body: String(n.body ?? "") } : null;
}

export class PrReviews {
  private value: ReviewDrafts | null = null;
  /** The last GitLab read per key, for the review box's line about drafts the developer started on GitLab. */
  private labRead = new Map<string, { at: number; mr: Promise<import("./gitlab-review").GitlabMrForReview> }>();
  private store: WriteBehind<ReviewDrafts> | null = null;
  private now: () => number;
  constructor(private d: PrReviewsDeps) { this.now = d.now ?? Date.now; }

  private get path() { return join(this.d.dir, "pr-review-drafts.json"); }
  private async all(): Promise<ReviewDrafts> {
    if (this.value) return this.value;
    try { const p = reviewDraftsFileSchema.safeParse(JSON.parse(await readFile(this.path, "utf8"))); this.value = p.success ? p.data : {}; }
    catch { this.value = {}; }
    this.store ??= new WriteBehind<ReviewDrafts>({ path: this.path, encode: v => JSON.stringify(v) });
    return this.value;
  }
  private save(next: ReviewDrafts) { this.value = next; this.store?.set(next); }

  /** Unsent comments per PR key (the list's "Submit review · N" and the batch refusal, invariant 385). */
  async counts(): Promise<Record<string, number>> {
    const all = await this.all();
    return Object.fromEntries(Object.entries(all).filter(([, d]) => d.comments.length).map(([k, d]) => [k, d.comments.length]));
  }
  /** One PR's review as the pane draws it, from what is kept (no GitHub read). */
  async view(key: string, description?: string | null): Promise<ReviewView> {
    const kept = this.d.kept?.(key) ?? null;
    const d = (await this.all())[key];
    return reviewView(key, d, description ?? kept?.body ?? null, kept?.pending?.comments ?? await this.labDrafts(key, d));
  }
  /**
   * On a GitLab host before 19.7, publishing sends every draft the developer has on the merge request, so the review box
   * says how many they started on GitLab (invariant 410). Read only while something is written, kept a minute.
   */
  private async labDrafts(key: string, d: ReviewDraft | undefined): Promise<number> {
    if (!this.d.gitlab || forgeOf(parsePrKey(key)?.repo ?? "") !== "gitlab" || !d || !(d.comments.length || d.summary.trim())) return 0;
    const mr = await this.gitlabRead(key, false).catch(() => null);
    return mr && !mr.only ? mr.drafts : 0;
  }
  private gitlabRead(key: string, fresh: boolean) {
    const hit = this.labRead.get(key);
    if (!fresh && hit && cacheAge(this.now(), hit.at) < GITLAB_DRAFTS_KEEP_MS) return hit.mr;
    const mr = this.d.gitlab!().then(g => g.read(key));
    this.labRead.set(key, { at: this.now(), mr }); void mr.catch(() => this.labRead.delete(key));
    return mr;
  }
  /** Drafts of PRs no longer open (the list read them merged or closed) go: nothing left to send them to. */
  async prune(closed: readonly string[]) {
    const all = await this.all();
    if (!closed.some(k => all[k])) return;
    const next = { ...all }; for (const k of closed) delete next[k];
    this.save(next);
  }

  private agentBlocked(key: string, actor: Actor): string | null {
    if (actor.kind !== "agent") return null;
    const repo = parsePrKey(key)?.repo ?? "";
    const mode = this.d.reviewComments?.(repo) ?? "reply";
    return mode === "reply" ? null
      : `Review comments for ${repo} are left to people (Settings → Pull requests → Shipping PRs → Review comments: ${mode === "fix" ? "Fix only" : "Off"}), so an agent doesn't write or send a review there.`;
  }
  private async read(key: string): Promise<PrForReview> {
    const ref = parsePrKey(key);
    if (ref && isGiteaRepo(ref.repo)) {
      const pr = await giteaPr(ref.repo, ref.number);
      return { id: key, open: pr.open, head: pr.head, mine: pr.mine, body: pr.body, pending: null };
    }
    if (ref && forgeOf(ref.repo) === "gitlab") {
      if (!this.d.gitlab) throw new Error("Reviews on GitLab merge requests aren't available on this host.");
      const mr = await this.gitlabRead(key, true);
      // A host before 19.7 publishes every draft the developer has there: they go along, as GitHub's pending review does.
      return { id: key, open: mr.open, head: mr.head, mine: mr.mine, body: mr.body, pending: mr.only || !mr.drafts ? null : { id: "", comments: mr.drafts, body: "" } };
    }
    if (!ref || !isGithubRepo(ref.repo)) throw new Error("Not a pull request key.");
    const [owner, name] = ref.repo.split("/");
    const reply = await withGithub({ path: "pr-details" }, () => this.d.graphql(ref.repo, reviewQuery(ref.number), { owner: owner!, name: name! }));
    const pr = reply?.data?.repository?.pullRequest;
    if (!pr || typeof pr.id !== "string") throw new Error(reply?.errors?.[0]?.message ?? `GitHub didn't return ${prRef(key)}.`);
    return { id: pr.id, open: pr.state === "OPEN", head: String(pr.headRefOid ?? ""), mine: typeof pr.viewerDidAuthor === "boolean" ? pr.viewerDidAuthor : undefined, body: String(pr.body ?? ""), pending: pendingOf(pr) };
  }

  /** What a change would do (pr_review's dry run): where a comment lands, the exact body Submit sends, any refusal. */
  async plan(a: ReviewAct, actor: Actor): Promise<ReviewPlan> {
    const blocked = this.agentBlocked(a.key, actor);
    const d = (await this.all())[a.key];
    const base = { key: a.key, op: a.op, comments: d?.comments.length ?? 0 };
    const local = this.localRefusal(a, d);
    if (a.op === "submit" || a.op === "add") {
      let pr: PrForReview;
      try { pr = await this.read(a.key); } catch (e) { return { ...base, onGithub: 0, refused: blocked ?? (e as Error).message }; }
      if (a.op === "add" && a.image) {
        const img = descriptionImages(pr.body)[a.image - 1];
        return { ...base, onGithub: pr.pending?.comments ?? 0, where: img ? `on image ${img.index} ("${short(img.alt)}"), ${a.box ? areaWords(a.box) : "the whole image"}` : `nowhere: the description has ${imagesWord(pr.body)}`,
          refused: blocked ?? local ?? (img ? null : noImage(a.image, pr.body)) };
      }
      if (a.op === "add") {
        const where = a.quote ? locateQuote(descriptionText(pr.body), a.quote) : -1;
        return { ...base, onGithub: pr.pending?.comments ?? 0, where: where >= 0 ? `under "${short(a.quote!.exact)}"` : "nowhere: that text isn't in the description",
          refused: blocked ?? local ?? (where < 0 ? "That text isn't in the description. Quote it as the description has it (pr_detail's body)." : null) };
      }
      const event = a.event ?? "comment";
      const summary = a.summary ?? d?.summary ?? "";
      const pinned = a.head ?? d?.head ?? pr.head;
      const planRepo = parsePrKey(a.key)?.repo ?? "";
      const lab = forgeOf(planRepo) === "gitlab" && !isGiteaRepo(planRepo);
      return { ...base, event, head: pinned, onGithub: pr.pending?.comments ?? 0,
        body: lab ? gitlabPlanBody(parsePrKey(a.key)!.repo, summary, d?.comments ?? [], pr.body, event, pr.pending?.comments ?? 0) : reviewBody(summary, d?.comments ?? [], pr.body, pr.pending?.body),
        refused: blocked ?? local ?? reviewRefusal({ key: a.key, event, mine: pr.mine, open: pr.open, pinned, head: pr.head, comments: d?.comments.length ?? 0, onGithub: pr.pending?.comments ?? 0, summary }) };
    }
    return { ...base, onGithub: this.d.kept?.(a.key)?.pending?.comments ?? 0, refused: blocked ?? local };
  }
  /** Refusals that need no read: a missing id, empty words, the cap. */
  private localRefusal(a: ReviewAct, d: ReviewDraft | undefined): string | null {
    if ((a.op === "add" || a.op === "edit") && !a.body?.trim()) return "Write the comment first.";
    if (a.op === "add" && a.quote && a.image) return "A comment is on quoted text or on an image, not both.";
    if (a.op === "add" && !a.quote?.exact.trim() && !a.image) return "Quote the text the comment is about, or name the image (1-based).";
    if (a.box && !fitBox(a.box)) return "That box is too small; draw it around the part you mean.";
    if (a.box && a.op === "add" && !a.image) return "A box goes with an image.";
    if (a.op === "add" && (d?.comments.length ?? 0) >= REVIEW_COMMENTS_MAX) return `A review here holds at most ${REVIEW_COMMENTS_MAX} comments; submit it first.`;
    if ((a.op === "edit" || a.op === "remove") && !d?.comments.some(c => c.id === a.id)) return "That comment isn't in this review any more.";
    if (a.op === "discard" && !d) return "Nothing to discard.";
    return null;
  }

  /** Runs one change: the pane's buttons at once, pr_review once confirmed. */
  async act(a: ReviewAct, actor: Actor): Promise<ReviewResult> {
    const blocked = this.agentBlocked(a.key, actor);
    if (blocked) throw new Error(blocked);
    const all = await this.all();
    const d = all[a.key];
    const local = this.localRefusal(a, d);
    if (local) throw new Error(local);
    const draft: ReviewDraft = d ?? { summary: "", head: a.head ?? "", comments: [], at: this.now() };
    const put = (next: ReviewDraft | null) => { const n = { ...all }; if (next && (next.comments.length || next.summary.trim())) n[a.key] = next; else delete n[a.key]; this.save(n); };
    switch (a.op) {
      case "add": {
        if (a.image) {
          // The image comes from the description as the pane last read it (an agent's from a fresh read): its alt and
          // the source the body writes, so the review re-embeds a link that doesn't expire.
          const body = actor.kind !== "agent" && this.d.kept?.(a.key)?.body || (await this.read(a.key)).body;
          const img = descriptionImages(body)[a.image - 1];
          if (!img) throw new Error(noImage(a.image, body));
          const box = a.box ? fitBox(a.box)! : undefined;
          const comment = { id: randomUUID().slice(0, 12), image: { index: img.index, alt: img.alt.slice(0, 300), src: img.src, ...(box ? { box } : {}) }, body: a.body!.trim().slice(0, REPLY_MAX), at: this.now(), by: actorBy(actor),
            ...(actor.kind === "agent" && actor.title ? { byName: actor.title } : {}) };
          put({ ...draft, head: draft.head || a.head || "", comments: [...draft.comments, comment], at: this.now() });
          break;
        }
        let quote = a.quote!;
        if (actor.kind === "agent") {
          // An agent gives the words; they must be in the description, and get their context from it.
          const pr = await this.read(a.key);
          const text = fold(descriptionText(pr.body));
          const at = locateQuote(text, quote);
          if (at < 0) throw new Error("That text isn't in the description. Quote it as the description has it (pr_detail's body).");
          quote = quoteOf(text, at, at + fold(quote.exact).length);
        }
        const comment = { id: randomUUID().slice(0, 12), quote: { ...quote, exact: quote.exact.slice(0, QUOTE_MAX) }, body: a.body!.trim().slice(0, REPLY_MAX), at: this.now(), by: actorBy(actor),
          ...(actor.kind === "agent" && actor.title ? { byName: actor.title } : {}) };
        put({ ...draft, head: draft.head || a.head || "", comments: [...draft.comments, comment], at: this.now() });
        break;
      }
      // An edit may move an image comment's box too (the viewer's numbered boxes).
      case "edit": put({ ...draft, comments: draft.comments.map(c => c.id === a.id ? { ...c, body: a.body!.trim().slice(0, REPLY_MAX), ...(c.image && a.box ? { image: { ...c.image, box: fitBox(a.box)! } } : {}) } : c) }); break;
      case "remove": put({ ...draft, comments: draft.comments.filter(c => c.id !== a.id) }); break;
      case "summary": put({ ...draft, summary: (a.summary ?? "").slice(0, REPLY_MAX), head: draft.head || a.head || "" }); break;
      case "discard": put(null); break;
      case "submit": return this.submit(a, draft, all);
    }
    return { review: await this.view(a.key) };
  }

  private async submit(a: ReviewAct, draft: ReviewDraft, all: ReviewDrafts): Promise<ReviewResult> {
    const pr = await this.read(a.key);
    const event: ReviewEvent = a.event ?? "comment";
    const summary = a.summary ?? draft.summary;
    const pinned = a.head ?? draft.head ?? pr.head;
    const why = reviewRefusal({ key: a.key, event, mine: pr.mine, open: pr.open, pinned: pinned || pr.head, head: pr.head, comments: draft.comments.length, onGithub: pr.pending?.comments ?? 0, summary });
    if (why) throw new Error(why);
    if (isGiteaRepo(parsePrKey(a.key)!.repo)) {
      const url = await giteaSubmit(a.key, { body: reviewBody(summary, draft.comments, pr.body), event, head: pinned || pr.head });
      const next = { ...all }; delete next[a.key]; this.save(next);
      this.d.sent?.(a.key, event);
      return { review: await this.view(a.key), sent: { event, comments: draft.comments.length, url } };
    }
    if (forgeOf(parsePrKey(a.key)!.repo) === "gitlab") {
      // Invariant 410: draft notes, one publish with the verdict's state, then Approve pinned to the head seen.
      const mr = await this.gitlabRead(a.key, false);
      const out = await (await this.d.gitlab!()).submit(a.key, mr, { comments: draft.comments, summary, event, head: pinned || pr.head });
      const next = { ...all }; delete next[a.key]; this.save(next); this.labRead.delete(a.key);
      // What GitLab took: an approval that didn't go leaves the sent comments a Comment, and the warning says why.
      const took: ReviewEvent = out.warning && event === "approve" ? "comment" : event;
      this.d.sent?.(a.key, took);
      return { review: await this.view(a.key), sent: { event: took, comments: out.published, url: out.url, ...(out.warning ? { warning: out.warning } : {}) } };
    }
    const body = reviewBody(summary, draft.comments, pr.body, pr.pending?.body);
    const repo = parsePrKey(a.key)!.repo;
    const reply = pr.pending
      ? await withGithub({ path: "pr-actions" }, () => this.d.graphql(repo, submitPending(GITHUB_EVENT[event]), { review: pr.pending!.id, body }))
      : await withGithub({ path: "pr-actions" }, () => this.d.graphql(repo, addReview(pinned || pr.head, GITHUB_EVENT[event]), { pr: pr.id, body }));
    const review = reply?.data?.[pr.pending ? "submitPullRequestReview" : "addPullRequestReview"]?.pullRequestReview;
    // A failure keeps everything and says what GitHub said.
    if (!review) throw new Error(`GitHub didn't take the review: ${reply?.errors?.[0]?.message ?? "no answer"}`);
    const next = { ...all }; delete next[a.key]; this.save(next);
    this.d.sent?.(a.key, event);
    return { review: await this.view(a.key), sent: { event, comments: draft.comments.length + (pr.pending?.comments ?? 0), url: typeof review.url === "string" ? review.url : null } };
  }

  async flush() { await this.store?.flush(); }
  async close() { await this.flush().catch(() => undefined); }
}

const imagesWord = (body: string) => { const n = descriptionImages(body).length; return n ? `${n} ${n === 1 ? "image" : "images"}` : "no images"; };
const noImage = (n: number, body: string) => `The description has no image ${n} (it has ${imagesWord(body)}; count them from 1 in pr_detail's body).`;
const short = (s: string) => { const f = fold(s); return f.length > 60 ? `${f.slice(0, 60)}…` : f; };
