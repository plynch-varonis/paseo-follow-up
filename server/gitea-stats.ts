import { isGiteaRepo } from "../shared/forge";
import { giteaClient } from "./gitea-client";
export { isGiteaRepo };
import type { GithubApi } from "./github-api";

/**
 * PR statistics on Gitea (docs/pr-stats.md#gitea): answers the sync's and the estimate's GraphQL reads from Gitea's
 * REST API (server/gitea-client.ts), in GitHub's shape, so the sync, store and metrics stay one code path. No
 * `rateLimit` points are charged: a Gitea has no point budget.
 */

type Node = Record<string, any>;
type Graphql = Pick<GithubApi, "graphql">;
/** PRs read at once: each costs three requests (the PR for its size, reviews, timeline). */
const PARALLEL = 4;
const WIP = /^\s*(WIP|\[WIP\])\s*:?/i;
const REVIEW: Record<string, string> = { APPROVED: "APPROVED", REQUEST_CHANGES: "CHANGES_REQUESTED", COMMENT: "COMMENTED" };
const actor = (u: Node | null | undefined) => u?.login ? { login: u.login as string, __typename: "User" } : null;

export function giteaStatsNode(pr: Node, reviews: Node[], timeline: Node[]): Node {
  const events: Node[] = [], comments: Node[] = [];
  for (const e of timeline) {
    if (!e) continue;
    if (e.type === "comment") comments.push({ createdAt: e.created_at, author: actor(e.user) });
    else if (e.type === "review_request") {
      const who = e.assignee_team?.name ? { __typename: "Team", slug: e.assignee_team.name } : actor(e.assignee);
      events.push({ __typename: e.removed_assignee ? "ReviewRequestRemovedEvent" : "ReviewRequestedEvent", createdAt: e.created_at, requestedReviewer: who });
    } else if (e.type === "change_title" && WIP.test(e.old_title ?? "") !== WIP.test(e.new_title ?? ""))
      events.push({ __typename: WIP.test(e.new_title ?? "") ? "ConvertToDraftEvent" : "ReadyForReviewEvent", createdAt: e.created_at });
  }
  // PENDING and REQUEST_REVIEW rows aren't responses.
  const done = reviews.filter(r => REVIEW[r.state]).map(r => ({ state: r.dismissed ? "DISMISSED" : REVIEW[r.state], submittedAt: r.submitted_at, author: actor(r.user) }));
  // A deleted branch reads back as refs/pull/N/head; the label keeps its name (stacks match on it).
  const head: string = pr.head?.ref?.startsWith("refs/pull/") ? pr.head?.label ?? "" : pr.head?.ref ?? "";
  return {
    number: pr.number, title: pr.title, createdAt: pr.created_at, updatedAt: pr.updated_at, closedAt: pr.closed_at, mergedAt: pr.merged_at,
    state: pr.merged ? "MERGED" : pr.state === "closed" ? "CLOSED" : "OPEN", isDraft: !!pr.draft || WIP.test(pr.title ?? ""),
    additions: pr.additions, deletions: pr.deletions, changedFiles: pr.changed_files,
    author: actor(pr.user), baseRefName: pr.base?.ref, headRefName: head,
    reviews: { totalCount: done.length, nodes: done }, comments: { totalCount: comments.length, nodes: comments },
    timelineItems: { pageInfo: { hasNextPage: false }, nodes: events },
  };
}

export function withGiteaStats(github: Graphql, env: NodeJS.ProcessEnv = process.env, fetcher: typeof fetch = fetch): Graphql {
  return {
    graphql: (async (repo: string, query: string, variables: Record<string, unknown> = {}) => {
      if (!isGiteaRepo(repo)) return github.graphql(repo, query, variables as never);
      const { get, all, root, owner } = giteaClient(repo, env, fetcher);
      const list = (limit: number, page: number) => get(`/pulls?state=all&sort=recentupdate&limit=${limit}&page=${page}`) as Promise<Node[]>;

      if (query.includes("search(type:ISSUE")) {
        const since = Date.parse(/updated:>=(\S+)/.exec(String(variables.q))?.[1] ?? "");
        let issueCount = 0;
        for (let page = 1; page <= 500; page++) {
          const got = await list(50, page);
          const inside = got.filter(p => Date.parse(p.updated_at) >= since).length;
          issueCount += inside;
          if (got.length < 50 || inside < got.length) break;
        }
        return { data: { repository: { id: repo }, search: { issueCount } } };
      }
      // The team filter's `org/slug`: a Gitea organization's team, by name.
      if (query.includes("organization(login:")) {
        const teams = (await root(`/orgs/${encodeURIComponent(String(variables.org ?? owner))}/teams/search?q=${encodeURIComponent(String(variables.slug))}`))?.data ?? [];
        const team = teams.find((t: Node) => String(t.name).toLowerCase() === String(variables.slug).toLowerCase());
        if (!team) return { data: { organization: null } };
        const members = await root(`/teams/${team.id}/members?limit=50`) as Node[];
        return { data: { organization: { team: { members: { nodes: members.map(m => ({ login: m.login })) } } } } };
      }
      // Reviews are never cut short here, so there is no follow-up query.
      if (!query.includes("pullRequests(first:")) return { data: { repository: {} } };

      // The cursor is how many PRs were read, so it survives the sync halving the page size.
      const size = Math.min(50, Number(/pullRequests\(first:(\d+)/.exec(query)![1]));
      const offset = Number(variables.after ?? 0);
      const page = Math.floor(offset / size) + 1;
      const [info, got] = await Promise.all([get(""), list(size, page)]);
      const prs = got.slice(offset % size);
      const nodes: Node[] = [];
      for (let i = 0; i < prs.length; i += PARALLEL) nodes.push(...await Promise.all(prs.slice(i, i + PARALLEL).map(async p => {
        const [pr, reviews, timeline] = await Promise.all([get(`/pulls/${p.number}`), all(`/pulls/${p.number}/reviews`), all(`/issues/${p.number}/timeline`)]);
        return giteaStatsNode(pr, reviews, timeline);
      })));
      return { data: { repository: { defaultBranchRef: { name: info.default_branch }, pullRequests: { pageInfo: { hasNextPage: got.length === size, endCursor: String(offset + prs.length) }, nodes } } } };
    }) as GithubApi["graphql"],
  };
}
