/**
 * The Pull requests pane, reviews and reviewer suggestions on Gitea (docs/prs.md#gitea). Gitea PRs follow the GitLab
 * path for their list and merges (scripts/glab-gitea); what a GitLab merge request doesn't have here (diffs, review
 * threads) comes straight from Gitea's REST API, in the pane's own shapes.
 */
import { prRef, parsePrKey, refOf } from "../shared/forge";
import { REVIEW_BODY_MAX, REVIEWS_PAGE, type PrDetail, type ReviewThread, type SubmittedReview } from "../shared/pr-inbox";
import { GITHUB_EVENT, type ReviewEvent } from "../shared/pr-review";
import { giteaClient, type GiteaClient } from "./gitea-client";

type Node = Record<string, any>;
const ms = (iso: unknown) => typeof iso === "string" ? Date.parse(iso) || 0 : 0;
const loginOf = (u: Node | null | undefined): string => String(u?.login ?? "ghost");
const person = (u: Node | null | undefined) => ({ author: loginOf(u), ...(u?.full_name ? { name: String(u.full_name) } : {}) });

export function giteaComment(c: Node): ReviewThread["comments"][number] {
  return { id: String(c.id), ...person(c.user), body: String(c.body ?? ""), at: ms(c.created_at), url: String(c.html_url ?? "") };
}

/** Gitea lists review comments flat; a thread is the comments on one line of one file, oldest first. */
export function giteaThreads(comments: Node[]): ReviewThread[] {
  const at = new Map<string, Node[]>();
  for (const c of [...comments].sort((a, b) => ms(a.created_at) - ms(b.created_at) || a.id - b.id)) {
    const key = `${c.path}:${c.position ?? 0}:${c.original_position ?? 0}`;
    const list = at.get(key); if (list) list.push(c); else at.set(key, [c]);
  }
  return [...at.values()].map(list => {
    const root = list[0]!, resolved = !!root.resolver;
    return { id: String(root.id), path: String(root.path ?? ""), line: root.position || root.original_position || null, resolved, outdated: false,
      canReply: true, canResolve: !resolved, canUnresolve: resolved, comments: list.map(giteaComment), more: 0 };
  });
}

const STATE: Record<string, SubmittedReview["state"]> = { APPROVED: "approved", REQUEST_CHANGES: "changes_requested", COMMENT: "commented" };
function submitted(reviews: Node[]): SubmittedReview[] {
  return reviews.filter(r => STATE[r.state] && String(r.body ?? "").trim()).slice(-REVIEWS_PAGE).map(r => ({
    id: String(r.id), ...person(r.user), state: r.dismissed ? "dismissed" : STATE[r.state]!,
    body: String(r.body).slice(0, REVIEW_BODY_MAX), at: ms(r.submitted_at), url: String(r.html_url ?? ""),
  }));
}

const CHANGE: Record<string, PrDetail["files"][number]["change"]> = { added: "added", modified: "modified", changed: "modified", deleted: "removed", removed: "removed", renamed: "renamed", copied: "copied" };
const CHECK: Record<string, PrDetail["checks"][number]["state"]> = { success: "passed", warning: "passed", failure: "failed", error: "failed", pending: "running", skipped: "skipped" };

/** The login the token is, asked once per host. */
const logins = new Map<string, Promise<string>>();
function me(repo: string, client: GiteaClient): Promise<string> {
  const host = repo.split("/")[0]!;
  let hit = logins.get(host);
  if (!hit) { hit = client.root("/user").then(u => loginOf(u)); logins.set(host, hit); hit.catch(() => logins.delete(host)); }
  return hit;
}

export type GiteaPr = Pick<PrDetail, "body" | "threads" | "threadsTotal" | "threadsCursor" | "reviews" | "files" | "filesTotal" | "filesCursor" | "assignees" | "checks" | "checksTotal" | "mine">
  & { head: string; branch: string; open: boolean };

