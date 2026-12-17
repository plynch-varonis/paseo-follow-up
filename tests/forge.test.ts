import { test } from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import {
  changeNoun, forgeOf, fullRefOf, refIn, refOf, refsOf, githubRepoOf, gitlabProjectId, isGithubRepo, isRepo, numberOfKey, parsePrKey, parsePrRef, prKeyOf, prKeyUrl, prOfUrl, prRef, prUrl, refsIn, repoOfKey, repoOfRemote, repoSchema, repoUrl, shortenKeys,
} from "../shared/forge";
import { GitlabHosts, NO_RECHECK_MS, authStatus } from "../server/gitlab-hosts";
import { linkify } from "../shared/links";
import { prLinksByNumber } from "../shared/presentation";
import { mergeScope } from "../shared/merge-click";
import { prCountText, shortRefs, titleSaysTrigger } from "../shared/attention";
import { repeatsRow, sayNew } from "../shared/headline";
import { repairBriefPrs } from "../shared/brief";
import { lifecycleOnly } from "../shared/follow-up";
import { pr as fixturePr } from "./fixtures";
import { classifyUrl } from "../shared/about";
import { classifyLink } from "../shared/linked";

// Fictional hosts and paths only (public-code-carries-no-host-identifiers).
const GL = "gitlab.acme.dev/platform/tools/app";

test("a GitHub repository and key read exactly as before", () => {
  assert.equal(forgeOf("example/app"), "github");
  assert.equal(forgeOf("my.org/app"), "github", "two segments are GitHub's even with a dot");
  assert.ok(isRepo("example/app") && isGithubRepo("example/app"));
  assert.deepEqual(parsePrKey("example/app#12"), { repo: "example/app", number: 12 });
  assert.equal(prKeyOf("example/app", 12), "example/app#12");
  assert.equal(prUrl("example/app", 12), "https://github.com/example/app/pull/12");
  assert.equal(repoUrl("example/app"), "https://github.com/example/app");
  assert.equal(prRef("example/app#12"), "#12");
  assert.equal(prRef("plain"), "plain");
  assert.equal(numberOfKey("example/app#12"), "12");
  assert.equal(numberOfKey("plain"), undefined);
  assert.equal(repoOfKey("example/app#12"), "example/app");
  for (const bad of ["example", "example/../x", "./app", "a/b/c", "example/app#"]) assert.equal(isRepo(bad), false, bad);
  assert.equal(repoSchema.safeParse("example/..").success, false);
});

test("a GitLab project is host/path at any depth, keyed the same way", () => {
  assert.equal(forgeOf(GL), "gitlab");
  assert.equal(forgeOf("gitlab.com/acme/app"), "gitlab");
  assert.equal(isGithubRepo(GL), false);
  assert.ok(isRepo(GL) && isRepo("gitlab.acme.dev:8443/acme/app"));
  assert.equal(forgeOf("gitlab.acme.dev/app"), "github", "a GitLab project always has a namespace, so two segments stay GitHub's");
  assert.deepEqual(parsePrKey(`${GL}#18`), { repo: GL, number: 18 });
  assert.equal(repoOfKey(`${GL}#18`), GL);
  assert.equal(prRef(`${GL}#18`), "!18");
  assert.equal(prUrl(GL, 18), "https://gitlab.acme.dev/platform/tools/app/-/merge_requests/18");
  assert.equal(prKeyUrl(`${GL}#18`), "https://gitlab.acme.dev/platform/tools/app/-/merge_requests/18");
  assert.equal(gitlabProjectId(GL), "platform%2Ftools%2Fapp", "encoded once");
  assert.equal(shortenKeys(`Fix checks on ${GL}#18`), "Fix checks");
  assert.equal(shortenKeys(`See ${GL}#18 and example/app#3`), "See #18 and #3");
});

