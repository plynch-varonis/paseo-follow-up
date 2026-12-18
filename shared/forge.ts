import { z } from "zod";
import { lazySchema } from "./lazy-schema";

/**
 * The one place that knows what a repository and a PR key look like, and where they live (invariant 334,
 * `one-forge-module`). A repository is either GitHub's `owner/name` or GitLab's `host/group/…/project` (the first
 * segment is the host, with a dot, and the project sits at any depth under it, self-hosted or gitlab.com). A PR key is
 * `<repo>#<number>` for both; GitLab's merge request iid is the number. Every other module parses and builds through
 * this one: no owner/name regex, no `"#"` split of a key and no PR URL built anywhere else
 * (`tests/forge.test.ts`). GitHub keys are byte for byte what they were before GitLab existed, so nothing migrates.
 */
export type Forge = "github" | "gitlab";

const SEG = "[\\w.-]+";
const HOST = "[a-z0-9][a-z0-9-]*(?:\\.[a-z0-9-]+)+(?::\\d{1,5})?";
/** A GitHub repository, `owner/name`. GitHub-only features (reviewers, PR stats, Graphite, the browser bridge, trackers) take only these. */
export const GITHUB_REPO = new RegExp(`^${SEG}/${SEG}$`);
/** A GitLab project, `host/group[/subgroup…]/project`: a dotted host (optional port) and at least two path segments under it. */
export const GITLAB_REPO = new RegExp(`^${HOST}(?:/${SEG}){2,21}$`, "i");
/** Any repository a PR can live in. */
export const REPO = new RegExp(`^(?:${SEG}/${SEG}|${HOST}(?:/${SEG}){2,21})$`, "i");
/** A PR key, `<repo>#<number>`. */
export const PR_KEY = new RegExp(`^(${REPO.source.slice(1, -1)})#(\\d+)$`, "i");
const REPO_MAX = 300;

const noDotSegments = (repo: string) => repo.split("/").every(p => p !== "." && p !== "..");
/** Whether a string is a repository of either forge (no `.`/`..` segments, at most REPO_MAX characters). */
export const isRepo = (repo: string) => repo.length <= REPO_MAX && REPO.test(repo) && noDotSegments(repo);
/** Whether a string is a GitHub `owner/name`. */
export const isGithubRepo = (repo: string) => repo.length <= REPO_MAX && GITHUB_REPO.test(repo) && noDotSegments(repo);
/** A repository of either forge. */
export const repoSchema = lazySchema(() => z.string().max(REPO_MAX).regex(REPO, "Use owner/repo, or host/group/project for GitLab.").refine(noDotSegments, "Use owner/repo, or host/group/project for GitLab."));
/** A GitHub repository, for the features only GitHub has. */
export const githubRepoSchema = (message = "Use owner/repo.") => z.string().max(REPO_MAX).regex(GITHUB_REPO, message).refine(noDotSegments, message);
/** A PR key of either forge. */
export const prKeySchema = (message = "Use owner/repo#number keys from list_prs.") => z.string().trim().regex(PR_KEY, message);

/** Which forge a repository is on: GitLab's carry their host as the first segment, GitHub's never do. */
export function forgeOf(repo: string): Forge {
  return repo.split("/").length > 2 && GITLAB_REPO.test(repo) ? "gitlab" : "github";
}

/** The key of PR `number` in `repo`. */
export const prKeyOf = (repo: string, number: number | string) => `${repo}#${number}`;
/** Whether two PR keys name the same PR. Owner and repo names are case-insensitive on both forges, and Paseo reports a
 * project's repository in lower case while links keep the real case, so keys are compared without case (invariant 418). */
