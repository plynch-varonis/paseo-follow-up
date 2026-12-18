import { test } from "node:test";
import assert from "node:assert/strict";
import { giteaClient } from "../server/gitea-client";
import { giteaPr, giteaReply, giteaResolve, giteaReviewers, giteaSubmit, splitDiff } from "../server/gitea-pr";
import { changeNoun, refOf, setGiteaHosts } from "../shared/forge";

const repo = "git.example.com/o/app";
function fake(routes: Record<string, unknown>) {
  const sent: [string, string, unknown][] = [];
  const fetcher = (async (url: string, init: RequestInit) => {
    const u = new URL(url), path = u.pathname.replace("/api/v1/repos/o/app", "").replace("/api/v1", "");
    if (init.method === "POST") sent.push([init.method, path, JSON.parse(String(init.body))]);
    const body = routes[`${init.method} ${path}`];
    return body === undefined ? new Response("{}", { status: 404 }) : new Response(typeof body === "string" ? body : JSON.stringify(body));
  }) as typeof fetch;
  return { client: giteaClient(repo, { GITEA_TOKEN_GIT_EXAMPLE_COM: "t" }, fetcher), sent };
}

test("a Gitea PR reads as the pane's detail: threads by line, files, checks, reviews", async () => {
  const comment = (id: number, extra: object) => ({ id, path: "a.ts", position: 3, original_position: 0, user: { login: "bob" }, body: `c${id}`, created_at: `2026-01-01T0${id}:00:00Z`, ...extra });
  const { client } = fake({
    "GET /pulls/7": { body: "desc", state: "open", user: { login: "ann" }, head: { sha: "abc1234", ref: "fix" } },
    "GET /pulls/7/reviews": [{ id: 1, state: "COMMENT", body: "words", user: { login: "bob" }, submitted_at: "2026-01-01T00:00:00Z", comments_count: 2 }, { id: 2, state: "PENDING", comments_count: 1 }],
    "GET /pulls/7/reviews/1/comments": [comment(2, {}), comment(1, { resolver: { login: "ann" } })],
    "GET /pulls/7/files": [{ filename: "a.ts", status: "changed", additions: 2, deletions: 1 }],
    "GET /commits/abc1234/status": { statuses: [{ context: "ci", status: "failure", target_url: "https://ci.example.com/1" }] },
    "GET /user": { login: "ann" },
  });
  const pr = await giteaPr(repo, 7, client);
  assert.deepEqual(pr.threads.map(t => [t.id, t.line, t.resolved, t.comments.map(c => c.body)]), [["1", 3, true, ["c1", "c2"]]]);
  assert.deepEqual([pr.files[0]!.change, pr.checks[0]!.state, pr.reviews[0]!.state, pr.mine, pr.open], ["modified", "failed", "commented", true, true]);
});

test("replies, resolves and reviews go to Gitea's own endpoints", async () => {
  const { client, sent } = fake({
    "POST /pulls/7/comments/1/replies": { id: 9, user: { login: "ann" }, body: "ok" },
    "POST /pulls/comments/1/resolve": {},
    "POST /pulls/7/reviews": { id: 4, html_url: "https://git.example.com/o/app/pulls/7#r4" },
    "GET /reviewers": [{ login: "bob", full_name: "Bob" }],
  });
  assert.equal((await giteaReply(repo, 7, "1", "ok", client)).id, "9");
  await giteaResolve(repo, "1", true, client);
  assert.match(String(await giteaSubmit(`${repo}#7`, { body: "lgtm", event: "approve", head: "abc1234" }, client)), /#r4$/);
  assert.deepEqual(sent.map(s => s[1]), ["/pulls/7/comments/1/replies", "/pulls/comments/1/resolve", "/pulls/7/reviews"]);
  assert.deepEqual(sent[2]![2], { body: "lgtm", event: "APPROVED", commit_id: "abc1234" });
  assert.deepEqual(await giteaReviewers(repo, client), [{ login: "bob", name: "Bob", kind: "user" }]);
});

test("a diff splits into each file's hunks, deletions by their old path, binaries absent", () => {
  const got = splitDiff("diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1 +1 @@\n-a\n+b\ndiff --git a/y b/y\ndeleted file mode 100644\n--- a/y\n+++ /dev/null\n@@ -1 +0,0 @@\n-z\ndiff --git a/p.png b/p.png\nBinary files differ\n");
  assert.deepEqual([...got], [["x", "@@ -1 +1 @@\n-a\n+b"], ["y", "@@ -1 +0,0 @@\n-z"]]);
});

test("a Gitea host is worded as Gitea, not GitLab, once known", () => {
  const before = process.env.FOLLOW_UP_GITEA_HOSTS; delete process.env.FOLLOW_UP_GITEA_HOSTS;
  try {
    assert.equal(refOf(repo, 7), "!7");
    setGiteaHosts(["git.example.com"]);
    assert.equal(refOf(repo, 7), "#7");
    assert.deepEqual([changeNoun([repo]).one, changeNoun([repo]).site], ["pull request", "Gitea"]);
  } finally { setGiteaHosts([]); if (before !== undefined) process.env.FOLLOW_UP_GITEA_HOSTS = before; }
});
