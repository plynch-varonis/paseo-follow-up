import { test } from "node:test";
import assert from "node:assert/strict";
import { checkedApi } from "./support/checked-graphql";
import { tempDir, testStore } from "./support/store-temp-dir";
import { StatsStore } from "../server/pr-stats-store";
import { withGiteaStats } from "../server/gitea-stats";
import { statsPageQuery } from "../server/pr-stats-sync";
import { parseStatsRecord } from "../shared/pr-stats-records";

test("a Gitea PR page reads as GitHub's, and its record parses", async () => {
  process.env.FOLLOW_UP_GITEA_HOSTS = "git.example.com";
  const pr = { number: 7, title: "Fix", created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-02T00:00:00Z", merged: true, merged_at: "2026-01-02T00:00:00Z", additions: 3, deletions: 1, changed_files: 1,
    user: { login: "ann" }, base: { ref: "main" }, head: { ref: "refs/pull/7/head", label: "fix" } };
  const timeline = [{ type: "review_request", assignee: { login: "bob" }, created_at: "2026-01-01T01:00:00Z" }, { type: "comment", user: { login: "bob" }, created_at: "2026-01-01T02:00:00Z" }];
  const reviews = [{ state: "APPROVED", user: { login: "bob" }, submitted_at: "2026-01-01T03:00:00Z" }, { state: "REQUEST_REVIEW", user: { login: "bob" }, submitted_at: "2026-01-01T01:00:00Z" }];
  const fetcher = (async (url: string) => {
    const path = new URL(url).pathname.replace("/api/v1/repos/o/app", "");
    const body = path === "" ? { default_branch: "main" } : path === "/pulls" ? [pr] : path === "/pulls/7" ? pr : path.endsWith("/reviews") ? reviews : timeline;
    return new Response(JSON.stringify(body));
  }) as typeof fetch;
  const api = withGiteaStats(checkedApi({ graphql: async (_repo: string, _query: string, _variables: Record<string, string>): Promise<unknown> => { throw new Error("GitHub"); }, rest: async () => [] }) as never, { GITEA_TOKEN_GIT_EXAMPLE_COM: "t" }, fetcher);
  const answer: any = await api.graphql("git.example.com/o/app", statsPageQuery(25, false), {});
  const page = answer.data.repository.pullRequests;
  assert.equal(page.pageInfo.hasNextPage, false);
  const record = parseStatsRecord(page.nodes[0]);
  assert.deepEqual([record.a, record.s, record.h, record.rq.length, record.rv.length, record.fc.length], ["ann", "M", "fix", 1, 1, 1]);
  await assert.rejects(() => api.graphql("o/app", "q", {}), /GitHub/);
});

test("a Gitea repository's records survive a reload from disk", async t => {
  const dir = await tempDir(t, "gitea-stats-");
  const repo = "git.example.com/o/app";
  const first = testStore(StatsStore, dir);
  const stats = await first.open(repo);
  stats.meta = { ...stats.meta, highWater: 5 };
  first.save(stats); await first.flush(); first.close();
  const second = testStore(StatsStore, dir);
  assert.equal((await second.open(repo)).meta.highWater, 5);
  second.close();
});