export const samePrKey = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
/** Whether two repository names are one repository: case-blind, as `samePrKey` (invariant 418). */
export const sameRepo = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
/** The PR in `prs` that `key` names, whatever the case it was written in. */
export const findPr = <T extends { key: string }>(prs: readonly T[], key: string): T | undefined => prs.find(p => p.key === key) ?? prs.find(p => samePrKey(p.key, key));
/** A key's repository and number, split at the last `#`; null for anything that isn't a key. */
export function parsePrKey(key: string): { repo: string; number: number } | null {
  const m = PR_KEY.exec(key.trim());
  return m ? { repo: m[1], number: Number(m[2]) } : null;
}
/** A key's repository: everything before its last `#` (the whole string when there is none). */
export function repoOfKey(key: string): string {
  const at = key.lastIndexOf("#");
  return at < 0 ? key : key.slice(0, at);
}
/** A key's number as written, after its last `#`; undefined when there is none. */
export function numberOfKey(key: string): string | undefined {
  const at = key.lastIndexOf("#");
  return at < 0 ? undefined : key.slice(at + 1);
}
/**
 * The sigil before a change's number where a person reads it (`forge-refs`, invariant 346): `!` for a GitLab merge
 * request (on GitLab `#49` is an issue), `#` for a GitHub pull request. Keys keep `#` (`prKeyOf`); only display changes.
 */
export const sigilOf = (repo: string) => isGitlabProper(repo) ? "!" : "#";
/** How a person reads a change: `!49` on GitLab, `#49` on GitHub. Every display reference is built here. */
export const refOf = (repo: string, number: number | string) => `${sigilOf(repo)}${number}`;
/** A number whose repository isn't known (Paseo's own PR field) or an issue (`#` on both forges): `#49`. */
export const bareRef = (number: number | string) => `#${number}`;
/** The same with its repository, for text that names changes across repositories: `group/app!49`, `owner/app#49`. */
export const fullRefOf = (repo: string, number: number | string) => `${repo}${sigilOf(repo)}${number}`;
/** A list of one repository's changes as people read them: `!48, !49`. */
export const refsOf = (repo: string, numbers: readonly (number | string)[], join = ", ") => numbers.map(n => refOf(repo, n)).join(join);
/** How text names a PR by key: `!123` (GitLab) or `#123` (GitHub), the text itself when it isn't one. */
export const prRef = (key: string) => {
  const p = parsePrKey(key);
  return p ? refOf(p.repo, p.number) : key.includes("#") ? `#${numberOfKey(key)}` : key;
};
/** Whether `text` names change `number` of `repo` by its reference (`#49` or, on GitLab, `!49`), not as part of a longer number or path. */
/**
 * A change's reference in text, "#143" or "!49" (forge-refs, invariant 346): the one reader of refs out of text, so
 * every reader takes a GitLab MR's "!N" as it takes "#N". A "#" may follow a key's repo ("acme/app#4"), never an
 * entity's "&" ("&#38;"); a "!" never follows a word or path character ("done!2"). `REF_SOURCE` composes into a
 * reader's own pattern (no capture groups); `refsIn` lists the refs, `leadingRef` reads one at the start.
 */
export const REF_SOURCE = "(?:(?<![&#!])#|(?<![&#!\\w./-])!)\\d+(?!\\d)";
export const refsIn = (text: string | null | undefined): { ref: string; number: string }[] =>
  [...(text ?? "").matchAll(new RegExp(REF_SOURCE, "g"))].map(m => ({ ref: m[0], number: m[0].slice(1) }));
export const leadingRef = (text: string | null | undefined): { ref: string; number: string } | null => {
  const m = new RegExp(`^${REF_SOURCE}`).exec(text ?? "");
  return m ? { ref: m[0], number: m[0].slice(1) } : null;
};
/** Whether `text` names `ref` ("#12", "!12") as a ref, not as part of a longer number. */
export const hasRef = (text: string, ref: string) => refsIn(text).some(r => r.ref === ref);
/** Whether `text` names this change: "#N", or "!N" too on GitLab (where "#N" can also be an issue). */
export const refIn = (text: string, repo: string, number: number | string) => refsIn(text).some(r => r.number === String(number) && (r.ref[0] === "#" || forgeOf(repo) === "gitlab"));
/** A key-shaped ref's repo dropped: "acme/app#4" or "gitlab.acme.dev/g/app!49" reads "#4" / "!49" (one-repo workspaces). */
export const dropRepoFromRefs = (text: string, repo: string) => text.replace(new RegExp(`${repo.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([#!])(?=\\d)`, "g"), "$1");
/**
 * The GitHub issues and pull requests some texts name, as lower-case keys: a github.com issue or PR link, an
 * `owner/repo#N`, or a bare `#N` (kept as `#N`; any repository). The Assistant's start gate reads them (invariant 417).
 */