export async function giteaPr(repo: string, number: number, client = giteaClient(repo)): Promise<GiteaPr> {
  const [pr, reviews, files, login] = await Promise.all([client.get(`/pulls/${number}`), client.all(`/pulls/${number}/reviews`), client.all(`/pulls/${number}/files`), me(repo, client).catch(() => null)]);
  const head = String(pr.head?.sha ?? "");
  const [comments, status] = await Promise.all([
    Promise.all(reviews.filter((r: Node) => r.state !== "PENDING" && r.state !== "REQUEST_REVIEW" && r.comments_count !== 0).map((r: Node) => client.all(`/pulls/${number}/reviews/${r.id}/comments`))),
    head ? client.get(`/commits/${head}/status`).catch(() => null) : null,
  ]);
  const threads = giteaThreads(comments.flat());
  const checks = (status?.statuses ?? []).map((s: Node) => ({ name: String(s.context ?? "check"), state: CHECK[s.status] ?? "running", url: /^https:\/\//.test(s.target_url ?? "") ? String(s.target_url) : null }));
  return {
    body: String(pr.body ?? ""), threads, threadsTotal: threads.length, threadsCursor: null, reviews: submitted(reviews),
    files: files.map((f: Node) => ({ path: String(f.filename), change: CHANGE[f.status] ?? "changed", additions: Number(f.additions) || 0, deletions: Number(f.deletions) || 0 })),
    filesTotal: files.length, filesCursor: null,
    assignees: (pr.assignees ?? []).map((a: Node) => ({ login: loginOf(a), ...(a.full_name ? { name: String(a.full_name) } : {}) })),
    checks, checksTotal: checks.length, ...(login ? { mine: loginOf(pr.user).toLowerCase() === login.toLowerCase() } : {}),
    head, branch: String(pr.head?.ref ?? ""), open: pr.state === "open",
  };
}

/** Each file's hunks out of a unified diff, keyed by its path now; a file with none (binary, a pure rename) is absent. */
export function splitDiff(diff: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const part of diff.split(/^(?=diff --git )/m)) {
    const at = part.search(/^@@/m);
    if (at < 0) continue;
    const header = part.slice(0, at);
    // "+++ b/path" names it; a deletion's is /dev/null, so then "--- a/path".
    const path = /^\+\+\+ b\/(.*?)\t?$/m.exec(header)?.[1] ?? /^--- a\/(.*?)\t?$/m.exec(header)?.[1];
    if (path) out.set(path, part.slice(at).replace(/\n$/, ""));
  }
  return out;
}
export const giteaDiff = async (repo: string, number: number, client = giteaClient(repo)) => splitDiff(await client.text(`/pulls/${number}.diff`));

export const giteaReply = async (repo: string, number: number, thread: string, body: string, client = giteaClient(repo)) =>
  giteaComment(await client.post(`/pulls/${number}/comments/${Number(thread)}/replies`, { body }));
export const giteaResolve = async (repo: string, thread: string, resolved: boolean, client = giteaClient(repo)) => {
  await client.post(`/pulls/comments/${Number(thread)}/${resolved ? "resolve" : "unresolve"}`);
};

/** Sends the pane's review (verdict and one body), pinned to the commit the developer saw. */
export async function giteaSubmit(key: string, o: { body: string; event: ReviewEvent; head: string }, client?: GiteaClient): Promise<string | null> {
  const ref = parsePrKey(key);
  if (!ref) throw new Error(`Not a pull request key: ${prRef(key)}.`);
  const event = GITHUB_EVENT[o.event] === "APPROVE" ? "APPROVED" : GITHUB_EVENT[o.event];
  const review = await (client ?? giteaClient(ref.repo)).post(`/pulls/${ref.number}/reviews`, { body: o.body, event, commit_id: o.head });
  if (!review?.id) throw new Error(`Gitea didn't take the review of ${refOf(ref.repo, ref.number)}.`);
  return typeof review.html_url === "string" ? review.html_url : null;
}

/** The repository's possible reviewers. Users only: the merge-request writer (glab-gitea) asks users, not teams. */
export async function giteaReviewers(repo: string, client = giteaClient(repo)): Promise<{ login: string; name: string | null; kind: "user" }[]> {
  const people = await client.get("/reviewers") as Node[];
  return people.filter(p => p?.login).map(p => ({ login: String(p.login), name: p.full_name ? String(p.full_name) : null, kind: "user" as const }));
}