test("PR URLs: GitHub, Graphite and GitLab merge requests", () => {
  assert.deepEqual(prOfUrl("https://github.com/example/app/pull/12/checks"), { repo: "example/app", number: 12, forge: "github" });
  assert.deepEqual(prOfUrl("https://app.graphite.com/github/pr/example/app/12"), { repo: "example/app", number: 12, forge: "github" });
  assert.deepEqual(prOfUrl("https://gitlab.acme.dev/platform/tools/app/-/merge_requests/18/diffs"), { repo: GL, number: 18, forge: "gitlab" });
  assert.equal(prOfUrl("https://gitlab.acme.dev/app/-/merge_requests/18"), null, "no namespace, no project");
  assert.deepEqual(parsePrRef(`${GL}#18`), { repo: GL, number: 18, forge: "gitlab" });
  assert.deepEqual(parsePrRef("https://git.acme.dev/acme/app/pulls/4"), { repo: "acme/app", number: 4, forge: "other" });
  assert.deepEqual(parsePrRef("#7"), { repo: null, number: 7, forge: "github" });
});

test("remotes: GitHub always, another host only when it is a known GitLab", () => {
  const gitlab = (host: string) => host === "gitlab.acme.dev";
  for (const r of ["https://github.com/Example/App.git", "git@github.com:example/app.git", "remote:github.com/example/app"]) assert.equal(repoOfRemote(r, gitlab), "example/app", r);
  for (const r of ["https://gitlab.acme.dev/Platform/tools/app.git", "git@gitlab.acme.dev:platform/tools/app.git", "ssh://git@gitlab.acme.dev:2222/platform/tools/app.git", "remote:gitlab.acme.dev/platform/tools/app"]) assert.equal(repoOfRemote(r, gitlab), GL, r);
  assert.equal(repoOfRemote("https://git.other.dev/acme/app.git", gitlab), null, "an unknown host has no repository");
  assert.equal(repoOfRemote("/home/user/app", gitlab), null);
  assert.equal(githubRepoOf("https://gitlab.acme.dev/acme/app.git"), null);
});

test("a GitLab host with a port keeps it end to end: the URL and the remote give one key", () => {
  const hosts = new GitlabHosts({ env: { GITLAB_HOST: "https://git.acme.dev:8443/" }, run: async () => false });
  const key = "git.acme.dev:8443/platform/app";
  assert.equal(prOfUrl("https://git.acme.dev:8443/platform/app/-/merge_requests/7")?.repo, key);
  for (const r of ["https://git.acme.dev:8443/platform/app.git", "remote:git.acme.dev:8443/platform/app", "git@git.acme.dev:platform/app.git", "ssh://git@git.acme.dev:2222/platform/app.git"])
    assert.equal(repoOfRemote(r, h => hosts.is(h), h => hosts.webHost(h)), key, r);
  assert.equal(prUrl(key, 7), "https://git.acme.dev:8443/platform/app/-/merge_requests/7", "reads and links go to the port");
  const plain = (h: string) => h === "gitlab.acme.dev";
  assert.equal(repoOfRemote("https://gitlab.acme.dev:443/platform/tools/app.git", plain), GL, "https's own port is no port, as in a URL");
  assert.equal(repoOfRemote("http://gitlab.acme.dev:80/platform/tools/app.git", plain), GL);
  assert.equal(repoOfRemote("ssh://git@gitlab.acme.dev:2222/platform/tools/app.git", plain), GL, "an ssh port is not the web host's");
});

test("a GitLab host starts with a letter or digit", () => {
  for (const repo of ["-acme.dev/platform/app", "-.acme.dev/platform/app"]) assert.equal(isRepo(repo), false, repo);
  assert.equal(repoOfRemote("https://-acme.dev/platform/app.git", () => true), null);
  assert.equal(prOfUrl("https://-acme.dev/platform/app/-/merge_requests/3"), null);
  assert.equal(isRepo("9acme.dev/platform/app"), true);
});