export function githubRefsIn(texts: readonly (string | null | undefined)[]): string[] {
  const out: string[] = [];
  const named = /https?:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/(?:issues|pull)\/(\d+)|(?<![\w/.:-])([\w.-]+)\/([\w.-]+)#(\d+)\b/gi;
  for (const text of texts) {
    const rest = (text ?? "").replace(named, (_, o1, n1, d1, o2, n2, d2) => { out.push(prKeyOf(`${o1 ?? o2}/${n1 ?? n2}`, d1 ?? d2).toLowerCase()); return " "; });
    for (const r of refsIn(rest)) if (r.ref[0] === "#") out.push(r.ref);
  }
  return [...new Set(out)];
}
/** A PR key's "repo#N" at the start of a dedupe key ("owner/repo#7:<head>:checks"): keys keep "#" (prKeyOf). */
export const KEY_PREFIX_SOURCE = "[^:\\s]+#\\d+";

/** A GitLab repository's host and project path (`group/sub/app`). */
export function gitlabParts(repo: string): { host: string; path: string } {
  const at = repo.indexOf("/");
  return { host: repo.slice(0, at), path: repo.slice(at + 1) };
}
/** GitLab's API id for a project: its path, URL-encoded once (`group%2Fsub%2Fapp`). Every GitLab call builds it here. */
export const gitlabProjectId = (repo: string) => encodeURIComponent(gitlabParts(repo).path);
/** A GitLab REST path under a project, for `glab api` (`projects/<id>` then `rest`, e.g. `/approvals`). */
export const gitlabProjectApi = (repo: string, rest = "") => `projects/${gitlabProjectId(repo)}${rest}`;
/** A merge request's GitLab REST path, for `glab api` (`projects/<id>/merge_requests/<iid>` then `rest`). */
export const gitlabMrApi = (repo: string, iid: number, rest = "") => gitlabProjectApi(repo, `/merge_requests/${iid}${rest}`);

/**
 * A file uploaded to a GitLab project (a description's image), as the description writes it: `/uploads/<secret>/<name>`
 * relative to the project, or absolute (`https://<host>/<project>/uploads/…`, `https://<host>/-/project/<id>/uploads/…`).
 * `api`: the REST path that reads its bytes (`projects/<id>/uploads/<secret>/<name>`, GitLab's "download an uploaded file
 * by secret and filename"); `url`: the web address the pane hands follow.pr-image (invariant 411). Null: not an upload of
 * this project's host.
 */
export function gitlabUpload(repo: string, src: string): { api: string; url: string } | null {
  const { host, path } = gitlabParts(repo);
  const tail = /^\/uploads\/([0-9a-f]{32})\/([^/?#\s]+)$/i;
  const m = tail.exec(src);
  if (m) return { api: gitlabProjectApi(repo, `/uploads/${m[1]}/${m[2]}`), url: `https://${host}/${path}/uploads/${m[1]}/${m[2]}` };
  return gitlabUploadOfUrl(src, h => h.toLowerCase() === host.toLowerCase());
}
/** An absolute GitLab upload link read back (the pane's image read): its host, the REST path and the link itself. */
export function gitlabUploadOfUrl(url: string, knownHost: (host: string) => boolean): { api: string; url: string; host: string } | null {
  let u: URL; try { u = new URL(url); } catch { return null; }
  if (u.protocol !== "https:" || u.search || u.hash || !knownHost(u.host)) return null;
  const byId = /^\/-\/project\/(\d+)\/uploads\/([0-9a-f]{32})\/([^/]+)$/i.exec(u.pathname);
  if (byId) return { api: `projects/${byId[1]}/uploads/${byId[2]}/${byId[3]}`, url: u.toString(), host: u.host };
  const byPath = /^\/(.+?)\/(?:-\/)?uploads\/([0-9a-f]{32})\/([^/]+)$/i.exec(u.pathname);
  if (!byPath || !GITLAB_REPO.test(`${u.host}/${byPath[1]}`)) return null;
  return { api: `projects/${encodeURIComponent(byPath[1]!)}/uploads/${byPath[2]}/${byPath[3]}`, url: u.toString(), host: u.host };
}

/** A repository's web page. */
export function repoUrl(repo: string): string {
  if (forgeOf(repo) === "gitlab") { const { host, path } = gitlabParts(repo); return `https://${host}/${path}`; }
  return `https://github.com/${repo}`;
}
/** A PR's web page: GitHub's `/pull/N`, GitLab's `/-/merge_requests/N`. */
/** Hosts that are Gitea (FOLLOW_UP_GITEA_HOSTS, comma separated): their PRs ride the GitLab path through scripts/glab-gitea, but live at `/pulls/N`. */
export const isGiteaHost = (host: string) => giteaHosts().includes(host.toLowerCase());
let told: string[] = [];
/** The Gitea hosts: the daemon reads `FOLLOW_UP_GITEA_HOSTS`; a client, which has no environment, is told (`follow.forge-hosts`). */
export const giteaHosts = (): string[] => [...told, ...(typeof process !== "undefined" ? process.env.FOLLOW_UP_GITEA_HOSTS ?? "" : "").toLowerCase().split(",").map(h => h.trim()).filter(Boolean)];
export const setGiteaHosts = (hosts: readonly string[]) => { told = hosts.map(h => h.toLowerCase()); };
/** A repository on a Gitea: keyed and followed as GitLab's are (`host/owner/name`), but read and worded as its own. */
export const isGiteaRepo = (repo: string) => forgeOf(repo) === "gitlab" && isGiteaHost(repo.slice(0, repo.indexOf("/")));
const isGitlabProper = (repo: string) => forgeOf(repo) === "gitlab" && !isGiteaRepo(repo);
export const prUrl = (repo: string, number: number | string) => forgeOf(repo) === "gitlab" ? `${repoUrl(repo)}/${isGiteaHost(gitlabParts(repo).host) ? "pulls" : "-/merge_requests"}/${number}` : `${repoUrl(repo)}/pull/${number}`;
/** A key's web page, or null when it isn't a key. */
export function prKeyUrl(key: string): string | null {
  const k = parsePrKey(key);
  return k ? prUrl(k.repo, k.number) : null;
}
/** A GitHub issue's web page. */
export const githubIssueUrl = (repo: string, number: number | string) => `https://github.com/${repo}/issues/${number}`;
/** A PR's page on Graphite (GitHub only). */
export const graphiteUrl = (repo: string, number: number | string) => `https://app.graphite.com/github/pr/${repo}/${number}`;

/** A PR named by a URL: GitHub's and Graphite's PR pages, and GitLab's merge request pages on any host (with or without `/-/`). */
export function prOfUrl(url: string): { repo: string; number: number; forge: Forge } | null {
  let u: URL;
  try { u = new URL(url.trim()); } catch { return null; }
  if (!/^https?:$/.test(u.protocol)) return null;
  const host = u.hostname.toLowerCase();
  const gh = host === "github.com" ? new RegExp(`^/(${SEG})/(${SEG})/pull/(\\d+)`).exec(u.pathname)
    : /^app\.graphite\.(com|dev)$/.test(host) ? new RegExp(`^/github/pr/(${SEG})/(${SEG})/(\\d+)`).exec(u.pathname) : null;
  if (gh) return { repo: `${gh[1]}/${gh[2]}`, number: Number(gh[3]), forge: "github" };
  // GitLab's `/-/merge_requests/N`, or the legacy `/merge_requests/N` glab prints on some self-managed GitLab: one key.
  const gl = new RegExp(`^/((?:${SEG}/){1,20}${SEG})/-/merge_requests/(\\d+)`).exec(u.pathname)
    ?? new RegExp(`^/((?:${SEG}/){1,20}${SEG})/merge_requests/(\\d+)`).exec(u.pathname)
    ?? (isGiteaHost(u.host) ? new RegExp(`^/(${SEG}/${SEG})/pulls/(\\d+)`).exec(u.pathname) : null);
  if (gl && gl[1].split("/").at(-1) === "-") return null;
  const repo = gl ? `${u.host.toLowerCase()}/${gl[1]}` : null;
  if (gl && repo && isRepo(repo) && forgeOf(repo) === "gitlab") return { repo, number: Number(gl[2]), forge: "gitlab" };
  return null;
}
/** A GitHub issue named by a URL. */
export function githubIssueOfUrl(url: URL): { repo: string; number: number } | null {
  const m = url.hostname.toLowerCase() === "github.com" ? new RegExp(`^/(${SEG})/(${SEG})/issues/(\\d+)`).exec(url.pathname) : null;
  return m ? { repo: `${m[1]}/${m[2]}`, number: Number(m[3]) } : null;
}
/**
 * A PR reference an agent typed: a PR or merge request URL (any forge; an unknown forge's URL keeps its last two path
 * segments and says `other`), a key, or a bare number (`#12`, `12`) in the agent's own workspace.
 */
export function parsePrRef(ref: string): { repo: string | null; number: number; forge: Forge | "other" } | null {
  const text = ref.trim();
  const known = /^https?:\/\//i.test(text) ? prOfUrl(text) : null;
  if (known) return known;
  const url = new RegExp(`^https?://([^/]+)/(?:.*/)?(${SEG})/(${SEG})/(?:pull|pulls|merge_requests|-/merge_requests)/(\\d+)`, "i").exec(text);
  if (url) return { repo: `${url[2]}/${url[3]}`, number: Number(url[4]), forge: /(^|\.)github\.com$/i.test(url[1]) ? "github" : "other" };
  const key = parsePrKey(text);
  if (key) return { ...key, forge: forgeOf(key.repo) };
  const bare = /^#?(\d+)$/.exec(text);
  return bare ? { repo: null, number: Number(bare[1]), forge: "github" } : null;
}

/** GitHub paths under github.com that aren't a repository. */
const NOT_A_REPO = new Set(["orgs", "settings", "notifications", "pulls", "issues", "marketplace", "explore", "topics", "search", "sponsors", "login", "new", "users", "apps", "features", "enterprise"]);
/**
 * The GitHub repository (lower-case owner/name) a URL or a git remote names: `https://github.com/acme/web/…`,
 * `git@github.com:acme/web.git`, `ssh://git@github.com/acme/web.git`. Null for anything else.
 */
export function githubRepoOf(url: string): string | null {
  const m = new RegExp(`^(?:(?:https?|ssh|git)://(?:[^@/]+@)?(?:www\\.)?github\\.com(?::\\d+)?/|[^@/\\s]+@github\\.com:)(${SEG})/(${SEG}?)(?:\\.git)?(?:[/?#].*)?$`, "i").exec(url.trim());
  if (!m || NOT_A_REPO.has(m[1].toLowerCase())) return null;
  return `${m[1]}/${m[2]}`.toLowerCase();
}
/**
 * The host and project path a git remote names (`https://host/group/app.git`, `git@host:group/app.git`,
 * `ssh://git@host:2222/group/app.git`, Paseo's `remote:host/group/app` project key), lower-case; null for a local path
 * or a remote with a single path segment. GitLab's projects are named by their web host, so an http(s) remote (and
 * Paseo's key) keeps its port, as the merge request's URL does (`https://host:8443/…` is `host:8443`; a scheme's own
 * port, 443 or 80, is no port). An ssh remote's port is ssh's, not the web host's, so it is dropped. `web`: an http(s)
 * remote, whose host and port are the web's as written.
 */
export function remoteOf(remote: string): { host: string; path: string; web: boolean } | null {
  const text = remote.trim();
  const m = /^(?:(remote:)|(https?|ssh|git):\/\/(?:[^@/]+@)?)([^/:@\s]+)(?::(\d+))?\/(.+?)(?:\.git)?\/?$/i.exec(text);
  const scp = m ? null : /^[^@/\s]+@([^/:\s]+):\/?(.+?)(?:\.git)?\/?$/.exec(text);
  if (!m && !scp) return null;
  const scheme = m ? (m[1] ? "remote" : m[2].toLowerCase()) : "ssh";
  const port = m?.[4] && /^(?:remote|https?)$/.test(scheme) && !(scheme === "https" && m[4] === "443") && !(scheme === "http" && m[4] === "80") ? `:${Number(m[4])}` : "";
  const host = (m ? m[3] : scp![1]).toLowerCase() + port, path = (m ? m[5] : scp![2]).toLowerCase();
  return new RegExp(`^${HOST}$`).test(host) && new RegExp(`^${SEG}(?:/${SEG}){1,20}$`).test(path) && noDotSegments(path) ? { host, path, web: /^https?$/.test(scheme) } : null;
}
/**
 * The repository a git remote names: GitHub's `owner/name`, or a GitLab project `host/path` when `isGitlab(host)` says
 * the host is a GitLab. `webHost` gives an ssh remote's host (or Paseo's `remote:` key, whose transport is unknown) its web
 * port, the `GITLAB_HOST` host:port's; an http(s) remote is the web's as written. So a merge request has one key whether it was met by its URL or its remote. Null otherwise. GitHub keeps its own reader (`githubRepoOf`), so a github.com remote reads as before.
 */
export function repoOfRemote(remote: string, isGitlab: (host: string) => boolean, webHost: (host: string) => string = h => h): string | null {
  const github = githubRepoOf(remote.replace(/^remote:/, "https://"));
  if (github) return github;
  const r = remoteOf(remote);
  if (!r || r.host === "github.com" || r.host === "www.github.com") return null;
  const host = r.web ? r.host : webHost(r.host);
  if (!isGitlab(host)) return null;
  const repo = `${host}/${r.path}`;
  return isRepo(repo) && forgeOf(repo) === "gitlab" ? repo : null;
}

/** `owner/name#123` inside text (a GitHub key a person typed): not inside a URL or a path, not followed by more word characters. */
export const GITHUB_KEY_IN_TEXT = /(?<![\w./#-])([A-Za-z0-9][\w.-]*)\/([\w.-]+)#(\d+)(?![\w#])/g;
const KEY_TEXT = `(?:${HOST}/)?${SEG}(?:/${SEG})+`;
/** A GitHub issue or PR key inside text, `owner/name#123`. */
export const GITHUB_REF_IN_TEXT = new RegExp(`${SEG}/${SEG}#\\d+`, "g");
/** The text with a trailing " on|for <key>" dropped and every other PR key shortened to `#N`. */
export const shortenKeys = (text: string) => text.replace(new RegExp(` (on|for) ${KEY_TEXT}[#!]\\d+`, "i"), "").replace(new RegExp(`${KEY_TEXT}([#!])(\\d+)`, "gi"), "$1$2");
/** "owner/repo" followed by optional words, as a tracker search reads it (GitHub only). */
export const githubRepoQuery = (q: string): { repo: string; rest: string | null } | null => {
  const m = new RegExp(`^(${SEG}/${SEG})(?:\\s+(.*))?$`).exec(q);
  return m ? { repo: m[1], rest: m[2] ?? null } : null;
};
/**
 * A PR link in a submit command's output (`gh pr create`, `gt submit`): GitHub's `(1 owner)(2 name)(3 number)` or
 * Graphite's `(4 owner)(5 name)(6 number)`. server/submissions.ts.
 */
export const SUBMITTED_PR_URL = /https:\/\/(?:github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)|app\.graphite\.(?:com|dev)\/github\/pr\/([\w.-]+)\/([\w.-]+)\/(\d+))(?=[/?#\s]|$)/;
/** Every GitHub or Graphite PR link in a chat's text, `(1 owner)(2 name)(3 number)`: discovery's PR candidates (server/discovery.ts). */
export const PR_URLS_IN_TEXT = /https:\/\/(?:github\.com|app\.graphite\.(?:com|dev)\/github\/pr)\/([\w.-]+)\/([\w.-]+)\/(?:pull\/)?(\d+)(?=[/?#\s)\]"'.,;:<>}]|$)/g;

/** What a change is called, in each form a sentence needs. */
export type ChangeNoun = { one: string; many: string; One: string; Many: string; short: string; shorts: string; site: string };
const GITHUB_NOUN: ChangeNoun = { one: "pull request", many: "pull requests", One: "Pull request", Many: "Pull requests", short: "PR", shorts: "PRs", site: "GitHub" };
const GITLAB_NOUN: ChangeNoun = { one: "merge request", many: "merge requests", One: "Merge request", Many: "Merge requests", short: "MR", shorts: "MRs", site: "GitLab" };
const GITEA_NOUN: ChangeNoun = { ...GITHUB_NOUN, site: "Gitea" };
/** "merge request" only when there are repositories and every one is on GitLab; "pull request" otherwise (none or mixed). */
export const changeNoun = (repos: readonly string[]): ChangeNoun => !repos.length ? GITHUB_NOUN : repos.every(isGitlabProper) ? GITLAB_NOUN : repos.every(isGiteaRepo) ? GITEA_NOUN : GITHUB_NOUN;