test("gitlab-host-check-is-lazy: nothing asked before start-up, never for github.com, once per host", async () => {
  const asked: string[][] = [];
  let now = 0;
  const hosts = new GitlabHosts({ env: { GITLAB_HOST: "https://gl.acme.dev" }, now: () => now, run: async (bin, args) => { asked.push([bin, ...args]); return args.at(-1) === "gitlab.acme.dev"; } });
  assert.equal(hosts.is("github.com"), false);
  assert.equal(hosts.is("gitlab.com"), true);
  assert.equal(hosts.is("gl.acme.dev"), true, "GITLAB_HOST is known without asking");
  assert.equal(hosts.is("gitlab.acme.dev"), false, "unknown until asked");
  assert.equal(hosts.is("git.other.dev"), false);
  await hosts.settled();
  assert.equal(asked.length, 0, "the cold start asks nothing");
  hosts.start();
  await hosts.settled();
  assert.deepEqual(asked, [["glab", "auth", "status", "--hostname", "gitlab.acme.dev"], ["glab", "auth", "status", "--hostname", "git.other.dev"]]);
  assert.equal(hosts.is("gitlab.acme.dev"), true);
  assert.equal(hosts.is("git.other.dev"), false);
  await hosts.settled();
  assert.equal(asked.length, 2, "answers are cached");
  now += NO_RECHECK_MS;
  hosts.is("git.other.dev"); hosts.is("gitlab.acme.dev");
  await hosts.settled();
  assert.equal(asked.length, 3, "a no is asked again after an hour, a yes never");
  const fake = new GitlabHosts({ env: { FOLLOW_UP_GLAB_BIN: "/opt/fake-glab" }, run: async (bin: string, args: string[]) => { asked.push([bin, ...args]); return false; } });
  fake.start(); fake.is("gitlab.acme.dev"); await fake.settled();
  assert.equal(asked.at(-1)![0], "/opt/fake-glab");
});

test("changeNoun: merge request only when every repository is on GitLab", () => {
  const pr = { one: "pull request", many: "pull requests", One: "Pull request", Many: "Pull requests", short: "PR", shorts: "PRs", site: "GitHub" };
  const mr = { one: "merge request", many: "merge requests", One: "Merge request", Many: "Merge requests", short: "MR", shorts: "MRs", site: "GitLab" };
  assert.deepEqual(changeNoun(["example/app", "example/web"]), pr, "all GitHub");
  assert.deepEqual(changeNoun([GL, "gitlab.com/acme/site"]), mr, "all GitLab");
  assert.deepEqual(changeNoun([GL, "example/app"]), pr, "mixed");
  assert.deepEqual(changeNoun([]), pr, "none");
});

test("glab's host check: no update check, a port goes in GITLAB_HOST, run outside any checkout", async () => {
  const plain = authStatus("gitlab.acme.dev", { PATH: "/usr/bin", GITLAB_HOST: "gl.acme.dev" });
  assert.deepEqual(plain.args, ["auth", "status", "--hostname", "gitlab.acme.dev"]);
  assert.equal(plain.env.GLAB_CHECK_UPDATE, "false");
  assert.equal(plain.env.GLAB_SEND_TELEMETRY, "false", "no usage event to the host");
  assert.equal(plain.env.PATH, "/usr/bin");
  const port = authStatus("gitlab.acme.dev:8443", {});
  assert.deepEqual(port.args, ["auth", "status"], "glab's --hostname refuses host:port");
  assert.equal(port.env.GITLAB_HOST, "gitlab.acme.dev:8443");
  assert.equal(port.env.GLAB_CHECK_UPDATE, "false");
  assert.equal(port.env.GLAB_SEND_TELEMETRY, "false");
  const seen: NodeJS.ProcessEnv[] = [];
  const hosts = new GitlabHosts({ env: {}, run: async (_bin, _args, env) => { seen.push(env); return true; } });
  hosts.start(); hosts.is("gitlab.acme.dev:8443"); await hosts.settled();
  assert.equal(seen[0]?.GITLAB_HOST, "gitlab.acme.dev:8443");
  assert.equal(hosts.is("gitlab.acme.dev:8443"), true);
  const { readFile } = await import("node:fs/promises");
  assert.match(await readFile(join(import.meta.dirname, "../server/gitlab-hosts.ts"), "utf8"), /cwd: tmpdir\(\)/, "glab runs outside any git checkout");
});

// one-forge-module (invariant 334): repositories and PR keys are parsed and PR URLs built only in shared/forge.ts.
const SCAN = ["index.server.ts", "index.client.tsx", "server", "shared", "client"];
/** Vendored or about Follow-up's own GitHub repository, never a tracked PR's. */
const SKIP = [/-source\.ts$/, /^server\/report-issue\//, /^server\/call-plugin\//, /^shared\/forge\.ts$/];
/** Files that may keep their own GitHub-only parse, with why. Each must still need it. */
const EXEMPT: Record<string, string> = {
  "shared/changelog.ts": "reads the plugin's own package.json repository field, which names Follow-up's GitHub repository",
};
const RULES: [string, RegExp][] = [
  ["an owner/name regex", /\[\\w\.-\][+*]\)?\\\/\(?\[\\w\.-\]/],
  ["a \"#\" split of a PR key", /\.(?:split|lastIndexOf|indexOf)\("#"\)/],
  ["a PR URL built by hand", /github\.com\/\$\{|\/pull\/\$\{|merge_requests\/\$\{/],
];
async function files(root: string, dir: string): Promise<string[]> {
  const entries = await readdir(join(root, dir), { withFileTypes: true }).catch(() => null);
  if (!entries) return [dir];
  return (await Promise.all(entries.map(e => e.isDirectory() ? files(root, join(dir, e.name)) : [join(dir, e.name)]))).flat();
}
test("one-forge-module: no owner/name regex, key split or PR URL outside shared/forge.ts", async () => {
  const root = join(import.meta.dirname, "..");
  const all = (await Promise.all(SCAN.map(d => files(root, d)))).flat().map(f => relative(root, join(root, f)))
    .filter(f => /\.(?:ts|tsx|mjs)$/.test(f) && !SKIP.some(s => s.test(f)));
  assert.ok(all.length > 100, "the sweep sees the source");
  const found: string[] = [];
  const exemptHit = new Set<string>();
  for (const file of all) {
    const text = await readFile(join(root, file), "utf8");
    for (const [what, rule] of RULES) if (rule.test(text)) { if (EXEMPT[file]) exemptHit.add(file); else found.push(`${file}: ${what}`); }
  }
  assert.deepEqual(found, [], "parse or build through shared/forge.ts");
  assert.deepEqual([...exemptHit].sort(), Object.keys(EXEMPT).sort(), "every exemption still needs its own parse");
});

// forge-refs (invariant 346): a change's reference uses its forge's sigil wherever a person reads it.
test("forge-refs: '!49' on GitLab, '#49' on GitHub; keys keep '#'", () => {
  assert.equal(refOf(GL, 49), "!49");
  assert.equal(refOf("example/app", 49), "#49");
  assert.equal(prRef(`${GL}#49`), "!49");
  assert.equal(prRef("example/app#49"), "#49");
  assert.equal(prRef("not a key"), "not a key");
  assert.equal(fullRefOf(GL, 49), `${GL}!49`);
  assert.equal(refsOf(GL, [48, 49]), "!48, !49");
  assert.equal(prKeyOf(GL, 49), `${GL}#49`, "the key is unchanged");
  assert.ok(refIn("Fix !49 first", GL, 49) && refIn("see #49", GL, 49) && !refIn("!490", GL, 49) && !refIn("a/b!49", GL, 49));
  assert.ok(refIn("see #49", "example/app", 49) && !refIn("see !49", "example/app", 49));
});
/** `#${…}` interpolations that aren't a change's number: Slack channels and other names, DOM ids, file counters. */
const NOT_A_REF = /#\$\{(?:[\w.?!]*\.name\b|rowDomId\(|thread\.channel|place\.id|c\.edited)/;
test("forge-refs: no display reference built as '#${…}' outside shared/forge.ts", async () => {
  const root = join(import.meta.dirname, "..");
  const all = (await Promise.all(SCAN.map(d => files(root, d)))).flat().map(f => relative(root, join(root, f)))
    .filter(f => /\.(?:ts|tsx|mjs)$/.test(f) && !SKIP.some(s => s.test(f)));
  const found: string[] = [];
  for (const file of all) {
    const lines = (await readFile(join(root, file), "utf8")).split("\n");
    lines.forEach((line, i) => {
      const bare = line.replace(new RegExp(NOT_A_REF.source, "g"), "");
      // A template's `#${…}` or JSX text's `#{…}` ("#{p.number}"): both draw "#" whatever the forge.
      if (/#\$\{|#\{[\w.?!]*number\b/.test(bare)) found.push(`${file}:${i + 1}`);
    });
  }
  assert.deepEqual(found, [], "use refOf / prRef / fullRefOf (or prKeyOf for a key) from shared/forge.ts");
});

test("forge-refs: a bare '!49' links a tracked GitLab MR, '#49' a GitHub PR; a Merge button and counts say MR on GitLab", () => {
  const lab = fixturePr({ key: `${GL}#49`, repo: GL, number: 49, snapshot: null });
  const hub = fixturePr({ key: "example/app#7", repo: "example/app", number: 7, snapshot: null });
  const linked = (text: string, prs: typeof lab[]) => linkify(text, prLinksByNumber(prs)).filter(r => r.url).map(r => r.text);
  assert.deepEqual(linked("see !49 and #49", [lab]), ["!49"], "on GitLab #49 is an issue");
  assert.deepEqual(linked("see #7 and !7", [hub]), ["#7"]);
  const parent = fixturePr({ key: `${GL}#48`, repo: GL, number: 48, snapshot: null });
  const scope = mergeScope({ prs: [parent, { ...lab, parent: parent.key }] }, lab.key)!;
  assert.equal(scope.label, "Merge 2 MRs");
  assert.equal(scope.detail, "Merges !48, then !49");
  assert.equal(prCountText({ merged: 0, closed: 0, total: 2 }, true, "MR"), "0 of 2 MRs merged");
});

test("forge-refs-readers: what reads a ref back out of text takes '!49' as it takes '#49'", () => {
  const key = `${GL}#49`;
  assert.equal(shortenKeys(`Fix required checks on ${GL}!49`), "Fix required checks", "a GitLab task row drops its key");
  assert.equal(shortenKeys(`See ${GL}!49 first`), "See !49 first");
  assert.equal(shortRefs(`Fix checks on ${GL}!49`, { prs: [fixturePr({ key, repo: GL, number: 49 })] }), "Fix checks on !49");
  assert.ok(titleSaysTrigger("Check retries after !143 merges", "after !143 merges"));
  assert.equal(sayNew("Merge conflict to fix on !240", { chip: "!240 running" }), "Merge conflict to fix");
  assert.equal(repeatsRow("The conflicts on !240", { chip: "!240 running" }), "repeats !240");
  assert.ok(repairBriefPrs({ kind: "review", source: "followup", ask: "Fix the conflict on !49" })!(key));
  assert.ok(lifecycleOnly({ title: "!49 needs approval", afterPrs: [key] }));
  assert.deepEqual(refsIn("#12, !49 and &#38; or a!7 x"), [{ ref: "#12", number: "12" }, { ref: "!49", number: "49" }], "never an entity or a word's '!'");
});

test("forge-refs: no ref parsed out of text with '#\\d' or '${repo}#' outside shared/forge.ts", async () => {
  const root = join(import.meta.dirname, "..");
  const all = (await Promise.all(SCAN.map(d => files(root, d)))).flat().map(f => relative(root, join(root, f)))
    .filter(f => /\.(?:ts|tsx|mjs)$/.test(f) && !SKIP.some(s => s.test(f)));
  // A '#' before a digit class in a regex, or a repo name glued to '#' to split or match on: a reader that misses '!N'.
  const PARSES = /#\(?\\{1,2}d|#\[0-9\]|\$\{[\w.]*repo[\w.]*\}#|\brepo\s*\+\s*"#"/i;
  const NOT_A_REF = /#\(\\d\+\)x\(/; // changelog image sizes ("#640x480")
  const found: string[] = [];
  for (const file of all) {
    (await readFile(join(root, file), "utf8")).split("\n").forEach((line, i) => { if (PARSES.test(line) && !NOT_A_REF.test(line)) found.push(`${file}:${i + 1}: ${line.trim().slice(0, 100)}`); });
  }
  assert.deepEqual(found, [], "read refs with refsIn / leadingRef / REF_SOURCE from shared/forge.ts");
});

test("gitlab-host-check-is-lazy: a host met again while its check is in flight is asked once, and a yes stands", async () => {
  const asked: string[] = [];
  let release!: () => void;
  const gate = new Promise<void>(r => { release = r; });
  const hosts = new GitlabHosts({ env: {}, run: async (_bin, args) => { asked.push(args.at(-1)!); if (asked.length === 1) { await gate; return true; } return false; } });
  hosts.start();
  hosts.is("gitlab.acme.dev");
  await new Promise(r => setImmediate(r));
  hosts.is("gitlab.acme.dev"); hosts.is("gitlab.acme.dev");
  release();
  await hosts.settled();
  assert.deepEqual(asked, ["gitlab.acme.dev"], "one check per host while it runs");
  assert.equal(hosts.is("gitlab.acme.dev"), true, "a late duplicate never overwrites the yes");
});

test("an explicit http(s) remote keeps its own port; only an ssh remote (or Paseo's key) takes GITLAB_HOST's", () => {
  const hosts = new GitlabHosts({ env: { GITLAB_HOST: "git.acme.dev:8443" }, run: async () => false });
  const gl = (r: string) => repoOfRemote(r, h => h === "git.acme.dev" || hosts.is(h), h => hosts.webHost(h));
  assert.equal(gl("https://git.acme.dev/platform/app.git"), "git.acme.dev/platform/app", "https on its own port stays as written, like its URL");
  assert.equal(gl("https://git.acme.dev:443/platform/app.git"), "git.acme.dev/platform/app", "443 is https's own port");
  assert.equal(prOfUrl("https://git.acme.dev/platform/app/-/merge_requests/3")?.repo, gl("https://git.acme.dev/platform/app.git"), "one key with the URL");
  assert.equal(gl("git@git.acme.dev:platform/app.git"), "git.acme.dev:8443/platform/app");
  assert.equal(gl("ssh://git@git.acme.dev:2222/platform/app.git"), "git.acme.dev:8443/platform/app");
});

test("a merge request URL without /-/ (glab on some self-managed GitLab) reads as the same key; links still use /-/", () => {
  const key = "gitlab.acme.dev/platform/tools/app#12";
  for (const url of ["https://gitlab.acme.dev/platform/tools/app/-/merge_requests/12", "https://gitlab.acme.dev/platform/tools/app/merge_requests/12",
    "https://gitlab.acme.dev/platform/tools/app/merge_requests/12/diffs", "https://gitlab.acme.dev/platform/tools/app/merge_requests/12#note_3"]) {
    const pr = prOfUrl(url);
    assert.equal(pr && prKeyOf(pr.repo, pr.number), key, url);
    assert.equal(parsePrRef(url)?.forge, "gitlab", url);
    assert.equal(classifyUrl(url)?.key, key, url);
    assert.equal(classifyUrl(url)?.url, "https://gitlab.acme.dev/platform/tools/app/-/merge_requests/12", "the link is the /-/ form");
    assert.equal(classifyLink(url)?.key, key, url);
  }
  assert.equal(prOfUrl("https://gitlab.acme.dev:8443/platform/app/merge_requests/5")?.repo, "gitlab.acme.dev:8443/platform/app");
  assert.equal(prOfUrl("https://gitlab.acme.dev/app/merge_requests/5"), null, "a project needs a namespace");
  assert.equal(prUrl("gitlab.acme.dev/platform/tools/app", 12), "https://gitlab.acme.dev/platform/tools/app/-/merge_requests/12");
});

import { prOfUrl as prOfUrlGitea, prUrl as prUrlGitea } from "../shared/forge";
test("gitea host: /pulls/N is a PR on the GitLab path", () => {
  process.env.FOLLOW_UP_GITEA_HOSTS = "gitea.example.org";
  try {
    assert.deepEqual(prOfUrlGitea("https://gitea.example.org/p/app/pulls/7"), { repo: "gitea.example.org/p/app", number: 7, forge: "gitlab" });
    assert.equal(prUrlGitea("gitea.example.org/p/app", 7), "https://gitea.example.org/p/app/pulls/7");
    assert.equal(prOfUrlGitea("https://other.example.org/p/app/pulls/7"), null);
  } finally { delete process.env.FOLLOW_UP_GITEA_HOSTS; }
});
