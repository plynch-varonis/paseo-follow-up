// Re-shoots every README image from the current UI: `npm run shots` (through ~/paseo-harness/tools/harness-slot).
// Usage: node scripts/screenshots.mjs [--out <dir>] [--only home,panel,...] [--scheme dark|light] [--scale <n>]
//                                     [--whats-new-changelog <CHANGELOG.md>] [--whats-new-all] [--notes-review]
//                                     [--whats-new-review] [--keep]
//                                     [--as-version <X.Y.Z>] [--ui-size <px>]
// `--ui-size` sets Paseo's Settings > Appearance > Interface size (0.21+, `theme.fontSize`; invariant 479) before the
// app loads, so a shot shows Follow-up at a larger or smaller size. Without it Paseo draws its platform default.
// `--as-version` installs the packed plugin under that version, so Home and the panel read "vX.Y.Z" (stable notes
// and README images never show an rc). The notes shots set their own scale: notes-home 2x, notes-panel 3x.
//
// One isolated daemon (temp HOME and PASEO_HOME, the packed plugin, the fixture provider from
// scripts/fixture-provider.ts, the web UI, a fake `gh` and a fake `mcpproxy` for Linear on PATH), seeded through Follow-up's own RPCs and fixture agents
// with synthetic data only: example/app, made-up people (Dana, Ravi) and Linear-style keys (APP-142, WEB-17).
// Each shot is written as follow-up-<shot>.png.
//
// Deterministic: fixed seed data, and fixed clocks. The daemon and the plugin worker run with a Date preload that reads
// a shifted clock from a file, so everything is created at fixed times after BASE; the browser's clock is frozen with
// Playwright's page.clock. Ages and times don't drift between runs. Every wait is on a real UI state, not a sleep.
//
// Theme: dark for desktop product shots (Paseo's default), light for the phone shot. `--scheme` overrides both.
// Size (aim: under ~300 KB each): deviceScaleFactor 2, then pngquant (lossy palette) or oxipng when one is on PATH.
// Without either, desktop shots use deviceScaleFactor 1.25 instead (the phone shot stays at 2) and keep Playwright's
// own PNG. `--scale <n>` sets the desktop factor.
//
// Needs PLAYWRIGHT_CORE (a playwright-core directory) and CHROMIUM (a Chromium or headless-shell binary), and the
// Paseo CLI 0.15 or later on PATH (some groups need 0.16 or 0.17; harness-slot selects the CLI).
import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";
import { openSync, existsSync, readFileSync as readFileNow } from "node:fs";
import * as fs from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { assertNoRealNames } from "./real-names.mjs";
import { freePort } from "./free-port.mjs";
import { createRequire } from "node:module";
import { tsImport } from "tsx/esm/api";
import { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { createPaseoApi } from "@getpaseo/client";
import { harness, spawnDaemon } from "./harness.mjs";
import { fontWeightProblem } from "./font-weights.mjs";
import { PROVIDER_TOOLS, daemonCrashes, harnessEnv, harnessConfig } from "./harness-env.mjs";
import { fakeGithub } from "./fake-github.mjs";
// shared/onboarding.ts imports without extensions, which plain node can't load: read its step list as text.
const ONBOARDING_STEPS = JSON.parse((await fs.readFile(new URL("../shared/onboarding.ts", import.meta.url), "utf8")).match(/ONBOARDING_STEPS = (\[[^\]]*\])/)[1]);
import { cardNote, noteCard, openQuestion, questionRowName } from "./ui-question-card.mjs";
import { openHome as openHomeAt, homeRow, openHomeRow, homeUrl, openCatchUp } from "./ui-home.mjs";
import { seedOrder, seedClock } from "./seed-order.mjs";
import { launchBrowser } from "./harness-browser.mjs";
import { isNodesRead, isPageSearch, nodesReply, rememberSearch } from "./split-search-stub.mjs";
import { loadScenes, seedConflict, traitsFor } from "./shots/index.mjs";

import { linkRuntimeDeps } from "./plugin-deps.mjs";
const exec = promisify(execFile);
const argv = process.argv.slice(2);
const arg = (name, fallback) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : fallback; };
// What's new reinstalls the plugin as the CHANGELOG's newest stable, so it goes last: every other shot shows the version under test.
const SHOTS = ["setup", "home", "sidebar", "panel", "questions", "pill", "pr-sheet", "phone", "linked-items", "notes-home", "notes-panel", "tasks", "tasks-sheet", "tasks-phone", "whats-new"];
/** Opt-in review sets, never part of the README run: they seed extra workspaces of their own. */
// Every scene in scripts/shots/ adds itself (all of them are opt-in, whatever their review flag); this list is the ones still written here. Add new scenes as
// files, never to this list.
const SCENES = await loadScenes();
const REVIEW_SHOTS = ["badges", "spinner-phase", "own-sort", "sidebar-search", "sidebar-filter-key", "menu-bounds", "tasks-view", "not-needed", "local-titles", "search-focus", "needs-you-states", "done-brief", "pick-notes", "feeds", "layout-search", "older-briefs", "onboarding", "setup-popup", "setup-twice", "slash-commands", "agent-card", "notes-after-update", "task-ask", "send-setup", "sidebar-setup", "replied-open", "done-check", "phone-sidebar", "sidebar-overlap", "overseer-panel", "overseer-panel-rows", "important", "sidebar-rows", "sidebar-rows-empty", "show-wide", "pane-width", "dictation-boxes", ...SCENES.flatMap(s => s.names)];
// Traits a scene needs from the shared setup (fixture owners, the PR page's fake API, ...). Scene files list theirs; these
// are the scenes still written here.
const INLINE_TRAITS = {
  "needs-you-states": ["needs-you-states"],
  "not-needed": ["needs-you-states"],
  "overseer-panel": ["seed-audit-billing-email"],
  "overseer-panel-rows": ["seed-audit-billing-email"],
  "pane-width": ["seed-audit-billing-email"],
  "pick-notes": ["pick-notes-states"],
  "tasks-view": ["needs-you-states"],
};
const wants = trait => only.some(n => (INLINE_TRAITS[n] ?? traitsOfScene(n)).includes(trait));
const traitsOfScene = name => { const scene = SCENES.find(s => s.names.includes(name)); return scene ? traitsFor(scene, name) : []; };
/** Pasted images and their Add image button share one harness setup (an Overseer and the fixture provider taking images). */
const PASTE_LIKE = only => only.includes("paste-images") || only.includes("attach-images");
const only = arg("--only") ? arg("--only").split(",").map(s => s.trim()).filter(Boolean) : SHOTS;
for (const name of only) if (![...SHOTS, ...REVIEW_SHOTS].includes(name)) fail(`unknown shot "${name}" (known: ${[...SHOTS, ...REVIEW_SHOTS].join(", ")})`);
const scheme = arg("--scheme");
if (scheme && !["dark", "light"].includes(scheme)) fail("--scheme is dark or light");
const out = resolve(arg("--out", "docs/screenshots"));
const changelogArg = arg("--whats-new-changelog");
const keep = argv.includes("--keep");
const asVersion = arg("--as-version");
if (asVersion && !/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(asVersion)) fail("--as-version is a version like 2.0.0");
/** The wide copy being shot (makeShooter's `shoot`): its log lines say so, so a wide copy's FAIL never reads as the base shot's. */
let widePass = null;
const log = (...a) => console.log(widePass ? `[shots w${widePass}]` : "[shots]", ...a);
/**
 * The page scrolls sideways: wider than the window it is drawn in, read from the page itself. Never compare with a
 * size constant: the wide pass widens a shot's 1440 window, so a constant flags every wide copy (2026-12-07: ov-tab's
 * 2000 copy logged "FAIL scrolls sideways" with nothing past the edge).
 */
const scrollsSideways = page => page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
/**
 * `--only onboarding --variant <v>`: a stranger's first run, setup's every step from a packed tarball on a fresh
 * PASEO_HOME with no mcpproxy (no Linear, Slack or Compass sources). One variant per run, because what the host has
 * (gh, providers) is fixed when the daemon starts. `gh`: the fake signed-in gh, or none on PATH at all. `providers`:
 * which Paseo providers can run (`claude` and `codex` are stand-in binaries Paseo finds on PATH; `fixture` is the
 * plugin provider, standing in for any other provider such as an ACP one).
 */
const ONBOARDING_VARIANTS = {
  "no-gh": { gh: false, providers: ["claude"] },
  "claude": { gh: true, providers: ["claude"] },
  "codex": { gh: true, providers: ["codex"] },
  "other": { gh: true, providers: ["fixture"] },
  "none": { gh: false, providers: [] },
  // Codex as a new user has it: Follow-up's hooks in its hooks.json, not yet approved in /hooks (the "Codex hooks" row),
  // and the same host once they are. The stand-in answers hooks/list from that hooks.json, as Codex's app server does.
  "codex-hooks-off": { gh: true, providers: ["codex"], codexTrust: "untrusted" },
  "codex-hooks-on": { gh: true, providers: ["codex"], codexTrust: "trusted" },
};
/** `--onboarding-steps checks,...`: shoot only these steps (the rest still count for the step numbers). */
const onboardingSteps = arg("--onboarding-steps")?.split(",").map(s => s.trim()).filter(Boolean) ?? null;
const variantName = arg("--variant", "no-gh");
const variant = only.includes("onboarding") ? ONBOARDING_VARIANTS[variantName] ?? fail(`unknown --variant "${variantName}" (known: ${Object.keys(ONBOARDING_VARIANTS).join(", ")})`) : null;
/**
 * A Codex stand-in whose app server answers `hooks/list` (server/codex-hooks.ts) from $CODEX_HOME/hooks.json, every
 * hook with `trust` as its status, and every other request (Paseo's provider probe) with an empty result. No model.
 */
function codexHooksStandIn(trust) {
  return `#!${process.execPath}
const { readFileSync } = require("node:fs"); const { join } = require("node:path");
const arg = process.argv[2];
if (arg === "--version" || arg === "-v") { console.log("codex-cli 1.0.0 (stand-in)"); process.exit(0); }
if (arg !== "app-server") { process.stdin.resume(); process.stdin.on("end", () => process.exit(0)); return; }
const file = join(process.env.CODEX_HOME || join(process.env.HOME, ".codex"), "hooks.json");
const list = () => { let groups = {}; try { groups = JSON.parse(readFileSync(file, "utf8")).hooks || {}; } catch {}
  return Object.entries(groups).flatMap(([event, gs]) => (gs || []).flatMap((g, gi) => (g.hooks || []).map((h, hi) => ({ key: file + ":" + event + ":" + gi + ":" + hi, eventName: event[0].toLowerCase() + event.slice(1), command: h.command, enabled: true, trustStatus: ${JSON.stringify(trust)} })))); };
let buf = ""; process.stdin.setEncoding("utf8");
process.stdin.on("data", c => { buf += c; let i; while ((i = buf.indexOf("\\n")) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 1); let m; try { m = JSON.parse(line); } catch { continue; }
  if (m.id === undefined) continue;
  // hooks/list from the hooks.json; Paseo's own probes (initialize, model/list, config reads…) get an empty answer.
  const result = m.method === "hooks/list" ? { data: [{ hooks: list() }] } : /\\/list$/.test(m.method || "") ? { data: [] } : {};
  process.stdout.write(JSON.stringify({ id: m.id, result }) + "\\n"); } });
process.stdin.on("end", () => process.exit(0));
`;
}
function fail(message) { console.error(`screenshots: ${message}`); process.exit(1); }

// ---------- preflight ----------
if (!process.env.PLAYWRIGHT_CORE || !existsSync(join(process.env.PLAYWRIGHT_CORE, "package.json"))) fail("set PLAYWRIGHT_CORE to a playwright-core directory (e.g. ~/paseo-switcher/node_modules/playwright-core)");
if (!process.env.CHROMIUM || !existsSync(process.env.CHROMIUM)) fail("set CHROMIUM to a Chromium or chrome-headless-shell binary");
const paseoVersion = await exec("paseo", ["--version"], { timeout: 30000 }).then(r => r.stdout.trim(), () => null);
/** Compare a CLI version with one lower bound, including future minors and majors. */
function paseoAtLeast(version, major, minor, patch = 0) {
  const match = /(?:^|\D)(\d+)\.(\d+)\.(\d+)/.exec(version ?? "");
  if (!match) return false;
  const [a, b, c] = match.slice(1).map(Number);
  return a > major || (a === major && (b > minor || (b === minor && c >= patch)));
}
const paseo016 = paseoAtLeast(paseoVersion, 0, 16);
/** Paseo 0.20+ registers Search and New from anywhere as Paseo actions (client/anywhere-actions.ts): Paseo draws their keys. */
const PASEO_ACTIONS = paseoAtLeast(paseoVersion, 0, 20);
/**
 * Another agent's note to a fixture agent, delivered the way the host delivers one (`fixtures-never-hand-write-a-paseo-envelope`).
 * Paseo 0.18.1+ marks the body itself from `sourceAgentId` (a trailing `<paseo-message kind="agent-message" …/>`) and
 * draws it as that agent's message; a hand-written `<paseo-system>` envelope sent there is the person's own text, so
 * 2026-12-05's renders showed it as a user bubble with the envelope in it. Earlier hosts take no source, so there the
 * text envelope stands in for theirs. tests/harness-agents.test.ts fails on an envelope written outside this.
 */
const PASEO_MARKS = paseoAtLeast(paseoVersion, 0, 18, 1);
const sendAgentNote = (client, agentId, helper, body, messageId) => PASEO_MARKS
  ? client.sendMessage(agentId, body, { messageId, sourceAgentId: helper.agentId })
  : client.sendMessage(agentId, `<paseo-system kind="agent-message" source-agent-id="${helper.agentId}" source-agent-title="${helper.title}">\n${body}\n</paseo-system>`, { messageId });
if (only.includes("sidebar") && only.some(n => n !== "sidebar")) fail("shoot --only sidebar on its own, with HARNESS_PASEO=0.16");
if (only.includes("feeds") && only.length > 1) fail("run --only feeds on its own (npm run test:feeds)");
// Every selection keeps its strongest lower bound; a new Paseo minor must not fail by its number alone.
const needs016 = [
  "sidebar", "own-sort", "sidebar-setup", "restart", "notes-after-update", "cards", "instant-remove",
  "feature-switches", "switches", "side-panel", "header-button", "agent-card", "view-r", "question-answers", "view-r-panel", "view-r-resources", "copy-workspace", "running-needs",
  "working-filter", "phone-sidebar", "sidebar-overlap", "subagents-idle", "agent-tree", "config-options", "tool-policy", "needs-you-rows", "updates", "tasks-waiting", "question-number", "question-layout", "phone-answer",
  "sidebar-search", "sidebar-filter-key", "question-hover", "attention", "approvals", "done-check", "stale-rows", "activity-filter", "sidebar-locate", "sidebar-rows", "sidebar-rows-empty", "sidebar-mark", "coordination-load", "note-turns"
];
const needs017 = ["badges", "spinner-phase", "one-row", "read-pill", "restack-waiting"];
// A scene file declares its own lower bound (`paseo: 16` in its export): e.g. a scene that opens Paseo's sidebar view
// (Settings > Sidebar > Default view), which 0.15 doesn't have. Without it, harness-slot's default 0.15.4 runs the scene
// and its shots time out on a click (2026-12-16: overseer-setup's invite-sidebar and settings-phone shots).
const sceneMinor = Math.max(15, ...SCENES.filter(s => s.names.some(n => only.includes(n))).map(s => s.paseo ?? 15));
const minimumMinor = Math.max(sceneMinor, only.some(n => needs017.includes(n)) ? 17
  : only.some(n => needs016.includes(n)) || argv.includes("--sidebar-review") ? 16 : 15);
if (!paseoAtLeast(paseoVersion, 0, minimumMinor)) fail(`${only.join(", ")} needs the Paseo CLI 0.${minimumMinor}.0 or later on PATH (found ${paseoVersion ?? "none"}); run through harness-slot with a compatible HARNESS_PASEO`);
if (changelogArg && !existsSync(changelogArg)) fail(`--whats-new-changelog: no file at ${changelogArg}`);
{ const conflict = seedConflict(only, n => INLINE_TRAITS[n] ?? traitsOfScene(n)); if (conflict) fail(conflict); }
const optimiser = await findOptimiser();
await harness();
const desktopScale = Number(arg("--scale", optimiser ? 2 : 1.25));
if (!(desktopScale >= 1 && desktopScale <= 3)) fail("--scale is between 1 and 3");

// ---------- fixed clock ----------
/** Every seeded record is created at a fixed offset after BASE (fake time), and the browser shows BASE + VIEW. */
const BASE = Date.parse("2026-03-04T09:00:00.000Z");
const VIEW = 3 * 3600_000;
const at = minutes => BASE + minutes * 60_000;
const CLOCK_PRELOAD = `
const fs = require("node:fs"); const file = process.env.FOLLOW_SHOTS_CLOCK; const RealDate = Date; const realNow = RealDate.now.bind(RealDate);
// The clock file is {fake, real, rate}: "now" is fake + (real time since real) * rate.
let clock = { fake: realNow(), real: realNow(), rate: 1 };
const read = () => { try { clock = JSON.parse(fs.readFileSync(file, "utf8")); } catch {} }; read();
setInterval(read, 100).unref();
const now = () => Math.round(clock.fake + (realNow() - clock.real) * clock.rate);
class ShiftedDate extends RealDate { constructor(...a) { if (a.length) super(...a); else super(now()); } static now() { return now(); } }
globalThis.Date = ShiftedDate;
// prs-markdown: the worker fetches a description's signed images from GitHub (server/pr-inbox.ts image); here the
// signed host answers from FOLLOW_SHOTS_IMAGES (an invented chart, writePrImages), and a file it lacks goes on to fetch.
const imageDir = process.env.FOLLOW_SHOTS_IMAGES;
if (imageDir) { const realFetch = globalThis.fetch; globalThis.fetch = async (input, init) => {
  try { const u = new URL(String(input && input.url || input)); if (u.hostname === "private-user-images.githubusercontent.com" || u.hostname === "camo.githubusercontent.com") {
    const bytes = fs.readFileSync(require("node:path").join(imageDir, u.pathname.split("/").pop()));
    return new Response(bytes, { status: 200, headers: { "content-type": "image/png" } }); } } catch {}
  return realFetch(input, init); }; }
// The resource governor reads host-wide pressure, CPU and Paseo's cgroup memory. On a shared VM those move at random:
// they pause polling and print a live "Paseo memory · CPU" meter on Home. This isolated daemon can't read them, which
// the governor treats as unknown (never "over budget") and Home shows no meter.
const fsp = require("node:fs/promises"); const readFile = fsp.readFile;
const hidden = path => { if (typeof path !== "string") return false; const leaf = path.split("/").pop(); return path.startsWith("/proc/pressure/") || path === "/proc/stat" || path.startsWith("/sys/fs/cgroup/") && (leaf.startsWith("memory.") || leaf.startsWith("cpu.")); };
// The sending review set alone gives the governor a fake cgroup (FOLLOW_SHOTS_CGROUP: {high, current}), so Home can
// show the auto-send hold on cue; every other shot keeps it unreadable.
const fakeCgroup = path => { const f = process.env.FOLLOW_SHOTS_CGROUP; if (!f || typeof path !== "string" || !path.startsWith("/sys/fs/cgroup/")) return null;
  let v; try { v = JSON.parse(fs.readFileSync(f, "utf8")); } catch { return null; }
  const leaf = path.split("/").pop(); if (leaf === "memory.high") return String(v.high); if (v.on === false) return null;
  return leaf === "memory.current" ? String(v.current) : leaf === "memory.stat" ? "" : null; };
// view-r's ov-held-* shots also fake the host's CPU (the same file's on, cpuPressure and cpuPct): sustained pressure
// ("some avg60") and a /proc/stat whose counters climb at cpuPct busy, so the governor holds auto-sends on CPU alone.
// "on": false keeps every reading but memory.high unreadable until the shots turn it on (the governor finds its cgroup
// once, at the first sample).
const fakeHost = path => { const f = process.env.FOLLOW_SHOTS_CGROUP; if (!f || (path !== "/proc/pressure/cpu" && path !== "/proc/stat")) return null;
  let v; try { v = JSON.parse(fs.readFileSync(f, "utf8")); } catch { return null; }
  if (v.on === false) return null;
  if (path === "/proc/pressure/cpu") return v.cpuPressure == null ? null : \`some avg10=\${v.cpuPressure.toFixed(2)} avg60=\${v.cpuPressure.toFixed(2)} avg300=\${v.cpuPressure.toFixed(2)} total=1\\nfull avg10=0.00 avg60=0.00 avg300=0.00 total=0\\n\`;
  if (v.cpuPct == null) return null; const t = Math.round(performance.now()); const busy = Math.round(t * v.cpuPct / 100);
  return \`cpu  \${busy} 0 0 \${t - busy} 0 0 0 0 0 0\\n\`; };
fsp.readFile = function (path, ...rest) { const fake = fakeCgroup(path) ?? fakeHost(path); if (fake !== null) return Promise.resolve(fake); return hidden(path) ? Promise.reject(Object.assign(new Error("ENOENT: hidden by scripts/screenshots.mjs"), { code: "ENOENT" })) : readFile.call(this, path, ...rest); };
// Paseo colours a project's avatar from a hash of its server id and project id. The server id is fixed through
// PASEO_SERVER_ID; project and workspace ids come from a counter here, so the avatar is the same colour every run.
const crypto = require("node:crypto"); const randomBytes = crypto.randomBytes; let idCount = 0;
crypto.randomBytes = function (size, ...rest) {
  if (rest.length || !String(new Error().stack).includes("workspace-registry-model")) return randomBytes.call(this, size, ...rest);
  const bytes = Buffer.alloc(size); crypto.createHash("sha256").update("follow-up-shots:" + idCount++).digest().copy(bytes); return bytes;
};
require("node:module").syncBuiltinESMExports();
`;

// ---------- fixture data (synthetic only: this is a public repo) ----------
const ok = name => ({ name, status: "COMPLETED", conclusion: "SUCCESS" });
const failed = name => ({ name, status: "COMPLETED", conclusion: "FAILURE" });
const running = name => ({ name, status: "IN_PROGRESS", conclusion: null });
/** What the fake `gh` answers, by PR number (numbers are unique across example/app and example/web). */
function pulls() {
  return {
    141: { title: "Add the retry schedule table", state: "MERGED", author: "dana", checks: [ok("test"), ok("lint")] },
    142: { title: "Retry failed charges with exponential backoff", state: "OPEN", author: "dana", reviewers: ["ravi"], checks: [failed("test"), ok("lint"), ok("typecheck")] },
    143: { title: "Send the dunning email after the last retry", state: "OPEN", author: "dana", base: "branch-142", approved: true, reviewed: ["ravi"], checks: [ok("test"), ok("lint"), ok("typecheck")] },
    // merge-click only: a three-PR stack, every PR approved and green, so one click merges all three.
    250: { title: "Add the export filter model", state: "OPEN", author: "dana", approved: true, reviewed: ["ravi"], checks: [ok("test"), ok("lint")] },
    251: { title: "Filter exports by date range", state: "OPEN", author: "dana", base: "branch-250", approved: true, reviewed: ["ravi"], checks: [ok("test"), ok("lint")] },
    252: { title: "Show export filters in the admin page", state: "OPEN", author: "dana", base: "branch-251", approved: true, reviewed: ["ravi"], checks: [ok("test"), ok("lint")] },
    // group-alike only: seven and four open PRs without reviewers; #4306 conflicts.
    ...GROUP_ALIKE_PRS,
    // reviewers-click only: five open PRs per workspace, none with reviewers yet.
    ...Object.fromEntries(REVIEWERS_CLICK_STATES.flatMap(w => w.prs.map(([n, title]) => [n, { title, state: "OPEN", author: "dana", checks: [ok("test"), ok("lint")] }]))),
    // who-merges: an approved PR in a registry repository the developer can only read (its maintainers merge), and one in example/app.
    290: { repo: "acme/plugin-registry", title: "List the acme-exports plugin", state: "OPEN", author: "dana", approved: true, reviewed: ["registry-bot"], checks: [ok("test"), ok("lint")] },
    291: { title: "Export invoices as CSV", state: "OPEN", author: "dana", approved: true, reviewed: ["ravi"], checks: [ok("test"), ok("lint")] },
    _readOnly: ["acme/plugin-registry"],
    // own-repos: a PR in a repository under the developer's own GitHub login.
    731: { repo: "dana-dev/notes", title: "Full-text search in notes", state: "OPEN", author: "dana-dev", checks: [ok("test"), ok("lint")] },
    255: { title: "Attach PDF receipts to invoice emails", state: "OPEN", author: "dana", approved: true, reviewed: ["ravi"], checks: [ok("test"), ok("lint")] },
    256: { title: "Send a weekly invoice digest", state: "OPEN", author: "dana", approved: true, reviewed: ["ravi"], checks: [ok("test"), ok("lint")] },
    151: { repo: "example/web", title: "Saved search filters", state: "OPEN", author: "dana", approved: true, reviewed: ["ravi"], checks: [ok("test"), ok("lint")] },
    247: { title: "Checkout button copy", state: "OPEN", author: "dana", conflict: true, threads: 1, reviewers: ["ravi"], checks: [ok("test"), ok("lint")] },
    248: { title: "Refund reason codes", state: "OPEN", author: "dana", conflict: true, reviewers: ["ravi"], checks: [ok("test"), ok("lint")] },
    // sending only (invariant 133): Tax rates' repair runs on its own while Coupon codes' waits for a free turn.
    244: { title: "Read tax rates from the rates table", state: "OPEN", author: "dana", conflict: true, reviewers: ["ravi"], checks: [ok("test"), ok("lint")] },
    245: { title: "One coupon code per checkout", state: "OPEN", author: "dana", conflict: true, reviewers: ["ravi"], checks: [ok("test"), ok("lint")] },
    160: { title: "Welcome email template", state: "OPEN", author: "dana", conflict: true, threads: 2, reviewers: ["ravi"], checks: [ok("test"), ok("lint")] },
    // progress only: Acme checkout coupons' PR, approved and green, so Follow-up's pill has its own item (Merge #260).
    260: { title: "Show coupon errors at checkout", state: "OPEN", author: "alice", approved: true, reviewed: ["ravi"], checks: [ok("test"), ok("lint")] },
    // phone-answer only: the ledger export PR its question links.
    731: { title: "Ledger export: write a cursor", state: "OPEN", author: "dana", reviewers: ["ravi"], checks: [ok("test"), ok("lint")] },
    170: { title: "APP-160: Sign webhook payloads", state: "OPEN", author: "dana", reviewers: ["ravi"], checks: [ok("test"), ok("lint")] },
    181: { repo: "example/web", title: "Dark mode color tokens", state: "MERGED", author: "dana", checks: [ok("test"), ok("lint")] },
    // The README lead shot's other groups (2.0.x): Waiting, Fixing, Later.
    188: { title: "Render invoices as PDF", state: "OPEN", author: "dana", reviewers: ["ravi"], checks: [failed("test"), ok("lint"), ok("e2e")] },
    191: { title: "Team invite links", state: "OPEN", author: "dana", reviewers: ["ravi"], checks: [running("test"), ok("lint")] },
    195: { title: "Add the SAML provider", state: "OPEN", author: "dana", reviewers: ["ravi"], checks: [ok("test"), ok("lint")] },
    196: { title: "SSO login button", state: "OPEN", author: "dana", base: "branch-195", checks: [ok("test"), ok("lint")] },
    205: { repo: "example/web", title: "Saved dashboard views", state: "OPEN", author: "dana", conflict: true, changes: ["ravi"], threads: 1, checks: [ok("test"), ok("lint")] },
    212: { repo: "example/web", title: "Usage dashboard charts", state: "OPEN", author: "dana", draft: true, checks: [ok("test"), ok("lint")] },
    218: { repo: "example/web", title: "Push notification settings", state: "OPEN", author: "dana", reviewers: ["ravi"], checks: [ok("test"), ok("lint")] },
    224: { repo: "example/web", title: "Import contacts from CSV", state: "OPEN", author: "dana", reviewers: ["ravi"], checks: [ok("test"), ok("lint")] },
    246: { title: "Export the audit log as CSV", state: "OPEN", author: "dana", checks: [running("test"), ok("lint")] },
    240: { title: "Stream large invoice exports", state: "MERGED", author: "dana", checks: [ok("test"), ok("lint")] },
    232: { title: "Usage alert thresholds", state: "OPEN", author: "dana", reviewers: ["ravi"], checks: [ok("test"), ok("lint")] },
    // needs-you-states' person item: a stale CHANGES_REQUESTED, no open threads, nothing left in the code.
    262: { title: "Retry failed invoice webhooks", state: "OPEN", author: "dana", changes: ["ravi"], checks: [ok("test"), ok("lint")] },
    // batch-churn only: a review that keeps moving (#270; batchChurnShots adds threads and replies) and a PR that later
    // gets a conflict (#271). `replies`: a thread's last comment time, by index (default 08:30).
    270: { title: "Sign outgoing webhook payloads", state: "OPEN", author: "dana", changes: ["sam"], threads: 2, checks: [ok("test"), ok("lint")] },
    271: { title: "Document webhook signature checks", state: "OPEN", author: "dana", reviewers: ["sam"], checks: [ok("test"), ok("lint")] },
    // person-part only (a-person-part-leaves-with-its-task): two conflicted PRs personPartShots resolves and conflicts again.
    ...(only.includes("person-part") ? {
      280: { title: "Add the ledger migration", state: "OPEN", author: "dana", conflict: true, checks: [ok("test"), ok("lint")] },
      281: { title: "Backfill ledger rows", state: "OPEN", author: "dana", conflict: true, checks: [ok("test"), ok("lint")] },
    } : {}),
    // closed-settled only (closed-prs-are-settled): an all-closed workspace and one with merged, closed and open PRs.
    ...(only.includes("closed-settled") ? {
      301: { title: "Parse the legacy CSV importer format", state: "CLOSED", author: "dana", checks: [ok("test"), ok("lint")] },
      302: { title: "Map legacy importer columns", state: "CLOSED", author: "dana", base: "branch-301", checks: [ok("test"), ok("lint")] },
      303: { title: "Import legacy files in the background", state: "CLOSED", author: "dana", base: "branch-302", checks: [ok("test"), ok("lint")] },
      304: { title: "Cache rate lookups in memory", state: "CLOSED", author: "dana", checks: [ok("test"), ok("lint")] },
      305: { title: "Expire cached rates hourly", state: "CLOSED", author: "dana", base: "branch-304", checks: [ok("test"), ok("lint")] },
      311: { title: "Add the ledger export schema", state: "MERGED", author: "dana", checks: [ok("test"), ok("lint")] },
      312: { title: "Write ledger rows to CSV", state: "MERGED", author: "dana", base: "branch-311", checks: [ok("test"), ok("lint")] },
      313: { title: "Zip large ledger exports", state: "CLOSED", author: "dana", base: "branch-312", checks: [ok("test"), ok("lint")] },
      314: { title: "Email the export link when ready", state: "OPEN", author: "dana", base: "branch-312", reviewers: ["ravi"], checks: [ok("test"), ok("lint")] },
      315: { title: "Try a streaming batch writer", state: "CLOSED", author: "dana", checks: [ok("test"), ok("lint")] },
      316: { title: "Benchmark the batch writer", state: "CLOSED", author: "dana", base: "branch-315", checks: [ok("test"), ok("lint")] },
    } : {}),
    // view-r only (the new workspace view, ported from proto/view-v3-r's view-v3 seed): two stacks. Checkout retries:
    // merged, approved (Merge waits), failing required check (the repair), draft. Guest receipts: in review, and a
    // conflict. And one PR outside a stack whose only failure is an optional check (e2e (visual)), for Add to repairs.
    ...(only.includes("view-r") || only.includes("view-r-resources") || only.includes("needs-you-rows") || only.includes("overview-v4") ? {
      2141: { repo: "acme/storefront", title: "Retry policy for declined card payments", state: "MERGED", author: "dana", checks: [ok("test"), ok("lint")] },
      2142: { repo: "acme/storefront", title: "Idempotency keys for payment retries", state: "OPEN", author: "dana", base: "branch-2141", approved: true, reviewed: ["ravi"], checks: [ok("test"), ok("lint")] },
      2143: { repo: "acme/storefront", title: "Show retry progress on the order page", state: "OPEN", author: "dana", base: "branch-2142", reviewers: ["ravi"], checks: [failed("unit (checkout)"), ok("lint")] },
      2144: { repo: "acme/storefront", title: "Retry scheduler and spike alerts", state: "OPEN", author: "dana", base: "branch-2143", draft: true, checks: [running("test"), ok("lint")] },
      2151: { repo: "acme/storefront", title: "Send the guest receipt after the retry settles", state: "OPEN", author: "dana", reviewers: ["kofi"], checks: [ok("test"), ok("lint")] },
      2152: { repo: "acme/storefront", title: "Retry line on the guest receipt", state: "OPEN", author: "dana", base: "branch-2151", conflict: true, reviewers: ["kofi"], checks: [ok("test"), ok("lint")] },
      2160: { repo: "acme/storefront", title: "Log decline codes at info level", state: "OPEN", author: "dana", reviewers: ["ravi"], checks: [ok("test"), ok("lint"), failed("e2e (visual)")] },
    } : {}),
    ...(only.includes("view-r-panel") ? rpPrs() : {}),
    // view-r's ov-* shots (invariant 295): OV_STATES' release workspace.
    ...(only.includes("view-r") ? ovPulls() : {}),
    // overview-v4 (invariant 320): one invented workspace per shape the live survey found.
    ...(only.includes("overview-v4") ? v4Pulls() : {}),
    // question-links only (checks-say-what-they-are-doing): an upstream fork PR whose required checks never start.
    // one-row only (one-row-per-workspace): a conflict whose repair Auto-send queues behind the main agent's turn.
    ...(only.includes("one-row") ? {
      612: { title: "ACME-602: Sample kite telemetry at the edge", state: "OPEN", author: "dana", conflict: true, reviewers: ["ravi"], checks: [ok("test"), ok("lint")] },
    } : {}),
    // restack-waiting only (invariant 463, a-held-send-says-since-when): acme/app's Search filters stack (#41 merges once
    // Auto-send's baseline has read it, so #42's restack is new) and two PRs that conflict once their baselines read them.
    ...(only.includes("restack-waiting") ? {
      41: { repo: "acme/app", title: "Search filters: index the filter fields", state: "OPEN", author: "dana", approved: true, reviewed: ["ravi"], checks: [ok("test"), ok("lint")] },
      42: { repo: "acme/app", title: "Search filters: filter API", base: "branch-41", state: "OPEN", author: "dana", reviewers: ["ravi"], checks: [ok("test"), ok("lint")] },
      43: { repo: "acme/app", title: "Search filters: filter chips in the results", base: "branch-42", state: "OPEN", author: "dana", reviewers: ["ravi"], checks: [ok("test"), ok("lint")] },
      44: { repo: "acme/app", title: "Invoice PDFs in the customer's language", state: "OPEN", author: "dana", reviewers: ["ravi"], checks: [ok("test"), ok("lint")] },
      45: { repo: "acme/app", title: "Gift cards at checkout", state: "OPEN", author: "dana", reviewers: ["ravi"], checks: [ok("test"), ok("lint")] },
    } : {}),
    // read-pill only (invariant 34): the pinned update's merged PR.
    ...(only.includes("read-pill") ? {
      761: { title: "ACME-688: Export the day's orders to every warehouse nightly", state: "MERGED", author: "dana", checks: [ok("test"), ok("lint")] },
    } : {}),
    // running-needs only (running-and-needs-you-are-separate): a PR ready to merge while its agent works, and one in review.
    ...((only.includes("running-needs") || only.includes("working-filter")) ? {
      377: { title: "ACME-418: Partial refunds on split invoices", state: "OPEN", author: "dana", approved: true, reviewed: ["ravi"], checks: [ok("test"), ok("lint")] },
      383: { title: "ACME-431: Retry webhook deliveries with jitter", state: "OPEN", author: "dana", reviewers: ["ravi"], checks: [ok("test"), ok("lint")] },
    } : {}),
    // needs-you-rows only (one-ask-reads-the-same-everywhere): a PR an ask names, a merged PR whose Done check is asked
    // again, six conflicts from before Auto-send was on, a conflict beside a review ask, an approved PR under a running agent.
    ...(only.includes("needs-you-rows") ? {
      461: { title: "ACME-510: Send payment reminders three days before the due date", state: "OPEN", author: "dana", reviewers: ["ravi"], checks: [ok("test"), ok("lint")] },
      462: { title: "ACME-514: Expire unused coupon codes after 90 days", state: "MERGED", author: "dana", checks: [ok("test"), ok("lint")] },
      ...Object.fromEntries([["Archive old carts nightly", 471], ["Rename the plan tiers", 472], ["Cache shipping quotes", 473], ["Gift card balance page", 474], ["Order notes in the admin", 475], ["Bulk price edits", 476]].map(([title, n]) => [n, { title, state: "OPEN", author: "dana", conflict: true, reviewers: ["ravi"], checks: [ok("test"), ok("lint")] }])),
      477: { title: "ACME-522: Render invoice PDFs with the new letterhead", state: "OPEN", author: "dana", conflict: true, reviewers: ["kofi"], checks: [ok("test"), ok("lint")] },
      478: { title: "ACME-526: Split shipments across warehouses", state: "OPEN", author: "dana", approved: true, reviewed: ["ravi"], checks: [ok("test"), ok("lint")] },
      341: { title: "Pause trials when a card is declined", state: "OPEN", author: "dana", approved: true, reviewed: ["ravi"], checks: [ok("test"), ok("lint")] },
      479: { title: "ACME-530: Reminder email schedule", state: "OPEN", author: "dana", reviewers: ["ravi"], checks: [ok("test"), ok("lint")] },
    } : {}),
    // updates only (the updates-vs-needs-you design): the FYI's registered PR, merged.
    ...(only.includes("updates") ? {
      641: { title: "ACME-612: Nightly order export to the warehouse", state: "MERGED", author: "dana", checks: [ok("test"), ok("lint")] },
      // The overview scenarios (UPDATES_SCENARIOS): busy's PRs in a repository only its maintainers merge (checks not
      // started), quiet's open PR and its history, finished's PR (open here; updatesShots merges it).
      _readOnly: ["acme/storefront-upstream"],
      ...Object.fromEntries(SC_BUSY_PRS.map(([n, title, extra]) => [n, { title, author: "dana", state: "OPEN", reviewers: ["ravi"], checks: [ok("test"), ok("lint")], ...extra }])),
      840: { title: "ACME-662: Gift wrap option at checkout", state: "OPEN", author: "dana", reviewers: ["ravi"], checks: [ok("test"), ok("lint")] },
      841: { title: "ACME-660: Gift wrap prices per country", state: "MERGED", mergedAt: "2026-03-03T11:00:00Z", author: "dana", checks: [ok("test"), ok("lint")] },
      842: { title: "ACME-661: Gift message field", state: "MERGED", mergedAt: "2026-03-03T16:30:00Z", author: "dana", checks: [ok("test"), ok("lint")] },
      850: { title: "ACME-670: Low-stock email to the warehouse", state: "OPEN", author: "dana", approved: true, reviewed: ["ravi"], checks: [ok("test"), ok("lint")] },
    } : {}),
    // done-check only (a-done-check-is-never-a-send): the finished workspace's one PR, merged.
    ...(only.includes("done-check") ? { 482: { title: "ACME-534: Loyalty points on gift card orders", state: "MERGED", author: "dana", checks: [ok("test"), ok("lint")] } } : {}),
    ...(only.includes("pointer-ask") ? { 8840: { title: "ACME-812: Billing export", state: "OPEN", author: "dana", reviewers: ["ravi"], checks: [ok("test"), ok("lint")] }, 8841: { title: "ACME-813: Invoice reminder emails", state: "OPEN", author: "dana", approved: true, reviewed: ["ravi"], checks: [ok("test"), ok("lint")] } } : {}),
    // assistant-cards only: the card's PRs, so a click's fresh read (PrActions.executeInbox) finds each one complete.
    ...(only.includes("assistant-cards") ? Object.fromEntries([[2241, "app"], [2243, "app"], [2246, "app"], [2248, "app"], [2250, "app"], [412, "web"], [415, "web"], [417, "web"], [2260, "app"], [2262, "app"], [2264, "app"], [430, "web"], [61, "docs"]]
      .map(([number, r]) => [number, { repo: `example/${r}`, title: `Change ${number}`, head: `7d1e${number}a`, state: "OPEN", author: "kai-dev", checks: [ok("test"), ok("lint"), ok("build")] }])) : {}),
    ...(only.includes("question-links") ? { 8811: { title: "Cap retries for forked builds", state: "OPEN", author: "dana", reviewers: ["ravi"], checks: [] } } : {}),
    ...(only.includes("pr-now") ? Object.fromEntries([8801, 8802, 8803, 8804].map(number => [number, { repo: number > 8802 ? "acme/widgets" : "example/app", title: number % 2 ? "Review the retry cap" : "Check the retry cap", state: "OPEN", author: "dana", reviewers: ["ravi"], checks: [number % 2 ? ok("test") : running("test"), ok("lint")] }])) : {}),
  };
}
/**
 * pr-scale only (pr-scale-lists-batch-not-throw): one 120-PR stack in example/app (#1001 at the bottom, #1120 on top),
 * twice the 50-item cap that failed on 2026-11-22, plus three short stacks in example/web. Made-up titles; a few PRs
 * carry failing checks, review threads or an approval so the rail isn't one colour.
 */
const PR_SCALE = { bottom: 1001, size: 120 };
const PR_SCALE_TOP = PR_SCALE.bottom + PR_SCALE.size - 1;
const PR_SCALE_WEB = [{ stack: "Settings redesign", numbers: [1201, 1202, 1203] }, { stack: "Search chips", numbers: [1211, 1212] }, { stack: "Footer links", numbers: [1221] }];
function prScalePulls() {
  const areas = ["ledger entries", "journal lines", "account balances", "currency rates", "posting rules", "period close", "audit trail", "reconciliation", "invoice links", "payout batches"];
  const verbs = ["Move", "Index", "Validate", "Backfill", "Split", "Rename", "Cache", "Test", "Document", "Stream"];
  const out = {};
  for (let i = 0; i < PR_SCALE.size; i++) {
    const n = PR_SCALE.bottom + i;
    out[n] = { title: `${verbs[i % verbs.length]} ${areas[Math.floor(i / verbs.length) % areas.length]} (step ${i + 1} of ${PR_SCALE.size})`, state: "OPEN", author: "dana",
      ...(i ? { base: `branch-${n - 1}` } : {}), ...(i < 3 ? { approved: true, reviewed: ["ravi"] } : { reviewers: ["ravi"] }),
      ...(i % 37 === 36 ? { threads: 1 } : {}), checks: [i % 29 === 28 ? failed("test") : i === PR_SCALE.size - 1 ? running("test") : ok("test"), ok("lint")] };
  }
  const webTitles = { 1201: "Settings page layout grid", 1202: "Move notification toggles", 1203: "Settings search box", 1211: "Filter chips component", 1212: "Chips in the search bar", 1221: "Footer links to the status page" };
  for (const { numbers } of PR_SCALE_WEB) numbers.forEach((n, i) => { out[n] = { repo: "example/web", title: webTitles[n], state: "OPEN", author: "dana", reviewers: ["ravi"], ...(i ? { base: `branch-${numbers[i - 1]}` } : {}), checks: [ok("test"), ok("lint")] }; });
  return out;
}
/** A fake `gh`: GraphQL PR reads from the fixture file, `[]` for everything else (branch rules, auth). fakeGithub serves it over HTTP. */
function fakeGh(file) {
  return `#!/usr/bin/env node
const d = JSON.parse(require("fs").readFileSync(${JSON.stringify(file)}, "utf8"));
// gh pr merge: succeed after a beat, so the merge-click shots can catch "Merging…", and leave the PR merged, as GitHub does.
if (process.argv[2] === "pr" && process.argv[3] === "merge") setTimeout(() => {
  const n = Number(process.argv[4]);
  // prs-undo: --auto and --disable-auto turn the PR's auto-merge on and off, as GitHub does.
  if (d[n] && (process.argv.includes("--auto") || process.argv.includes("--disable-auto"))) { d[n].auto = process.argv.includes("--auto"); require("fs").writeFileSync(${JSON.stringify(file)}, JSON.stringify(d)); }
  if (d[n] && !process.argv.includes("--auto") && !process.argv.includes("--disable-auto")) { d[n].state = "MERGED"; d[n].mergedAt = new Date().toISOString(); require("fs").writeFileSync(${JSON.stringify(file)}, JSON.stringify(d)); }
  process.exit(0);
}, 6000);
// gh api --method DELETE …/requested_reviewers (Undo of Add reviewers): the named reviewers leave the PR, as on GitHub.
// Without it the fake kept them, so a broken reviewer Undo looked right on screen and left the next shot dirty.
else if (process.argv[2] === "api" && process.argv.includes("DELETE") && /pulls\\/\\d+\\/requested_reviewers$/.test(process.argv.find(a => a.includes("requested_reviewers")) || "")) {
  const n = Number(/pulls\\/(\\d+)\\//.exec(process.argv.find(a => a.includes("requested_reviewers")))[1]);
  const gone = process.argv.filter(a => a.startsWith("reviewers[]=")).map(a => a.slice(12));
  const now = JSON.parse(require("fs").readFileSync(${JSON.stringify(file)}, "utf8"));
  if (now[n]) { now[n].reviewers = (now[n].reviewers ?? []).filter(r => !gone.includes(typeof r === "string" ? r : r.login)); require("fs").writeFileSync(${JSON.stringify(file)}, JSON.stringify(now)); }
  console.log("{}"); process.exit(0);
}
// gh api POST …/requested_reviewers (reviewers-click): GitHub answers after a beat, so the shots catch "Requesting…",
// then the PR shows the reviewers. Five run at once, so each re-reads the file and adds only its own PR's reviewers.
// assistant-cards' states card: #2262's ask is refused (the failed row with Retry), as GitHub refuses a non-collaborator.
// assistant-cards' states card: #430's ask gets no answer from GitHub (a dropped connection, no HTTP status), so Follow-up
// can't tell whether it went through: the unconfirmed row with Check.
else if (process.argv[2] === "api" && process.argv.includes("POST") && /repos\\/example\\/web\\/pulls\\/430\\/requested_reviewers$/.test(process.argv.find(a => a.includes("requested_reviewers")) || "")) setTimeout(() => {
  process.stderr.write("Post \\"https://api.github.com/repos/example/web/pulls/430/requested_reviewers\\": net/http: TLS handshake timeout"); process.exit(1);
}, 800);
else if (process.argv[2] === "api" && process.argv.includes("POST") && /pulls\\/2262\\/requested_reviewers$/.test(process.argv.find(a => a.includes("requested_reviewers")) || "")) setTimeout(() => {
  process.stderr.write("Reviews may only be requested from collaborators. One or more of the users or teams you specified is not a collaborator of the example/app repository. (HTTP 422)"); process.exit(1);
}, 800);
else if (process.argv[2] === "api" && process.argv.includes("POST") && /pulls\\/\\d+\\/requested_reviewers$/.test(process.argv.find(a => a.includes("requested_reviewers")) || "")) setTimeout(() => {
  const n = Number(/pulls\\/(\\d+)\\//.exec(process.argv.find(a => a.includes("requested_reviewers")))[1]);
  const now = JSON.parse(require("fs").readFileSync(${JSON.stringify(file)}, "utf8"));
  if (now[n]) { now[n].reviewers = process.argv.filter(a => a.startsWith("reviewers[]=")).map(a => a.slice(12)); require("fs").writeFileSync(${JSON.stringify(file)}, JSON.stringify(now)); }
  console.log("{}"); process.exit(0);
// assistant-cards' PRs answer faster: eight at once under load would pass the client's RPC timeout at 3.5 s each.
// The states card's #2264 answers slowly, so its row is caught on "Requesting…".
}, /pulls\\/2264\\//.test(process.argv.find(a => a.includes("requested_reviewers")) || "") ? 9000 : /pulls\\/(2241|2243|2246|2248|2250|412|415|417)\\//.test(process.argv.find(a => a.includes("requested_reviewers")) || "") ? 1200 : 3500);
// rerun-checks (invariant 834): a commit's check runs as GitHub's REST lists them, and a rerun marks its PR's failed
// checks running again, as GitHub does once it queues them.
else if (process.argv[2] === "api" && /\\/commits\\/[0-9a-f]+\\/check-runs/.test(process.argv[3] || "")) {
  const sha = /\\/commits\\/([0-9a-f]+)\\//.exec(process.argv[3])[1];
  const n = Object.keys(d).find(k => d[k] && typeof d[k] === "object" && [d[k].head, "0f3c9a" + k, "7d1e" + k + "a"].includes(sha));
  const runs = (n ? d[n].checks ?? [] : []).map((c, i) => ({ name: c.name, status: c.status === "COMPLETED" ? "completed" : "in_progress", conclusion: c.conclusion ? c.conclusion.toLowerCase() : null,
    app: { slug: "github-actions" }, details_url: "https://github.com/example/app/actions/runs/" + (9000 + Number(n)) + "/job/" + i, check_suite: { id: 7000 + Number(n) } }));
  console.log(JSON.stringify({ total_count: runs.length, check_runs: runs })); process.exit(0);
}
else if (process.argv[2] === "api" && process.argv.includes("POST") && process.argv.some(a => /actions\\/runs\\/\\d+\\/rerun-failed-jobs$/.test(a))) setTimeout(() => {
  const n = Number(/actions\\/runs\\/(\\d+)\\//.exec(process.argv.find(a => a.includes("rerun-failed-jobs")))[1]) - 9000;
  const now = JSON.parse(require("fs").readFileSync(${JSON.stringify(file)}, "utf8"));
  if (now[n]) { now[n].checks = (now[n].checks ?? []).map(c => c.conclusion === "FAILURE" ? { ...c, status: "IN_PROGRESS", conclusion: null } : c); require("fs").writeFileSync(${JSON.stringify(file)}, JSON.stringify(now)); }
  console.log(""); process.exit(0);
}, 1500);
else {
if (process.argv[3] !== "graphql") { console.log("[]"); process.exit(0); }
const query = process.argv.find(a => a.startsWith("query=")) || "";
const repository = { defaultBranchRef: { name: "main", branchProtectionRule: { requiredStatusCheckContexts: ["test", "lint"] } }, squashMergeAllowed: true, mergeCommitAllowed: false, rebaseMergeAllowed: false, autoMergeAllowed: true, viewerDefaultMergeMethod: "SQUASH", mergeQueue: null };
// who-merges: the developer can only read the repositories in _readOnly (GH_REPO is the repository asked about).
repository.viewerPermission = (d._readOnly ?? []).includes(process.env.GH_REPO) ? "READ" : "WRITE";
const user = login => ({ __typename: "User", login });
for (const m of query.matchAll(/(p\\d+):pullRequest\\(number:(\\d+)\\)/g)) {
  const n = Number(m[2]); const p = d[n];
  if (!p) { repository[m[1]] = null; continue; }
  const base = p.base ?? "main";
  repository[m[1]] = { number: n, title: p.title, url: "https://github.com/" + (p.repo ?? "example/app") + "/pull/" + n, state: p.state, headRefName: "branch-" + n, headRefOid: p.head ?? "0f3c9a" + n, baseRefName: base,
    isDraft: !!p.draft, mergeable: p.conflict ? "CONFLICTING" : "MERGEABLE", mergeStateStatus: p.conflict ? "DIRTY" : p.draft ? "DRAFT" : "CLEAN", reviewDecision: p.changes ? "CHANGES_REQUESTED" : p.approved ? "APPROVED" : "REVIEW_REQUIRED",
    mergedAt: p.state === "MERGED" ? p.mergedAt ?? "2026-03-04T08:00:00Z" : null, mergeCommit: p.state === "MERGED" ? { oid: "9a1b2c" + n } : null, isInMergeQueue: false, autoMergeRequest: p.auto ? { enabledAt: "2026-03-04T08:00:00Z", mergeMethod: "SQUASH" } : null,
    author: { login: p.author },
    reviewRequests: { pageInfo: { hasNextPage: false }, nodes: (p.reviewers ?? []).map(l => ({ requestedReviewer: user(l) })) },
    latestReviews: { pageInfo: { hasNextPage: false }, nodes: [...(p.reviewed ?? []).map(l => ({ state: "APPROVED", author: user(l) })), ...(p.changes ?? []).map(l => ({ state: "CHANGES_REQUESTED", author: user(l) }))] },
    baseRef: { branchProtectionRule: base === "main" ? { requiredStatusCheckContexts: ["test", "lint"] } : null, associatedPullRequests: { nodes: base === "main" ? [] : [{ number: Number(base.slice(7)), headRefName: base, state: d[Number(base.slice(7))]?.state ?? "OPEN", headRepository: { nameWithOwner: p.repo ?? "example/app" } }] } },
    reviewThreads: { pageInfo: { hasNextPage: false }, nodes: Array.from({ length: p.threads ?? 0 }, (_, i) => ({ id: "thread-" + n + "-" + i, isResolved: false, comments: { nodes: [{ updatedAt: (p.replies && p.replies[i]) || "2026-03-04T08:30:00Z" }] } })) },
    commits: { nodes: [{ commit: { statusCheckRollup: { contexts: { pageInfo: { hasNextPage: false }, nodes: p.checks ?? [] } } } }] },
    ...(p.files ? { files: { nodes: p.files.map(path => ({ path })) } } : {}) };
}
// pr-stats-settings: the opt-in sheet's estimate (search issueCount + repository id, with GitHub's rateLimit).
const stats = query.includes("search(") ? { search: { issueCount: d._statsSearch ?? 0 }, rateLimit: d._rate ?? { cost: 1, remaining: 4800, resetAt: new Date(Date.now() + 3600000).toISOString(), limit: 5000 } } : {};
if (stats.search) repository.id = "R_kgDOexample";
// --github-wait-review: the fixture's _rate is GitHub's rateLimit answer (a budget under Follow-up's reserve).
console.log(JSON.stringify({ data: { ...(d._rate ? { rateLimit: d._rate } : {}), repository, ...stats } }));
}
`;
}

/**
 * A fake `claude` for Rename title with AI's review shots (--rename-review): it answers only the rename prompt, as
 * `claude -p --output-format json` does, and the mode file picks the state: ready, slow (still suggesting) or fail.
 */
/**
 * A fake `claude` for the Ask shots only: Ask's plan call gets one read of the fictional tracker, its items call two
 * items from that read. Anything else fails at once, as an unlogged-in CLI does.
 */
/** Compass's extraction (fictional): the notes a fast model would make from dana's message, quoting it word for word. */
function fakeCompassClaude() {
  return `#!/usr/bin/env node
if (!process.argv.some(a => a.startsWith("You read messages for one developer"))) { process.stderr.write("not logged in"); process.exit(1); }
let input = ""; process.stdin.on("data", d => input += d); process.stdin.on("end", () => {
  // A doc place (Compass PR 5): its new blocks come as [d1], [d2]…; the "!" line is the urgent one.
  const doc = /\\[(d\\d+)\\][^\\n]*\\n?[^\\[]*renewal deck/.exec(input);
  if (doc) {
    const value = { notes: [{ item: doc[1], what: "The acme renewal deck", keys: [], kind: "customer", strength: "high", untilWords: null, until: null, quote: "renewal deck for acme" }], retracts: [], nothing: false };
    process.stdout.write(JSON.stringify({ result: JSON.stringify(value), total_cost_usd: 0.0002, usage: { input_tokens: 400, output_tokens: 40 } }));
    return;
  }
  const item = (/\\[(m\\d+)\\] dana[^\\n]*\\n?[^\\[]*APP-142 retries/.exec(input) || /\\[(m\\d+)\\] dana/.exec(input) || [])[1] || "m2";
  const value = { notes: [
    { item, what: "APP-142 retries before the acme demo", keys: ["APP-142"], kind: "issue", strength: "high", untilWords: "Thursday", until: null, quote: "APP-142 retries are really important, the acme demo is Thursday" },
    { item, what: "Search filters", keys: [], kind: "feature", strength: "low", untilWords: "next week", until: null, quote: "Search filters can wait until next week" },
  ], retracts: [], nothing: false };
  process.stdout.write(JSON.stringify({ result: JSON.stringify(value), total_cost_usd: 0.0003, usage: { input_tokens: 700, output_tokens: 90 } }));
});
`;
}

function fakeAskClaude() {
  return `#!/usr/bin/env node
const plan = process.argv.some(a => a.startsWith("You plan read-only lookups"));
const items = process.argv.some(a => a.startsWith("You turn read-only lookup results"));
const compass = process.argv.some(a => a.startsWith("You read messages for one developer"));
if (!plan && !items && !compass) { process.stderr.write("not logged in"); process.exit(1); }
let input = ""; process.stdin.on("data", d => input += d); process.stdin.on("end", () => {
  const value = compass ? { notes: [], retracts: [], nothing: true } : plan ? { calls: [{ tool: "search_tickets", args: { query: "waiting on me", limit: "10" } }] }
    : { items: [
      { title: "T-7: review the retry limits for soft declines", why: "Waiting on your review, due tomorrow", url: "https://tracker.example/T-7", due: "2026-03-03" },
      { title: "T-12: bob asked about the refund export", why: "A question waiting on you since yesterday", url: "https://tracker.example/T-12", due: null },
    ] };
  process.stdout.write(JSON.stringify({ result: JSON.stringify(value), total_cost_usd: 0.0004, usage: { input_tokens: 900, output_tokens: 80 } }));
});
`;
}

function fakeClaude(modeFile) {
  return `#!/usr/bin/env node
const fs = require("node:fs");
// Anything but the rename job (its own system prompt) fails at once, as an unlogged-in CLI does, without reading stdin.
if (!process.argv.some(a => a.startsWith("You name software workspaces"))) { process.stderr.write("not logged in"); process.exit(1); }
let input = ""; process.stdin.on("data", d => input += d); process.stdin.on("end", () => {
  const mode = (() => { try { return fs.readFileSync(${JSON.stringify(modeFile)}, "utf8").trim(); } catch { return "ready"; } })();
  if (mode === "fail") { process.stdout.write(JSON.stringify({ is_error: true, subtype: "error_during_execution" })); process.exit(0); }
  const name = mode === "repair" ? '\"Add UNLINKED-99 backoff for soft card declines in billing after failures.\"' : mode === "unusable" ? "feat/retry-backoff" : "Add APP-142 backoff for soft card declines";
  const reply = () => process.stdout.write(JSON.stringify({ result: JSON.stringify({ name }), total_cost_usd: 0.0004, usage: { input_tokens: 420, output_tokens: 14 } }));
  if (mode === "slow") setTimeout(reply, 20000); else reply();
});
`;
}

/**
 * What the fake `mcpproxy` knows of Linear. Linked items only show a Linear key once Linear confirms it, and the worker
 * asks through `mcpproxy call tool-read` for the server whose tools look like Linear's; these answer it. Any other key is "not found",
 * so keys extracted from the other workspaces' goals are rejected and never render (whenever the linked loop runs).
 */
function linearIssues() {
  return {
    "APP-142": { title: "Retry failed charges with exponential backoff", status: "In Progress" },
    "APP-139": { title: "Customers charged twice after a gateway timeout", status: "Done" },
    "APP-151": { title: "Dunning email copy for failed renewals", status: "Todo" },
  };
}
/**
 * New's list (`--only new`): the developer's open issues, newest update first, as Linear's list_issues answers them
 * (issues[], hasNextPage, cursor). Fictional keys and titles; `minute` is after BASE.
 */
function newIssues() {
  const issue = (key, title, status, statusType, minute, description = "") => ({ id: key, title, url: "https://linear.app/example/issue/" + key, gitBranchName: `dana/${key.toLowerCase()}-${title.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 32).replace(/-+$/, "")}`,
    status, statusType, team: key.startsWith("APP") ? "App" : key.startsWith("WEB") ? "Web" : "Ops", updatedAt: new Date(at(minute)).toISOString(), priority: { value: 2, name: "High" }, assignee: "Dana", description });
  return [
    issue("APP-151", "Dunning email copy for failed renewals", "Todo", "unstarted", 175, "The dunning email after the last retry still says \"your card was declined\". Rewrite it for failed renewals and link the billing page."),
    issue("APP-142", "Retry failed charges with exponential backoff", "In Progress", "started", 160, "Charges that fail with a network error are retried once. Retry up to 4 times with backoff."),
    issue("WEB-31", "Invoice PDF rounds VAT wrong for CHF totals", "In Progress", "started", 120, "CHF totals round VAT per line instead of per invoice."),
    issue("OPS-12", "Rotate the staging database password", "Todo", "unstarted", 90, "Rotate it and update the deploy secret."),
    issue("APP-163", "Rate-limit webhook retries per endpoint", "Todo", "unstarted", 30, "One slow endpoint holds every retry."),
    // Taken by a tracked PR's title, not a link (Webhook signing's #170 "APP-160: …"): New folds it with APP-142.
    issue("APP-160", "Sign webhook payloads", "In Review", "started", 60, "Sign every webhook payload with the endpoint's secret."),
  ];
}
/**
 * A fake `mcpproxy` with fictional servers (found by their tools, as on a real host): an issue tracker, a chat, a
 * calendar and a database with no recipe. Linear's get_issue and list_teams come from the fixture file;
 * `sources-fixture.json` beside it can change a server's state (a sign-in needed, turned off) for the Sources renders.
 */
function fakeMcpproxy(file, listFile) {
  return `#!/usr/bin/env node
const fs = require("fs"), path = require("path");
const issues = JSON.parse(fs.readFileSync(${JSON.stringify(file)}, "utf8"));
let list = []; try { list = JSON.parse(fs.readFileSync(${JSON.stringify(listFile)}, "utf8")); } catch {}
let mode = "ok"; try { mode = fs.readFileSync(${JSON.stringify(file + ".mode")}, "utf8").trim(); } catch {}
const flag = name => (process.argv.find(a => a.startsWith("--" + name + "=")) || "").slice(name.length + 3);
const qualified = flag("tool-name"); const tool = qualified.slice(qualified.indexOf(":") + 1); let args = {}; try { args = JSON.parse(flag("json_args") || "{}"); } catch {}
const reply = (text, isError = false) => { console.log(JSON.stringify({ content: [{ type: "text", text }], isError })); process.exit(0); };
let over = {}; try { over = JSON.parse(fs.readFileSync(path.join(path.dirname(${JSON.stringify(file)}), "sources-fixture.json"), "utf8")); } catch {}
const t = (server_name, name, props, description = "") => ({ server_name, name, description, annotations: { readOnlyHint: true }, schema: { type: "object", properties: Object.fromEntries(props.map(p => [p, { type: "string" }])) } });
const rename = n => (over.rename || {})[n] || n;
if (process.argv[2] === "tools" && process.argv[3] === "list") {
  if (over.none) { console.log("[]"); process.exit(0); }
  console.log(JSON.stringify([
    t("issues", "list_issues", ["assignee", "state", "orderBy", "limit", "fields", "cursor", "query"]), t("issues", "get_issue", ["id", "fields"]), t("issues", "get_user", ["query"]), t("issues", "list_teams", []),
    t("team-chat", "search_public_and_private", ["keywords", "filters", "natural_language_query", "sort", "sort_dir", "limit", "include_context", "response_format"], "Search messages. Current logged in user's user_id is UALICE0001."),
    t("team-chat", "search_users", ["keywords", "natural_language_query", "limit", "response_format"]), t("team-chat", "search_channels", ["keywords", "natural_language_query", "limit", "channel_types", "response_format"]),
    t("calendar", "list-events", ["timeMin", "timeMax", "timeZone"], "List the user's events."),
    t("warehouse", "run_query", ["sql"]), t("warehouse", "list_tables", []),
    // An Ask source (no recipe fits): a ticket tracker, shown only in the Ask shots (over.ask).
    ...(over.ask ? [t("tracker", "search_tickets", ["query", "limit"], "Search tickets."), t("tracker", "get_ticket", ["id"], "One ticket.")] : []),
    ...(over.mail ? [t("mailbox", "search_emails", ["query", "limit"], "Search the user's email inbox.")] : []),
    // Compass (--only compass): the chat's history read, by conversation id and oldest time.
    ...(over.compass ? [t("team-chat", "read_channel", ["channel_id", "oldest", "limit", "cursor", "response_format"], "Reads a conversation's messages, newest first.")] : []),
    // Compass's doc places (--only compass-readers): a docs server found by its read and search tools.
    ...(over.docs ? [t("notes", "notes-fetch", ["id"], "Fetch a page or doc by its id."), t("notes", "notes-search", ["query"], "Search pages and docs in the workspace.")] : []),
  ].map(x => ({ ...x, server_name: rename(x.server_name) }))));
  process.exit(0);
}
if (process.argv[2] === "upstream" && process.argv[3] === "list") {
  if (over.none) { console.log("[]"); process.exit(0); }
  const up = raw => { const name = rename(raw); return { name, enabled: true, connected: true, authenticated: true, oauth: null, quarantined: false, tool_count: 4, health: { level: "healthy", summary: "Connected", action: null }, ...(over.upstreams || {})[name] }; };
  console.log(JSON.stringify(["issues", "team-chat", "calendar", "warehouse", "notes", ...(over.mail ? ["mailbox"] : []), ...(over.ask ? ["tracker"] : [])].map(up)));
  process.exit(0);
}
// The morning sweep, only for the Sources shots (over.linear): an empty queue, so the card reads Linear as fine. Other
// shots seed their queue and must not have it replaced by a sweep.
if (over.linear && tool === "list_issues") reply(JSON.stringify({ issues: [], hasNextPage: false }));
if (over.linear && tool === "get_user") reply(JSON.stringify({ id: "user-alice", name: "alice" }));
if (tool === "list_teams") reply(JSON.stringify({ teams: [{ key: "APP", name: "App" }, { key: "WEB", name: "Web" }] }));
// New's list (--only new): the fixture list, filtered by the search words; .mode makes Linear down or absent.
if (mode === "missing") { console.error("server linear not found"); process.exit(1); }
if (mode === "error") { console.error("Linear API timed out"); process.exit(1); }
if (tool === "list_issues") {
  const q = (args.query || "").toLowerCase();
  const found = q ? list.filter(i => (i.id + " " + i.title).toLowerCase().includes(q)) : list;
  reply(JSON.stringify({ issues: found, hasNextPage: false, cursor: null }));
}
if (tool === "get_issue") {
  const listed = list.find(i => i.id === args.id);
  if (listed) reply(JSON.stringify(listed));
  const i = issues[args.id];
  reply(i ? JSON.stringify({ id: args.id, identifier: args.id, title: i.title, status: i.status, url: "https://linear.app/example/issue/" + args.id }) : "Issue not found");
}
// Settings → Morning brief's chat search (fictional): the reply chat-fixture.json says, the pickers' fixed results.
if (/search_public_and_private$/.test(tool)) {
  let chat = {}; try { chat = JSON.parse(require("fs").readFileSync(require("path").join(require("path").dirname(${JSON.stringify(file)}), "chat-fixture.json"), "utf8")); } catch {}
  if (chat.error) { console.error("Command failed: chat search timed out"); process.exit(1); }
  reply(JSON.stringify({ results: chat.messages || "No results found.", pagination_info: "" }));
}
// Compass's history read (fictional): what dana (product) said in her DM with alice, the developer.
if (tool === "read_channel") {
  const ago = h => new Date(Date.now() - h * 3600_000);
  const m = (name, id, h, text) => "=== Message from " + name + " (" + id + ") at " + ago(h).toISOString().replace("T", " ").slice(0, 19) + " UTC === \\nMessage TS: " + (ago(h).getTime() / 1000).toFixed(6) + "\\n" + text;
  reply(JSON.stringify({ messages: "Channel: DM (DDANA00001)\\n\\n" + [
    m("alice", "UALICE0001", 1, "on it"),
    m("dana", "UDANA00001", 2, "APP-142 retries are really important, the acme demo is Thursday. Search filters can wait until next week."),
    m("dana", "UDANA00001", 26, "This week's plan: <https://claude.ai/artifact/0a1b2c3d-week-plan?share=K|roadmap>"),
  ].join("\\n\\n"), pagination_info: "" }));
}
// The Ask shots' tracker (fictional): two tickets waiting on the developer.
if (tool === "search_tickets") reply(JSON.stringify({ tickets: [
  { id: "T-7", title: "Review the retry limits for soft declines", status: "Waiting on alice", url: "https://tracker.example/T-7", due: "2026-03-03" },
  { id: "T-12", title: "Answer bob's question on the refund export", status: "Waiting on alice", url: "https://tracker.example/T-12" },
] }));
if (/search_users$/.test(tool)) reply(JSON.stringify({ results: "1. **alice** (UALICE0001)\\n2. **alicia** (UALICIA001)" }));
if (/search_channels$/.test(tool)) reply(JSON.stringify({ results: "- #planning (CPLAN00001)\\n- #plans-archive (CPLAN00002)\\n- #product-planning (CPLAN00003)" }));
// Compass's calendar place (over.calendar): the next days' meetings, one about tracked work, one that isn't.
if (/list-events$/.test(tool)) reply(JSON.stringify({ events: over.calendar ? [
  { summary: "acme demo: APP-142 retries", start: { dateTime: new Date(Date.now() + 2 * 86400_000).toISOString() }, attendees: [{ email: "dana@example.com" }, { email: "alice@example.com", self: true }, { email: "ops@acme.example" }] },
  { summary: "Team lunch", start: { dateTime: new Date(Date.now() + 86400_000).toISOString() }, attendees: [{ email: "dana@example.com" }, { email: "alice@example.com", self: true }] },
] : [] }));
if (tool === "notes-search") reply(JSON.stringify({ results: [{ id: "page-now", title: "Now", url: "https://notes.example/page-now" }, { id: "page-roadmap", title: "Q4 roadmap", url: "https://notes.example/page-roadmap" }] }));
if (tool === "notes-fetch") reply(JSON.stringify({ markdown: "# This week\\n\\n- ! renewal deck for acme\\n\\n# Later\\n\\nclean up the backlog" }));
reply("not available in the screenshot fixture", true);
`;
}

const msg = text => ({ item: { type: "assistant_message", text } });
const think = text => ({ item: { type: "reasoning", text } });
const bash = (command, output) => ({ item: { type: "tool_call", callId: `call-${command.length}-${output.length}`, name: "Bash", status: "completed", error: null, detail: { type: "shell", command, output } } });
const rpc = (name, input) => ({ rpc: name, input });

/**
 * The synthetic workspaces, oldest first. `minute` is when (after BASE) the workspace and its turn are created; the
 * browser shows BASE + VIEW. `prompt` is the developer's message; `steps` is the fixture agent's turn.
 */
const WORKSPACES = [
  { key: "theme", project: "web", after: "signoff", title: "Dark mode tokens", minute: 0, prompt: "WEB-9: move the dashboard to the new color tokens and ship it.",
    steps: [rpc("follow.enroll", { goal: "WEB-9 Dark mode color tokens" }), rpc("follow.register-pr", { repo: "example/web", number: 181, stack: "Dark mode tokens" }),
      bash("pnpm test --filter dashboard", "pass 128"), msg("Shipped in example/web#181. The dashboard uses the new tokens in both themes.")],
    done: "Dark mode tokens shipped in #181 and checked in both themes" },
  { key: "webhooks", project: "app", title: "Webhook signing", minute: 25, prompt: "APP-160: sign outgoing webhook payloads with HMAC and document the header.",
    steps: [rpc("follow.enroll", { goal: "APP-160 Sign webhook payloads" }), rpc("follow.register-pr", { repo: "example/app", number: 170, stack: "Webhook signing" }),
      bash("pnpm test webhooks", "pass 36"), msg("Opened example/app#170 and asked Ravi for review. The signature header is documented in docs/webhooks.md."),
      rpc("follow.needs-you", { kind: "review", ask: "Read the signature header docs in #170 before it merges" })] },
  { key: "email", project: "app", title: "Onboarding email", minute: 50, prompt: "APP-155: add the welcome email template and send it after sign-up.",
    steps: [rpc("follow.enroll", { goal: "APP-155 Welcome email after sign-up" }), rpc("follow.register-pr", { repo: "example/app", number: 160, stack: "Onboarding email" }),
      msg("Opened example/app#160 with the welcome template.")] },
  { key: "search", project: "web", title: "Search filters", minute: 80, prompt: "WEB-17: saved search filters. Run the staging migration when the PR is green.",
    steps: [rpc("follow.enroll", { goal: "WEB-17 Saved search filters" }), rpc("follow.register-pr", { repo: "example/web", number: 151, stack: "Search filters" }),
      bash("pnpm test search", "pass 54"), msg("The filters save and load, and tests pass. The new column needs migration 0042 on staging first."),
      { permission: { name: "Bash", title: "Run the staging migration", input: { command: "pnpm db:migrate --env staging --to 0042" } } }],
    waitFor: "permission" },
  { key: "audit", project: "web", title: "Audit log export", minute: 120, prompt: "WEB-21: export the audit log as CSV, streamed, with a date range.",
    steps: [rpc("follow.enroll", { goal: "WEB-21 Audit log CSV export" }), think("Stream rows so large ranges don't buffer in memory."), bash("pnpm test audit", "pass 12"), { hold: true }],
    waitFor: "running" },
  { key: "billing", project: "app", title: "Billing retries", minute: 140, prompt: "APP-142: retry failed charges with exponential backoff, then send the dunning email after the last retry.",
    steps: [
      rpc("follow.enroll", { goal: "APP-142 Retry failed charges with backoff and send the dunning email" }),
      rpc("follow.register-pr", { repo: "example/app", number: 141, stack: "Billing retries" }),
      rpc("follow.register-pr", { repo: "example/app", number: 142, stack: "Billing retries" }),
      rpc("follow.register-pr", { repo: "example/app", number: 143, stack: "Billing retries", parentNumber: 142 }),
      rpc("follow.obligation", { title: "Check retries in staging after the deploy", status: "waiting", afterPrs: ["example/app#143"] }),
      rpc("follow.obligation", { title: "Watch the dunning email rate for a day after the deploy", status: "waiting", afterPrs: ["example/app#143"] }),
      // Linked items: a spec (the agent's `spec` card; set_spec retired in 2.6) and what the agent linked, each with why (Linear keys are confirmed by the fake mcpproxy).
      rpc("follow.show", { id: "spec", title: "Charge retry spec", blocks: [{ type: "text", md: "Retry soft declines 3 times with backoff (1 h, 6 h, 24 h), then send the dunning email once." }, { type: "files", items: [{ url: "https://example.com/docs/billing/retry-spec", label: "Charge retry spec" }] }] }),
      rpc("follow.link-item", { ref: "APP-142", why: "The issue this workspace delivers" }),
      rpc("follow.link-item", { ref: "APP-139", why: "Retries must not double-charge; this was the last time they did" }),
      rpc("follow.link-item", { ref: "https://example.slack.com/archives/C0BILLING1/p1772614800000100", title: "#billing: which declines are soft?", why: "Where support asked for declined-card retries" }),
      rpc("follow.link-item", { ref: "https://example.com/docs/billing/retries", title: "Retry notes", why: "The backoff schedule and its limits" }),
      bash("pnpm test billing", "pass 87"),
      rpc("follow.ask-question", { title: "fail with card_declined retry", question: "Should charges that fail with card_declined retry, or only network failures?",
        options: [{ letter: "A", label: "Only network failures", consequence: "Today's behavior. Declined cards go straight to the dunning email." },
          { letter: "B", label: "Retry card_declined once after 24 hours", consequence: "Recovers some soft declines for one extra charge attempt per invoice." },
          { letter: "C", label: "Retry every failure with the same backoff", consequence: "Highest recovery, but card networks can flag repeated declines." }],
        recommend: "A", background: "card_declined is about 30% of failed charges. Soft declines often clear within a day; hard declines don't.",
        links: [{ path: "docs/billing/retries.md", label: "Retry notes" }], pr: "example/app#142" }),
      msg("The backoff is in example/app#142 and the dunning email in #143. Q1 asks whether declined cards should retry."),
      rpc("follow.needs-you", { kind: "decision", ask: "Pick whether declined cards retry", questions: ["Q1"] }),
      { gate: "billing" },
    ], worked: 4 },
  // The README lead shot's other groups: Waiting (signed off, PRs out), Later (snoozed), Fixing (a repair batch sent and
  // the agent on it). `after` runs once every PR snapshot is in.
  { key: "usage", project: "web", after: "signoff", title: "Usage dashboard", minute: 8, prompt: "WEB-30: charts for the usage dashboard. Keep the PR a draft until the design review.",
    steps: [rpc("follow.enroll", { goal: "WEB-30 Usage dashboard charts" }), rpc("follow.register-pr", { repo: "example/web", number: 212, stack: "Usage dashboard" }),
      msg("Opened example/web#212 as a draft until the design review.")] },
  { key: "invites", project: "app", after: "signoff", title: "Team invites", minute: 15, prompt: "APP-171: invite links for teams, valid for 7 days.",
    steps: [rpc("follow.enroll", { goal: "APP-171 Team invite links" }), rpc("follow.register-pr", { repo: "example/app", number: 191, stack: "Team invites" }),
      bash("pnpm test invites", "pass 41"), msg("Opened example/app#191. CI is running.")] },
  { key: "sso", project: "app", after: "signoff", title: "SSO login", minute: 35, prompt: "APP-176: SAML single sign-on. The provider first, then the login button.",
    steps: [rpc("follow.enroll", { goal: "APP-176 SAML single sign-on" }), rpc("follow.register-pr", { repo: "example/app", number: 195, stack: "SSO login" }),
      rpc("follow.register-pr", { repo: "example/app", number: 196, stack: "SSO login", parentNumber: 195 }),
      rpc("follow.obligation", { title: "Try the login on staging after the deploy", status: "waiting", afterPrs: ["example/app#196"] }),
      // A declared wait absorbs a finish that states no ask (in-flight-reads-waiting), so the row never flags: wait for
      // the turn only. Waiting on the flag raced the wait's refresh and timed out once it lost.
      msg("Opened example/app#195 and #196 for review.")], flag: false },
  { key: "push", project: "web", after: "snooze", title: "Push settings", minute: 60, prompt: "WEB-34: let people pick which push notifications they get.",
    steps: [rpc("follow.enroll", { goal: "WEB-34 Push notification settings" }), rpc("follow.register-pr", { repo: "example/web", number: 218, stack: "Push settings" }),
      rpc("follow.ask-question", { title: "Default for new accounts?", question: "Should new accounts start with every push notification on, or only mentions?",
        options: [{ letter: "A", label: "Only mentions", consequence: "Quiet by default; people opt in to the rest." }, { letter: "B", label: "Everything on", consequence: "Nothing missed, but more people turn push off entirely." }],
        recommend: "A", pr: "example/web#218" }),
      msg("example/web#218 is up. Q1 asks the default for new accounts."),
      rpc("follow.needs-you", { kind: "decision", ask: "Pick the default for new accounts", questions: ["Q1"] })] },
  { key: "csv", project: "web", title: "Contact import", minute: 95, prompt: "WEB-38: import contacts from a CSV, with a preview before saving.",
    steps: [rpc("follow.enroll", { goal: "WEB-38 Import contacts from CSV" }), rpc("follow.register-pr", { repo: "example/web", number: 224, stack: "Contact import" }),
      rpc("follow.ask-question", { title: "When a CSV row matches an existing contact", question: "When a CSV row matches an existing contact by email, should it update that contact or be skipped?",
        options: [{ letter: "A", label: "Update the existing contact", consequence: "The CSV wins; old values are overwritten." }, { letter: "B", label: "Skip the row", consequence: "Existing contacts never change; the preview lists what was skipped." }],
        recommend: "B", pr: "example/web#224" }),
      msg("The preview works in example/web#224. Q1 asks what to do with duplicates.")] },
  { key: "invoices", project: "app", after: "fix", title: "Invoice PDFs", minute: 105, prompt: "APP-182: render invoices as PDF and attach them to the receipt email.",
    steps: [rpc("follow.enroll", { goal: "APP-182 Invoice PDFs on the receipt email" }), rpc("follow.register-pr", { repo: "example/app", number: 188, stack: "Invoice PDFs" }),
      // The deploy frame's task: Invoice PDFs shows a repair going back to its agent and a task that waits on the deploy.
      rpc("follow.obligation", { title: "Send a test receipt from staging after the deploy", status: "waiting", afterPrs: ["example/app#188"] }),
      msg("Opened example/app#188.")] },
  { key: "views", project: "web", after: "fix", title: "Saved views", minute: 112, prompt: "WEB-41: save dashboard layouts as named views.",
    steps: [rpc("follow.enroll", { goal: "WEB-41 Saved dashboard views" }), rpc("follow.register-pr", { repo: "example/web", number: 205, stack: "Saved views" }),
      msg("Opened example/web#205.")] },
].sort((a, b) => a.minute - b.minute);

/**
 * sending only (Q51): an agent still mid-turn whose PR has a conflict and a thread, so its tasks wait in Sending for
 * the turn to end; Send now queues them for its end (Q96 = A). Saved views and Invoice PDFs are out with their agents; Onboarding email's tasks
 * wait on the developer (Needs you).
 */
const SENDING_STATES = [
  { key: "sd-busy", title: "Checkout copy", minute: 146, prompt: "APP-188: tighten the checkout button copy and keep the old string for the A/B test.", flag: false, waitFor: "running",
    steps: [rpc("follow.enroll", { goal: "APP-188 Checkout button copy" }), rpc("follow.register-pr", { repo: "example/app", number: 247, stack: "Checkout copy" }),
      think("Keep the old string behind the experiment flag."), bash("pnpm test checkout", "pass 18"), { hold: true }] },
  // Q96 = A: the main agent waits on a permission prompt, so its repair says so and offers Send now.
  { key: "sd-perm", title: "Refund reasons", minute: 148, prompt: "APP-190: add reason codes to refunds and backfill the old ones.", flag: false, waitFor: "permission",
    steps: [rpc("follow.enroll", { goal: "APP-190 Refund reason codes" }), rpc("follow.register-pr", { repo: "example/app", number: 248, stack: "Refund reasons" }),
      msg("Opened example/app#248. The backfill needs a one-off script on staging."),
      { permission: { name: "Bash", title: "Run the refund backfill on staging", input: { command: "pnpm refunds:backfill --env staging" } } }] },
  // Invariant 133: with Repairs at once at 1, Tax rates' agent works on the repair Auto-send sent (its turn held open),
  // so Coupon codes' repair waits for that turn.
  { key: "sd-hold", title: "Tax rates", minute: 149, prompt: "APP-192: read tax rates from the new rates table.", flag: false,
    steps: [rpc("follow.enroll", { goal: "APP-192 Tax rates table" }), rpc("follow.register-pr", { repo: "example/app", number: 244, stack: "Tax rates" }), msg("Opened example/app#244.")] },
  { key: "sd-limit", title: "Coupon codes", minute: 152, prompt: "APP-194: let customers apply one coupon code at checkout.", flag: false,
    steps: [rpc("follow.enroll", { goal: "APP-194 Coupon codes" }), rpc("follow.register-pr", { repo: "example/app", number: 245, stack: "Coupon codes" }), msg("Opened example/app#245.")] },
];

/**
 * batch-churn only (a-changed-review-updates-never-cancels): one workspace whose review keeps moving. batchChurnShots
 * drives it through the churn, the agent's "already on it" and the healed records an older release left.
 */
const BATCH_CHURN_STATES = [
  { key: "bc-review", title: "Webhook signatures", minute: 160, prompt: "APP-205: sign outgoing webhook payloads and document how receivers check them.", flag: false,
    steps: [rpc("follow.enroll", { goal: "APP-205 Signed webhooks" }), rpc("follow.register-pr", { repo: "example/app", number: 270, stack: "Webhook signatures" }),
      rpc("follow.register-pr", { repo: "example/app", number: 271, stack: "Webhook docs" }), msg("Opened example/app#270 and #271. Sam is reviewing #270.")] },
];

/** person-part only (a-person-part-leaves-with-its-task): one workspace with two conflict repairs. */
/**
 * task-ask (a-task-ask-is-always-answerable): a task an older version saved blocked on the developer, with no card, in a
 * workspace no tick observes. Run on main and on a fix to compare: main draws it with only "Answer in chat".
 */
const TASK_ASK_STATES = [
  // Seeded two days before the rest, with a one-day active window, so the workspace rests (dormant) on every build.
  { key: "ta-staging", title: "Staging sign-in", minute: -3000, prompt: "APP-219: move the staging dashboard behind the new sign-in.", flag: false,
    steps: [rpc("follow.enroll", { goal: "APP-219 Staging sign-in" }), msg("The staging dashboard is behind the new sign-in now.")] },
];
/**
 * group-alike only (alike-asks-are-one-row): six PRs nobody reviews yet plus one that conflicts, all for alice and bob,
 * and a second workspace of four for the one click.
 */
const GROUP_ALIKE_STATES = [
  { key: "ga-view", title: "Report builder", minute: 166, prompt: "APP-231: build saved reports from the analytics page, in small PRs.", flag: false, numbers: [4300, 4301, 4302, 4303, 4304, 4305, 4306] },
  { key: "ga-click", title: "Audit export", minute: 167, prompt: "APP-232: export the audit log, in four small PRs.", flag: false, numbers: [4310, 4311, 4312, 4313] },
].map(w => ({ ...w, steps: [rpc("follow.enroll", { goal: w.prompt.split(":")[0] + " " + w.title }), ...w.numbers.map(n => rpc("follow.register-pr", { repo: "example/app", number: n, stack: `${w.title} ${n}` })),
  msg(`Opened example/app#${w.numbers[0]} through #${w.numbers.at(-1)}; each is ready for review.`)] }));
const GROUP_ALIKE_PRS = Object.fromEntries(GROUP_ALIKE_STATES.flatMap(w => w.numbers.map((n, i) => [n, { title: `${w.title}: part ${i + 1}`, state: "OPEN", author: "dana", checks: [ok("test"), ok("lint")], ...(n === 4306 ? { conflict: true } : {}) }])));
const PERSON_PART_STATES = [
  { key: "pp-ledger", title: "Ledger migrations", minute: 164, prompt: "APP-211: move the ledger to its own tables and backfill them.", flag: false,
    steps: [rpc("follow.enroll", { goal: "APP-211 Ledger tables" }), rpc("follow.register-pr", { repo: "example/app", number: 280, stack: "Ledger migrations" }),
      rpc("follow.register-pr", { repo: "example/app", number: 281, stack: "Ledger backfill" }), msg("Opened example/app#280 and #281.")] },
];

/**
 * needs-you-states only (an-open-question-renders-once-per-surface, task asks): one workspace per Needs you state.
 * Billing retries above is the brief pointing at its own question.
 */
const ask = (title, question, options, recommend = "A") => rpc("follow.ask-question", { title, question, options: options.map((label, i) => ({ letter: "ABC"[i], label })), recommend });
const NEEDS_YOU_STATES = [
  { key: "ny-other", title: "Invoice exports", minute: 150, prompt: "APP-171: export invoices as a spreadsheet from the billing page.",
    steps: [rpc("follow.enroll", { goal: "APP-171 Invoice exports" }),
      ask("Export format", "Which format should the invoice export use?", ["CSV", "XLSX"]),
      msg("The export runs. Q1 asks which format; the bucket for large exports needs your approval."),
      rpc("follow.needs-you", { kind: "action", ask: "Approve the staging export bucket", context: "Large exports stream to a private bucket. It needs an owner's approval in the cloud console before the first run." })] },
  { key: "ny-two", title: "Rate limits", minute: 156, prompt: "APP-176: rate-limit the public API per API key.",
    steps: [rpc("follow.enroll", { goal: "APP-176 Rate-limit the public API" }),
      ask("Limit scope", "Should the limit apply per tenant or per API key?", ["Per tenant", "Per API key"]),
      ask("Over-limit response", "What should a request over the limit get?", ["429 with Retry-After", "Queue it for up to 5 seconds"]),
      msg("The limiter is in place behind a flag. Two choices decide how it behaves."),
      rpc("follow.needs-you", { kind: "decision", ask: "Pick how the rate limit applies", questions: ["Q1", "Q2"] })] },
  { key: "ny-lone", title: "Locale fallback", minute: 162, prompt: "WEB-30: fall back to the base language when a regional translation is missing.", flag: false,
    steps: [rpc("follow.enroll", { goal: "WEB-30 Locale fallback" }),
      ask("Missing keys", "When a key is missing in both the regional and the base language, what should show?", ["The English text", "The key itself"]),
      msg("The fallback chain is wired; Q1 is open.")] },
  { key: "ny-answered", title: "Receipt emails", minute: 168, prompt: "APP-180: send a receipt email after each successful charge.",
    steps: [rpc("follow.enroll", { goal: "APP-180 Receipt emails" }),
      ask("Receipt sender", "Which address should receipts come from?", ["billing@", "no-reply@"]),
      msg("The receipt template is ready. Q1 asks which sender."),
      rpc("follow.needs-you", { kind: "decision", ask: "Pick the receipt sender", questions: ["Q1"] })], answer: { questionId: "Q1", choice: "A" } },
  { key: "ny-tasks", title: "Usage alerts", minute: 174, prompt: "APP-185: email workspace admins when usage passes 80% of the plan.",
    steps: [rpc("follow.enroll", { goal: "APP-185 Usage alerts" }),
      rpc("follow.register-pr", { repo: "example/app", number: 232, stack: "Usage alerts" }),
      rpc("follow.obligation", { title: "Pick who gets usage alerts", status: "blocked", ask: "Should usage alerts go to the workspace owner only, or to every admin?", enable_follow_up: false }),
      rpc("follow.obligation", { title: "Wire alert thresholds", status: "blocked", evidence: "Waits for #232's review before the thresholds move to config", enable_follow_up: false }),
      rpc("follow.obligation", { title: "Check alert emails in staging", status: "waiting", afterPrs: ["example/app#232"] }),
      // due-by-fact: a task with no PRs says its re-check date (3 days out by default), and one past it reads Due.
      rpc("follow.obligation", { title: "Watch the next nightly usage roll-up", status: "pending" }),
      rpc("follow.obligation", { title: "Confirm the usage export with billing", status: "waiting", recheck: "2026-01-01", evidence: "Ask billing whether the CSV matches their ledger, then close this with their reply." }),
      // tasks-are-the-agent-s: one due task with the agent's note, and finished ones (they live in Activity).
      rpc("follow.obligation", { title: "Backfill alert history for existing plans", status: "pending", recheck: "2026-02-28", evidence: "Run the backfill once billing confirms the plan list; it takes about ten minutes." }),
      rpc("follow.obligation", { title: "Add the usage alert email template", status: "done", evidence: "The template is live in staging." }),
      rpc("follow.obligation", { title: "Drop the old usage banner", status: "waived", evidence: "Superseded by the alert emails." }),
      msg("Thresholds are in #232. One task needs your call on who gets the alerts.")], flag: false },
  // one-ask-one-item: a task blocked on something the developer does and reports back, and the turn's Action brief
  // about it: one Done card, carrying the brief's context, never a brief beside a "write the decision" card.
  { key: "ny-action", title: "Export layouts", minute: 186, prompt: "WEB-44: ship the export layout the design lead picks.",
    steps: [rpc("follow.enroll", { goal: "WEB-44 Export layouts" }),
      rpc("follow.obligation", { title: "Get alice's pick of the export layout", status: "blocked", ask: "Share the layout preview with alice and tell me when they've picked; I read the choice from the page.", enable_follow_up: false }),
      msg("Both layouts are on the preview page; the export ships whichever alice picks."),
      rpc("follow.needs-you", { kind: "action", ask: "Still needed: alice's pick on the layout preview", context: "Both layouts are built. Share the preview with alice; once they pick, the export ships that layout." })] },
  { key: "ny-person", title: "Webhook retries", minute: 180, prompt: "APP-195: retry failed invoice webhooks with backoff.", flag: false,
    steps: [rpc("follow.enroll", { goal: "APP-195 Retry failed invoice webhooks" }),
      rpc("follow.register-pr", { repo: "example/app", number: 262, stack: "Webhook retries" }),
      msg("Retries with backoff are in #262.")] },
];

/**
 * scheduled-tasks only (a-scheduled-task-arrives-once-at-its-time): a workspace waiting on things Follow-up can't see,
 * each task with its own check-back time: one still to send, one sent and one that couldn't go (the start-up edit in
 * scheduledShots marks those two, as the worker would have).
 */
const SCHEDULED_STATES = [
  { key: "sc-registry", title: "Registry publish", minute: 178, prompt: "PKG-31: publish 1.4.0 and confirm the CDN serves it.", flag: false,
    steps: [rpc("follow.enroll", { goal: "PKG-31 Publish 1.4.0" }),
      rpc("follow.obligation", { title: "Recheck the CDN serves 1.4.0", status: "waiting", evidence: "Published 1.4.0 to the registry; the CDN usually lags 30-60 minutes.", trigger: { event: "at", inMinutes: 45 } }),
      rpc("follow.obligation", { title: "Tell the docs team 1.4.0 is out", status: "pending", trigger: { event: "at", inMinutes: 120 } }),
      rpc("follow.obligation", { title: "Rerun the smoke test on the mirror", status: "waiting", trigger: { event: "at", inMinutes: 240 } }),
      msg("1.4.0 is on the registry. I'll check the CDN at the scheduled time.")] },
];

/**
 * now-line only (the-line-takes-its-first-source): two running agents that stated what they're working on through
 * sync_workspace's milestone, one with its steps before and after ("2 of 4") and one without. The default set already
 * has the other two states: Invoice PDFs works on the repair Follow-up sent (after: "fix"), and Audit log export runs
 * without having stated anything.
 */
const NOW_LINE_STATES = [
  { key: "nl-steps", project: "app", title: "Charge retries", minute: 150, prompt: "APP-171: cap the gap between charge retries so a flaky gateway can't double-charge.", waitFor: "running",
    steps: [rpc("follow.enroll", { goal: "APP-171 Cap the retry gap" }),
      rpc("follow.sync", { summary: "Goal set; starting on the cap.", milestone: { now: "Capping the retry gap", done: ["Reading the gateway logs"], next: ["Shipping the fix", "Verifying in staging"] } }),
      think("Cap the gap at 45 s and test the boundary."), bash("pnpm test retry-policy", "pass 22"), { hold: true }] },
  { key: "nl-plain", project: "web", title: "Release train", minute: 155, prompt: "WEB-50: tag the beta and publish it.", waitFor: "running",
    steps: [rpc("follow.enroll", { goal: "WEB-50 Publish the beta" }), rpc("follow.sync", { summary: "Tagging the beta.", milestone: { now: "Releasing the beta" } }),
      bash("pnpm release --tag beta", "tagged v3.2.0-beta.1"), { hold: true }] },
];

/**
 * coordination-load only (invariant 886, the-main-agents-load-is-counted): a main agent whose area agents keep reporting
 * to it. The shot sends it 13 notes from its helper, so its line in the workspace view adds "N messages in the last hour
 * · 13 from agents" (the default threshold is 12). Fictional data only.
 */
const CL_STATES = [
  { key: "cl-main", project: "app", title: "acme-checkout-split", minute: 241, prompt: "ACME-610: split the checkout rework by area and land each part.",
    steps: [rpc("follow.enroll", { goal: "ACME-610 Checkout rework by area" }), msg("Started an agent per area; I'll merge their reports as they come in.")],
    helpers: [{ title: "Payment step", prompt: "Own the payment step of the checkout rework.", steps: [msg("On the payment step.")] }] },
];
/**
 * note-turns only (invariant 892, a-note-from-another-agent-is-its-own-turn): a main agent that gets three notes from
 * its area agent and answers each. Fictional data only.
 */
const NT_STATES = [
  { key: "nt-main", project: "app", title: "acme-search-relevance", minute: 243, prompt: "ACME-640: tune search relevance by area and land each part.",
    steps: [rpc("follow.enroll", { goal: "ACME-640 Search relevance by area" }), msg("Started an agent per area; I'll merge their reports as they come in.")],
    helpers: [{ title: "Ranking area", prompt: "Own ranking for the search relevance work.", steps: [msg("On ranking.")] }] },
];

/**
 * running-needs only (invariant 240, running-and-needs-you-are-separate): a workspace whose main agent's ask is open
 * while it and a second root agent run; a tracked workspace whose PR is ready to merge while its agent runs; an idle
 * Needs-you row; a plain Working row; and a Waiting row (signed off, its PR in review). Fictional data only.
 */
/**
 * Provider quota stops (`--only quota-wait`, invariant 494, a-quota-stop-waits): two agents whose turns a provider's
 * usage limit stopped, in each provider's own words (invented). Smart Session's usage file reads one Claude account at
 * 100%, so the Claude stop says when it resets and the Codex one "reset time unknown"; Smart Session isn't installed in
 * the harness, so each row's quiet line links its page. Neither is a Needs-you row.
 */
const QUOTA_STATES = [
  { key: "qw-claude", project: "app", title: "acme-loyalty", minute: 170, prompt: "ACME-702: give loyalty points for reviews, capped per month.", waitFor: "failed", flag: false,
    steps: [rpc("follow.enroll", { goal: "ACME-702 Loyalty points for reviews" }), bash("pnpm test loyalty/points", "pass 21"), { fail: "5-hour limit reached ∙ resets 1pm" }] },
  { key: "qw-codex", project: "web", title: "acme-wishlist", minute: 172, prompt: "ACME-705: share a wishlist by link, read-only.", waitFor: "failed", flag: false,
    steps: [rpc("follow.enroll", { goal: "ACME-705 Shared wishlists" }), bash("pnpm test wishlist/share", "pass 9"), { fail: "You've hit your usage limit. Upgrade your plan or try again in 3 hours 12 minutes." }] },
];

const RUNNING_NEEDS_STATES = [
  // Its turn ends with the review ask (the flag), then the second agent's message starts it again (runningNeedsShots).
  { key: "rn-busy", project: "app", title: "acme-refunds", minute: 150, prompt: "ACME-412: refund a single line of an invoice and record why.",
    // No tool step in this turn: an edit or command turn draws Follow-up's bookkeeping reminder, whose reply (no ask)
    // would replace the review brief, and a running agent outlives a finish that asked nothing.
    steps: [rpc("follow.enroll", { goal: "ACME-412 Line-item refunds" }),
      msg("Line-item refunds work behind a flag. The reason list needs your review before customers see it."),
      rpc("follow.needs-you", { kind: "review", ask: "Check the refund reason list before customers see it", context: "Seven reasons, from Damaged to Changed my mind; support asked for the list to stay short." })],
    helpers: [{ title: "Refund emails", prompt: "Write the refund confirmation email for line-item refunds.", waitFor: "running",
      steps: [think("One template, the refunded line and its reason at the top."), bash("pnpm test emails/refund", "pass 8"), { hold: true }] }] },
  { key: "rn-merge", project: "app", title: "acme-invoices", minute: 156, prompt: "ACME-418: partial refunds on split invoices, then backfill the old ones.", waitFor: "running", flag: false,
    steps: [rpc("follow.enroll", { goal: "ACME-418 Partial refunds on split invoices" }), rpc("follow.register-pr", { repo: "example/app", number: 377, stack: "Split invoices" }),
      think("#377 is approved; backfilling the 2025 invoices meanwhile."), bash("pnpm backfill:invoices --dry-run", "1,204 invoices to update"), { hold: true }] },
  { key: "rn-idle", project: "web", title: "acme-tax-rates", minute: 162, prompt: "ACME-425: show tax-inclusive prices for EU shoppers.",
    steps: [rpc("follow.enroll", { goal: "ACME-425 Tax-inclusive EU prices" }),
      ask("Rounding", "Round tax-inclusive prices per line or on the total?", ["Per line", "On the total"]),
      msg("Prices include VAT behind a flag. Q1 decides the rounding."),
      rpc("follow.needs-you", { kind: "decision", ask: "Pick how tax-inclusive prices round", questions: ["Q1"] })] },
  { key: "rn-working", project: "web", title: "acme-search", minute: 168, prompt: "ACME-429: typo-tolerant product search.", waitFor: "running", flag: false,
    steps: [rpc("follow.enroll", { goal: "ACME-429 Typo-tolerant search" }), think("Try edit distance 1 for short words, 2 past six letters."), bash("pnpm test search", "pass 41"), { hold: true }] },
  { key: "rn-waiting", project: "app", title: "acme-webhooks", minute: 174, prompt: "ACME-431: retry failed webhook deliveries with jitter.", after: "signoff",
    steps: [rpc("follow.enroll", { goal: "ACME-431 Webhook retries with jitter" }), rpc("follow.register-pr", { repo: "example/app", number: 383, stack: "Webhook retries" }),
      bash("pnpm test webhooks", "pass 19"), msg("Opened example/app#383; it waits on Ravi's review.")] },
];

/**
 * one-row only (invariant 279, one-row-per-workspace): the developer's 2026-12-06 screenshot, in fictional data. One
 * workspace whose main agent asked a question, then works on (its turn held open) while Auto-send queues a repair for
 * its PR's conflict behind that turn: before the fix Pinned showed it twice (a Sending row and a Needs-you row). A
 * second, plain workspace is pinned too, so Pinned has a neighbour.
 */
/**
 * report-local only (invariants 470 and 471, docs/report-issue.md#reports-to-a-workspace): the workspace Follow-up's
 * reports go to (idle, so a report's task waits for Send with Auto-send off) and the agent that reports. Invented names.
 */
const RL_STATES = [
  { key: "rl-dest", project: "app", title: "acme-follow-up-fixes", minute: 150, prompt: "Fix the Follow-up bugs that get reported here.", flag: false,
    steps: [rpc("follow.enroll", { goal: "Fix reported Follow-up bugs" }), msg("Ready. Reported bugs will show up as tasks here.")] },
  { key: "rl-reporter", project: "web", title: "acme-gust-alerts", minute: 156, prompt: "ACME-618: alert when gusts pass the safe limit.", flag: false,
    steps: [rpc("follow.enroll", { goal: "ACME-618 Gust alerts" }), bash("pnpm test alerts", "pass 9"), msg("Gust alerts work; thresholds are per kite size.")] },
];
const ONE_ROW_STATES = [
  { key: "or-kite", project: "app", title: "acme-kite-telemetry", minute: 150, prompt: "ACME-602: sample kite telemetry at the edge before upload.", waitFor: "running", flag: false,
    steps: [rpc("follow.enroll", { goal: "ACME-602 Edge sampling for kite telemetry" }), rpc("follow.register-pr", { repo: "example/app", number: 612, stack: "Kite telemetry" }),
      ask("Sampling rate", "Sample the beta at 1 in 10 or 1 in 50?", ["1 in 10", "1 in 50"]),
      think("Q1 decides the rate; the buffer works either way."), bash("pnpm test telemetry/buffer", "pass 23"), { hold: true }] },
  { key: "or-plain", project: "web", title: "acme-wind-alerts", minute: 156, prompt: "ACME-608: alert when gusts pass the safe limit.", waitFor: "running", flag: false,
    steps: [rpc("follow.enroll", { goal: "ACME-608 Gust alerts" }), think("Thresholds per kite size."), bash("pnpm test alerts", "pass 9"), { hold: true }] },
];

/**
 * restack-waiting only (invariant 463, a-held-send-says-since-when): every name and number invented (acme/app #41-#45).
 * acme-search-filters' main agent works (its turn held open) when #41 merges, so #42's restack waits for that turn
 * (the muted Waiting badge). With Repairs at once at 1, acme-invoices' conflict fix goes out and its agent keeps working
 * on it, so acme-gift-cards' conflict fix waits for a free turn (the amber badge).
 */
const RESTACK_WAIT_STATES = [
  { key: "rw-stack", project: "app", title: "acme-search-filters", minute: 150, prompt: "ACME-701: filter search results by brand, price and rating.", waitFor: "running", flag: false,
    steps: [rpc("follow.enroll", { goal: "ACME-701 Search filters" }),
      rpc("follow.register-pr", { repo: "acme/app", number: 41, stack: "Search filters" }),
      rpc("follow.register-pr", { repo: "acme/app", number: 42, stack: "Search filters", parentNumber: 41 }),
      rpc("follow.register-pr", { repo: "acme/app", number: 43, stack: "Search filters", parentNumber: 42 }),
      think("Chips next: one per active filter, tap to clear."), bash("pnpm test search/chips", "pass 14"), { hold: true }] },
  { key: "rw-holder", project: "app", title: "acme-invoices", minute: 152, prompt: "ACME-705: send invoice PDFs in the customer's language.", flag: false,
    steps: [rpc("follow.enroll", { goal: "ACME-705 Localized invoice PDFs" }), rpc("follow.register-pr", { repo: "acme/app", number: 44, stack: "Invoice PDFs" }), msg("Opened acme/app#44.")] },
  { key: "rw-conflict", project: "app", title: "acme-gift-cards", minute: 154, prompt: "ACME-709: accept gift cards at checkout.", flag: false,
    steps: [rpc("follow.enroll", { goal: "ACME-709 Gift cards at checkout" }), rpc("follow.register-pr", { repo: "acme/app", number: 45, stack: "Gift cards" }), msg("Opened acme/app#45.")] },
];

/**
 * read-pill only (invariant 34, row-chips-never-cover-the-time): a workspace whose news is a merged PR and an update,
 * both under long titles and pinned to the top of Home, beside an update in Updates and an ask in Needs you. Before the fix the pinned
 * row's Read pill was drawn over its time ("+1", then Read over "2m", 2026-12-06). Every name and number is invented.
 */
const READ_PILL_STATES = [
  { key: "rp-merged", project: "app", title: "acme-warehouse-order-export-nightly", minute: 160, prompt: "ACME-688: export the day's orders to every warehouse nightly.", flag: false,
    steps: [rpc("follow.enroll", { goal: "ACME-688 Nightly order export to every warehouse" }), rpc("follow.register-pr", { repo: "example/app", number: 761, stack: "Order export" }),
      msg("#761 is merged; every warehouse gets the day's orders at 01:30.")] },
  { key: "rp-done", project: "web", title: "acme-product-reviews-moderation-queue", minute: 164, prompt: "ACME-690: hold product reviews with links for moderation.", flag: false,
    steps: [rpc("follow.enroll", { goal: "ACME-690 Review moderation queue" }), bash("pnpm test reviews", "pass 16"),
      msg("Reviews with links wait in a moderation queue; the rest publish at once.")] },
  { key: "rp-done-2", project: "web", title: "acme-abandoned-cart-reminder-emails", minute: 166, prompt: "ACME-691: remind shoppers about carts left for a day.", flag: false,
    steps: [rpc("follow.enroll", { goal: "ACME-691 Abandoned cart reminders" }), bash("pnpm test carts", "pass 11"),
      msg("Shoppers get one reminder a day after they leave a cart, never twice.")] },
  { key: "rp-ask", project: "app", title: "acme-shipping-zones", minute: 168, prompt: "ACME-692: shipping zones for the islands.",
    steps: [rpc("follow.enroll", { goal: "ACME-692 Island shipping zones" }),
      ask("Island surcharge", "Charge the island surcharge per order or per parcel?", ["Per order", "Per parcel"]),
      msg("Island zones are in behind a flag. Q1 decides the surcharge."),
      rpc("follow.needs-you", { kind: "decision", ask: "Pick how the island surcharge is charged", questions: ["Q1"] })] },
];

/**
 * question-number only (invariant 274, a-question-number-stays-quiet): one workspace with a long question title (it
 * wraps where rows have room, and clamps to one line in Catch up's rail and the view's index) and a short one, and a
 * second workspace with one short question. qnShots adds a turn whose ask_question calls draw the chat's question
 * cards. Every name, number and title is invented.
 */
const QN_LONG = "Should declined gift-card refunds go back to the original card, or become store credit the shopper spends next time?";
const QN_SHORT = "Say refunded or returned in the email subject?";
const QN_STATES = [
  { key: "qn-long", project: "app", title: "acme-gift-card-refunds", minute: 182, prompt: "ACME-517: refund declined gift-card orders automatically.",
    steps: [rpc("follow.enroll", { goal: "ACME-517 Automatic refunds for declined gift-card orders" }),
      rpc("follow.ask-question", { title: QN_LONG, question: "About 30 gift-card orders a week are declined after the card was charged. Today support refunds each by hand within two days.",
        options: [{ letter: "A", label: "Back to the original card", consequence: "Takes 5 to 7 days to show; no new balance to track" }, { letter: "B", label: "Store credit", consequence: "Instant; shoppers who never come back lose it" }], recommend: "A" }),
      ask(QN_SHORT, "The subject line of the refund email: \"Your order was refunded\" or \"Your payment was returned\"?", ["Refunded", "Returned"]),
      msg("Refunds run behind a flag. Q1 and Q2 decide what shoppers get and what the email says.")] },
  { key: "qn-short", project: "web", title: "acme-loyalty-points", minute: 188, prompt: "ACME-523: expire unused loyalty points after a year.",
    steps: [rpc("follow.enroll", { goal: "ACME-523 Expire loyalty points after a year" }),
      ask("Warn 30 or 7 days before points expire?", "Shoppers get one email before their points expire. How early?", ["30 days", "7 days"]),
      msg("Expiry runs nightly behind a flag. Q1 decides the warning email.")] },
];

/**
 * needs-you-rows only (invariant 249, one-ask-reads-the-same-everywhere; PR #498's seven items): an ask naming its own
 * PR (#461) beside that PR's chip; a question in the ops project, which Display's Project filter (app and web) hides; a
 * merged PR whose Done check is asked again (needsYouRowsShots); six workspaces whose conflicts predate Auto-send (the
 * fresh-install backlog); a decision brief over Q1 beside Q2; a review ask beside a conflict repair, and another
 * agent's note in the chat; an approved PR under a running agent; an open Action brief. Every name and number is invented.
 */
const NEEDS_YOU_ROWS_BACKLOG = [["acme-cart-cleanup", "Archive old carts nightly", 471], ["acme-plan-names", "Rename the plan tiers", 472], ["acme-shipping-quotes", "Cache shipping quotes", 473],
  ["acme-gift-cards", "Gift card balance page", 474], ["acme-order-notes", "Order notes in the admin", 475], ["acme-bulk-prices", "Bulk price edits", 476]];
const NEEDS_YOU_ROWS_STATES = [
  { key: "nr-chip", project: "app", title: "acme-payment-reminders", minute: 200, prompt: "ACME-510: remind customers three days before an invoice is due.",
    steps: [rpc("follow.enroll", { goal: "ACME-510 Payment reminders" }), rpc("follow.register-pr", { repo: "example/app", number: 461, stack: "Payment reminders" }),
      ask("Ship #461 now or wait for the reminder fix?", "Ship #461 now or wait for the reminder fix? The fix moves the send time to the customer's morning.", ["Ship #461 now", "Wait for the fix"]),
      msg("#461 is in review. Q1 decides whether it ships before the send-time fix.")] },
  { key: "nr-bg", project: "ops", title: "acme-nightly-export", minute: 203, prompt: "Run the nightly order export and tell me if anything needs a call.",
    steps: [rpc("follow.enroll", { goal: "Nightly order export" }), ask("Export window", "Run the nightly export at 02:00 or 04:00 UTC?", ["02:00 UTC", "04:00 UTC"]), msg("The export is ready; Q1 picks its window.")] },
  { key: "nr-finish", project: "app", title: "acme-coupon-expiry", minute: 206, prompt: "ACME-514: expire unused coupon codes after 90 days.", flag: false,
    steps: [rpc("follow.enroll", { goal: "ACME-514 Expire unused coupons" }), rpc("follow.register-pr", { repo: "example/app", number: 462, stack: "Coupon expiry" }),
      msg("#462 is merged; unused codes now expire after 90 days.")] },
  ...NEEDS_YOU_ROWS_BACKLOG.map(([title, goal, number], i) => ({ key: `nr-bl-${i + 1}`, project: i % 2 ? "web" : "app", title, minute: 209 + i * 2, prompt: `${goal}.`, after: "signoff", flag: false,
    steps: [rpc("follow.enroll", { goal }), rpc("follow.register-pr", { repo: "example/app", number, stack: goal }), msg(`Opened #${number}.`)] })),
  { key: "nr-decision", project: "web", title: "acme-shipping-rules", minute: 224, prompt: "ACME-518: free shipping rules per region.",
    steps: [rpc("follow.enroll", { goal: "ACME-518 Free shipping by region" }),
      ask("Free shipping threshold", "Free shipping from 50 EUR in every EU country, or per country?", ["One EU threshold", "Per country"]),
      ask("Islands", "Do the Canary Islands get free shipping?", ["Yes", "No"]),
      msg("Rules are in behind a flag. Q1 sets the threshold; Q2 is the islands."),
      rpc("follow.needs-you", { kind: "decision", ask: "Pick the free shipping threshold", questions: ["Q1"] })] },
  { key: "nr-review", project: "app", title: "acme-invoice-pdf", minute: 228, prompt: "ACME-522: render invoice PDFs with the new letterhead.",
    steps: [rpc("follow.enroll", { goal: "ACME-522 Invoice PDF letterhead" }), rpc("follow.register-pr", { repo: "example/app", number: 477, stack: "Invoice letterhead" }),
      msg("#477 renders the new letterhead. A sample PDF is in the PR."),
      rpc("follow.needs-you", { kind: "review", ask: "Check the letterhead on a sample invoice PDF", context: "Logo top left, the address block under it; finance asked for the VAT number in the footer." })],
    helpers: [{ title: "Letterhead assets", prompt: "Export the new logo as SVG and PNG for the invoice PDF.", steps: [bash("pnpm assets:export logo", "logo.svg, logo@2x.png"), msg("Logo files exported.")] }] },
  { key: "nr-merge", project: "web", title: "acme-split-shipments", minute: 232, prompt: "ACME-526: split shipments across warehouses, then backfill open orders.", waitFor: "running", flag: false,
    steps: [rpc("follow.enroll", { goal: "ACME-526 Split shipments" }), rpc("follow.register-pr", { repo: "example/app", number: 478, stack: "Split shipments" }),
      think("#478 is approved; backfilling open orders meanwhile."), bash("pnpm backfill:shipments --dry-run", "318 orders to split"), { hold: true }] },
  { key: "nr-action", project: "app", title: "acme-reminder-emails", minute: 236, prompt: "ACME-530: the reminder email schedule.",
    steps: [rpc("follow.enroll", { goal: "ACME-530 Reminder email schedule" }), rpc("follow.register-pr", { repo: "example/app", number: 479, stack: "Reminder schedule" }),
      msg("#479 moves reminders to 09:00 in the customer's time zone."),
      rpc("follow.needs-you", { kind: "action", ask: "Check the reminder emails in production after #479", context: "Send yourself a test reminder from the admin once #479 deploys; it should arrive at 09:00 your time." })] },
  // An approved, green PR and an Action that names it, the main agent's turn over: Merge, Ready to finish and the Action.
  { key: "nr-trial", project: "app", title: "Trial pauses", minute: 240, prompt: "APP-254: pause a trial when its card is declined instead of cancelling it.",
    steps: [rpc("follow.enroll", { goal: "APP-254 Trial pauses" }), rpc("follow.register-pr", { repo: "example/app", number: 341, stack: "Trial pauses" }),
      msg("Opened example/app#341; Ravi approved it and checks are green."),
      rpc("follow.needs-you", { kind: "action", ask: "Merge #341 so declined trials pause from tomorrow", links: [{ label: "PR", pr: "example/app#341" }] })] },

];

/**
 * done-check only (invariant 291, a-done-check-is-never-a-send): a finished workspace, its one PR merged and Auto-send on,
 * whose Done check waits on the developer; doneCheckShots closes its main agent (a daemon restart, as Paseo's idle
 * cleanup does) and renders the new view's index and reader. Every name and number is invented.
 */
const DONE_CHECK_STATES = [
  { key: "dc-finished", project: "app", title: "acme-loyalty-giftcards", minute: 244, prompt: "ACME-534: earn loyalty points on gift card orders.", flag: false,
    steps: [rpc("follow.enroll", { goal: "ACME-534 Loyalty points on gift cards" }), rpc("follow.register-pr", { repo: "example/app", number: 482, stack: "Loyalty points" }),
      msg("#482 is merged; gift card orders now earn loyalty points.")] },
];

/**
 * activity-filter only (Display's Active filter, invariant 294): 30 invented workspaces, 8 active this week (2
 * working), 22 older (9 to 40 days): 2 old ones asking a question, 1 old pinned one. Every age is real: each workspace
 * is seeded at the daemon clock that many hours before the shot's now (`AF_NOW_MIN`, where its pages freeze the
 * browser's clock), oldest first, since the harness clock only moves forward. Every name and number is invented.
 */
const AF_RECENT = [
  ["acme-checkout-retry", "app", 0.3, "run"], ["acme-stock-alerts", "ops", 1.5, "run"], ["acme-promo-banner", "web", 4, null], ["acme-order-search", "app", 11, null],
  ["acme-sitemap-refresh", "web", 26, null], ["acme-refund-audit", "app", 50, null], ["acme-queue-metrics", "ops", 97, null], ["acme-cookie-consent", "web", 150, null],
];
const AF_OLD = [
  ["acme-address-lookup", "app", 9], ["acme-image-cdn", "web", 10], ["acme-backup-rotation", "ops", 11], ["acme-wishlist-share", "web", 13], ["acme-invoice-numbers", "app", 14],
  ["acme-font-subset", "web", 15], ["acme-log-retention", "ops", 16], ["acme-guest-checkout", "app", 17], ["acme-product-reviews", "web", 18], ["acme-currency-rounding", "app", 19],
  ["acme-dns-records", "ops", 21], ["acme-footer-links", "web", 22], ["acme-tax-exemptions", "app", 24], ["acme-alt-text", "web", 26], ["acme-cron-cleanup", "ops", 28],
  ["acme-coupon-stacking", "app", 31], ["acme-dark-emails", "web", 34], ["acme-cert-renewal", "ops", 37], ["acme-legacy-carts", "app", 40],
];
const AF_ASK = [["acme-return-labels", "app", 12, "Print return labels in the parcel or by email?", ["In the parcel", "By email"]], ["acme-staging-db", "ops", 20, "Shrink the staging database to 20 GB or keep 80 GB?", ["Shrink to 20 GB", "Keep 80 GB"]]];
const AF_PINNED = ["acme-payments-runbook", "ops", 25];
/** The shot's now, in minutes after BASE: 41 days on from VIEW, so the oldest workspace is seeded forward of the clock's start. */
const AF_NOW_MIN = Math.round(VIEW / 60_000) + 41 * 1440;
const afGoal = t => t.replace(/^acme-/, "").replace(/-/g, " ").replace(/^./, c => c.toUpperCase());
const afStates = (extra = []) => [
  ...AF_OLD.map(([title, project, days]) => ({ title, project, hours: days * 24, kind: "quiet" })),
  ...extra.map(([title, project, days]) => ({ title, project, hours: days * 24, kind: "quiet" })),
  ...AF_ASK.map(([title, project, days, q, opts]) => ({ title, project, hours: days * 24, kind: "ask", q, opts })),
  { title: AF_PINNED[0], project: AF_PINNED[1], hours: AF_PINNED[2] * 24, kind: "pinned" },
  ...AF_RECENT.map(([title, project, hours, run]) => ({ title, project, hours, kind: run ? "run" : "quiet" })),
].sort((a, b) => b.hours - a.hours).map((w, i) => {
  const goal = afGoal(w.title);
  // Its turn ends a couple of minutes after it starts, so the row reads its age.
  const base = { key: `af-${i + 1}`, project: w.project, title: w.title, minute: Math.round(AF_NOW_MIN - w.hours * 60) - 2, prompt: `${goal}.`, afKind: w.kind };
  if (w.kind === "ask") return { ...base, steps: [rpc("follow.enroll", { goal }), ask(w.q, w.q, w.opts), msg(`${goal} is ready behind a flag; Q1 decides the rest.`)] };
  if (w.kind === "run") return { ...base, waitFor: "running", flag: false, steps: [rpc("follow.enroll", { goal }), think(`${goal}: reproduce first.`), bash("pnpm test", "pass 42"), { hold: true }] };
  return { ...base, after: "signoff", steps: [rpc("follow.enroll", { goal }), msg(`${goal} is done for now.`)] };
});
const AF_STATES = afStates();
/**
 * sidebar-locate only (where am I, the-current-row-is-always-drawn): activity-filter's 30 workspaces plus 10 more quiet
 * ones, 40 in all across app, web and ops. Every name and number is invented.
 */
const SL_EXTRA = [
  ["acme-label-printer", "ops", 2.5], ["acme-gift-wrap", "web", 3], ["acme-sku-import", "app", 3.5], ["acme-rate-limits", "ops", 4.5], ["acme-email-digest", "web", 5],
  ["acme-order-notes", "app", 5.5], ["acme-pager-rota", "ops", 6.5], ["acme-size-guide", "web", 8], ["acme-bulk-refunds", "app", 23], ["acme-cdn-purge", "ops", 33],
];
const SL_STATES = afStates(SL_EXTRA);

/**
 * attention only (invariant 262, another-plugin-s-ask-is-one-needs-you-row): two tracked workspaces; three invented
 * plugins (disk-watch, ram-watch, resume-guard) send what they need the developer for through follow.attention-set in
 * attentionShots. Every name and number is invented.
 */
const ATTENTION_STATES = [
  { key: "at-images", project: "app", title: "acme-image-resizer", minute: 250, prompt: "ACME-540: resize product images on upload.",
    steps: [rpc("follow.enroll", { goal: "ACME-540 Resize images on upload" }), msg("Resizing runs on upload now; the cache fills /data quickly in the backfill.")] },
  { key: "at-search", project: "app", title: "acme-search-index", minute: 252, prompt: "ACME-544: rebuild the product search index nightly.",
    steps: [rpc("follow.enroll", { goal: "ACME-544 Nightly search index" }), ask("Index window", "Rebuild the index at 01:00 or 03:00 UTC?", ["01:00 UTC", "03:00 UTC"]), msg("The rebuild works; Q1 picks its window.")] },
];

/**
 * approvals only (invariant 310, outside-code-waits-for-the-developer): one tracked workspace whose main agent asks to
 * set up Send to Paseo; approvalShots plans and confirms set_up_send_to_paseo as that agent, so the request waits in
 * Needs you with Approve and Decline. Every name is invented.
 */
const APPROVAL_STATES = [
  { key: "ap-checkout", project: "app", title: "acme-checkout-retry", minute: 255, prompt: "ACME-552: retry failed card payments once before showing an error.",
    steps: [rpc("follow.enroll", { goal: "ACME-552 Retry failed payments" }), msg("The retry is in and the tests pass. The developer asked me to set up Send to Paseo for the PR.")] },
];

/**
 * stale-rows only (invariant 290, a-delta-feed-heals-itself): one tracked workspace whose main agent had two deferred
 * messages fail. The harness sends what Defer sends (follow.attention-set, source paseo-defer) in staleRowsShots. Every
 * name, message and time is invented.
 */
const STALE_ROWS_STATES = [
  { key: "sr-orders", project: "app", title: "acme-order-sync", minute: 260, prompt: "ACME-610: sync orders to the warehouse every 5 minutes.",
    steps: [rpc("follow.enroll", { goal: "ACME-610 Order sync" }), msg("The sync runs every 5 minutes now; two reminders I deferred to myself didn't go out.")] },
];

/**
 * updates only (the updates-vs-needs-you design, renders of proto/updates' directions): one workspace per item kind the
 * design sorts into needs (decisions, an action) or updates (a declared Done, a turn with no ask, an answer to the
 * developer's own question, a merged PR), plus a failed turn. Every name and number is invented.
 */
const UPDATES_STATES = [
  { key: "up-decision", project: "web", title: "acme-tax-display", minute: 300, prompt: "ACME-601: show prices with tax for shoppers in Norway and Switzerland.",
    steps: [rpc("follow.enroll", { goal: "ACME-601 Tax-inclusive prices outside the EU" }),
      ask("Price rounding", "Round tax-inclusive prices to whole kroner and francs, or keep two decimals?", ["Whole units", "Two decimals"]),
      msg("Prices include VAT for NO and CH behind a flag. Q1 decides the rounding."),
      rpc("follow.needs-you", { kind: "decision", ask: "Pick how NO and CH prices round", questions: ["Q1"] })] },
  { key: "up-decision-2", project: "app", title: "acme-loyalty-points", minute: 303, prompt: "ACME-604: give loyalty points on every order.",
    steps: [rpc("follow.enroll", { goal: "ACME-604 Loyalty points" }),
      ask("Points on discounts", "Earn points on the price before or after a coupon?", ["Before the coupon", "After the coupon"]),
      msg("Points post when an order ships. Q1 decides whether coupons reduce them."),
      rpc("follow.needs-you", { kind: "decision", ask: "Pick whether coupons reduce loyalty points", questions: ["Q1"] })] },
  { key: "up-action", project: "app", title: "acme-sso-cert", minute: 306, prompt: "ACME-607: rotate the SAML signing certificate before it expires on Friday.",
    // No tool step in the action and done turns: a command turn draws Follow-up's bookkeeping reminder, whose reply (no
    // ask) would replace the agent's own needs_you (as in RUNNING_NEEDS_STATES).
    steps: [rpc("follow.enroll", { goal: "ACME-607 Rotate the SAML certificate" }),
      msg("The new certificate is generated and staged. Only an admin can upload it to the identity provider."),
      rpc("follow.needs-you", { kind: "action", ask: "Upload new-saml.pem in the identity provider's admin", context: "Settings → SAML → Signing certificate. The old one expires Friday at 18:00 UTC; logins break after that." })] },
  { key: "up-done", project: "web", title: "acme-sitemap", minute: 309, prompt: "ACME-609: regenerate the sitemap nightly so new products show up in search.", flag: false,
    steps: [rpc("follow.enroll", { goal: "ACME-609 Nightly sitemap" }), think("A cron job after the catalog import, then ping the search engines."),
      msg("The sitemap rebuilds at 03:00 after the catalog import and lists all 312 product pages."),
      rpc("follow.needs-you", { kind: "done", ask: "Nothing needed. The sitemap rebuilds nightly at 03:00 and lists all 312 product pages." })] },
  { key: "up-noask", project: "app", title: "acme-image-cdn", minute: 312, prompt: "ACME-611: serve product images in WebP from the CDN.",
    steps: [rpc("follow.enroll", { goal: "ACME-611 WebP product images" }), bash("pnpm test images", "pass 27"),
      msg("Product images now come from the CDN as WebP, with JPEG for old browsers. Pages load about 40% lighter.")] },
  // Signed off after its turn; updatesShots then asks it a question (follow.context-ask) that it answers with context_reply.
  { key: "up-answer", project: "web", title: "acme-checkout-copy", minute: 315, prompt: "ACME-614: rewrite the checkout error messages in plain words.", after: "signoff", flag: false,
    steps: [rpc("follow.enroll", { goal: "ACME-614 Plain checkout errors" }), msg("All 18 checkout errors are rewritten and translated."),
      rpc("follow.needs-you", { kind: "done", ask: "Nothing needed. The 18 checkout errors read in plain words in all four languages." })] },
  // The FYI: its registered PR is merged (as needs-you-rows' acme-coupon-expiry #462).
  { key: "up-fyi", project: "app", title: "acme-order-export", minute: 318, prompt: "ACME-612: export the day's orders to the warehouse every night.", flag: false,
    steps: [rpc("follow.enroll", { goal: "ACME-612 Nightly order export" }), rpc("follow.register-pr", { repo: "example/app", number: 641, stack: "Order export" }),
      msg("#641 is merged; the warehouse gets the day's orders at 01:00.")] },
    // The error: the turn fails (a step that throws ends the fixture turn as failed, with that error).
  { key: "up-error", project: "web", title: "acme-search-index", minute: 321, prompt: "ACME-616: rebuild the search index with the new synonyms list.", waitFor: "failed",
    steps: [rpc("follow.enroll", { goal: "ACME-616 Search synonyms" }), bash("pnpm search:reindex --synonyms", "indexing 4,120 products…"),
      rpc("acme.search-reindex", {})] },
];

/**
 * The volume scenario (updates round 4): with the Home fixture's image-cdn, checkout-copy and order-export, 12 updates
 * across 12 workspaces: 9 turns that end with no ask, 2 unread answers, 1 merge. In the "ops" and "docs" projects, so
 * the plain Home and sidebar shots (Display's Project filter: app and web) keep the original fixture.
 */
const VOL_NOASK = [
  ["ops", "acme-cart-badge", "ACME-631: show the item count on the cart icon.", "The cart icon shows the item count and updates without a reload."],
  ["ops", "acme-promo-banner", "ACME-632: a dismissible promo banner on the home page.", "The promo banner shows on the home page and stays closed once dismissed."],
  ["ops", "acme-size-guide", "ACME-633: a size guide on clothing pages.", "Clothing pages link a size guide in a sheet, in cm and inches."],
  ["ops", "acme-wishlist-share", "ACME-634: share a wishlist by link.", "A wishlist has a share link; the shared page is read-only."],
  ["docs", "acme-api-errors", "ACME-635: document the public API's error codes.", "All 41 API error codes are documented with an example each."],
  ["docs", "acme-changelog-feed", "ACME-636: an RSS feed for the changelog.", "The changelog has an RSS feed at /changelog.xml."],
  ["docs", "acme-faq-search", "ACME-637: search in the help center FAQ.", "The FAQ has a search box that matches questions and answers."],
  ["docs", "acme-dark-docs", "ACME-638: a dark theme for the docs site.", "The docs site follows the system theme, with a toggle in the header."],
];
const UPDATES_VOLUME = [
  ...VOL_NOASK.map(([project, title, prompt, said], i) => ({ key: `vol-noask-${i + 1}`, project, title, minute: 350 + i, prompt,
    steps: [rpc("follow.enroll", { goal: prompt.replace(/:.*/, "") + " " + title.replace("acme-", "").replace(/-/g, " ") }), bash("pnpm test", "pass 14"), msg(said)] })),
  // The second unread answer, asked and answered in updatesShots as acme-checkout-copy's is.
  { key: "vol-answer", project: "ops", title: "acme-gift-cards", minute: 359, prompt: "ACME-639: sell digital gift cards.", after: "signoff", flag: false,
    steps: [rpc("follow.enroll", { goal: "ACME-639 Digital gift cards" }), msg("Gift cards sell in 25, 50 and 100 EUR and arrive by email."),
      rpc("follow.needs-you", { kind: "done", ask: "Nothing needed. Gift cards sell in three amounts and arrive by email." })] },
];

/**
 * The overview scenarios (updates addendum 2: the overview in every shape), one workspace each, in the "lab" project so
 * Home and the sidebar shots (Display's Project filter: app and web) keep the original fixture. Every name and number
 * is invented. Each workspace's turn ends with a declared Done that is signed off (`after: "signoff"`), unless the
 * scenario is about what needs the developer or what just finished.
 */
const SC_GOAL_LONG = "ACME-655 Move order history to the new read replica. Customers see their last 200 orders in under a second, support searches every order by email or order number, and the nightly finance export reads from the replica instead of the primary. Keep the old endpoint working for the mobile app until version 4.12 is the minimum, then remove it and the two cron jobs that warm its cache every morning before the Monday traffic peak.".slice(0, 350);
const SC_BUSY_PRS = [
  ...["before checkout", "after payment", "order split", "refunds", "payout ledger", "product sync", "tax lines", "shipping quotes", "webhooks", "seller search"]
    .map((what, i) => [801 + i, `Seller hook: ${what}`, { repo: "acme/storefront-upstream", stack: "Upstream seller hooks", reviewers: ["kofi"], checks: [] }]),
  ...["Seller support inbox", "Seller ratings on product pages", "Seller payout statements", "Seller tax forms", "Seller vacation mode", "Seller return rules", "Seller shipping profiles", "Seller bulk upload", "Seller product badges"]
    .map((title, i) => [811 + i, title, { stack: "Seller tools" }]),
  [820, "Seller dashboard skeleton", { draft: true, stack: "Seller dashboard", checks: [running("test"), ok("lint")] }],
  [821, "Seller analytics page", { draft: true, stack: "Seller dashboard", base: "branch-820", checks: [running("test"), ok("lint")] }],
  [822, "Seller onboarding emails", { draft: true, stack: "Seller emails", checks: [ok("test"), ok("lint")] }],
  [823, "Split cart by seller", { conflict: true, stack: "Split cart" }],
  [824, "One checkout across sellers", { conflict: true, stack: "Split cart", base: "branch-823" }],
  [825, "Weekly seller payouts", { approved: true, reviewed: ["ravi"], reviewers: [], stack: "Payouts" }],
  [826, "Seller sign-up form", { state: "MERGED", mergedAt: "2026-03-04T06:10:00Z", reviewers: [], stack: "Sign-up" }],
  [827, "Product listings for sellers", { state: "MERGED", mergedAt: "2026-03-03T22:40:00Z", reviewers: [], stack: "Sign-up" }],
  [828, "Seller terms page", { state: "MERGED", mergedAt: "2026-03-02T10:00:00Z", reviewers: [], stack: "Sign-up" }],
];
const SC_AREAS = ["sign-up", "listings", "payouts", "refunds", "tax forms", "shipping", "search", "ratings", "support", "analytics"];
const SC_TASKS = Array.from({ length: 40 }, (_, i) => {
  const verb = ["Write tests for", "Document", "Load-test", "Translate", "Review copy for"][i % 5]; const area = SC_AREAS[Math.floor(i / 4) % SC_AREAS.length];
  const title = `${verb} seller ${area} (${i + 1})`;
  return i % 4 === 3 ? rpc("follow.obligation", { title, status: "waiting", afterPrs: [`example/app#${811 + (i % 9)}`], new: true }) : rpc("follow.obligation", { title, status: "pending", new: true });
});
const SC_RESOURCES = (n, slug) => [
  ["https://claude.ai/artifact/acme-" + slug + "-plan", "Rollout plan"], ["https://docs.acme.dev/" + slug + "/data-model", "Data model"], ["https://claude.ai/artifact/acme-" + slug + "-flows", "User flows, drawn"],
  ["https://docs.acme.dev/" + slug + "/api", "API reference"], ["https://claude.ai/artifact/acme-" + slug + "-pricing", "Fee table"], ["https://docs.acme.dev/" + slug + "/support", "Support runbook"], ["https://claude.ai/artifact/acme-" + slug + "-launch", "Launch checklist"],
].slice(0, n).map(([ref, title]) => rpc("follow.link-item", { ref, title, why: "Reference for this work" }));
const SC_LINKS = Array.from({ length: 40 }, (_, i) => i % 2
  ? rpc("follow.link-item", { ref: `https://github.com/acme/storefront/issues/${3100 + i}`, title: `Seller ${SC_AREAS[i % SC_AREAS.length]}: issue ${3100 + i}` })
  : rpc("follow.link-item", { ref: `https://example.com/acme/issues/ACME-${700 + i}`, title: `ACME-${700 + i} · Seller ${SC_AREAS[i % SC_AREAS.length]}` }));
const scDone = words => rpc("follow.needs-you", { kind: "done", ask: `Nothing needed. ${words}` });
const UPDATES_SCENARIOS = [
  { key: "sc-empty", project: "lab", title: "acme-search-speed", minute: 330, prompt: "ACME-650: make product search faster.", after: "signoff", scenario: "empty",
    steps: [rpc("follow.enroll", { goal: "ACME-650 Faster product search" }), msg("Looking into it."), scDone("Read the search code; nothing to report yet.")] },
  { key: "sc-empty-long", project: "lab", title: "acme-order-history", minute: 332, prompt: "ACME-655: order history from the read replica.", after: "signoff", scenario: "empty-long",
    steps: [rpc("follow.enroll", { goal: SC_GOAL_LONG }), msg("Reading the order history endpoint."), scDone("Read the endpoint; nothing to report yet.")] },
  { key: "sc-quiet", project: "lab", title: "acme-gift-wrap", minute: 334, prompt: "ACME-662: gift wrap at checkout.", after: "signoff", scenario: "quiet", spec: ["https://docs.acme.dev/checkout/gift-wrap-spec", "Gift wrap spec"],
    steps: [rpc("follow.enroll", { goal: "ACME-662 Gift wrap at checkout" }),
      ...[841, 842, 840].map(number => rpc("follow.register-pr", { repo: "example/app", number, stack: "Gift wrap" })),
      msg("#840 adds the gift wrap option; it waits on Ravi's review."), scDone("#840 is in review with Ravi.")] },
  { key: "sc-busy", project: "lab", title: "acme-marketplace", minute: 336, prompt: "ACME-620: open the storefront to third-party sellers.", after: "signoff", scenario: "busy", spec: ["https://docs.acme.dev/marketplace/spec", "Marketplace spec"],
    steps: [rpc("follow.enroll", { goal: "ACME-620 Third-party sellers on the storefront. Sellers sign up, list products and get paid out weekly; buyers see one cart and one checkout across sellers. The upstream storefront needs the seller hooks first, and its maintainers merge those. Launch with ten pilot sellers before opening sign-ups." }),
      ...SC_BUSY_PRS.map(([number, , extra]) => rpc("follow.register-pr", { repo: extra.repo ?? "example/app", number, stack: extra.stack })),
      ...SC_TASKS, ...SC_RESOURCES(7, "marketplace"), ...SC_LINKS,
      rpc("follow.show", { id: "payout-schedule", title: "Payout schedule", blocks: [{ type: "text", md: "Payouts run every Monday at 06:00 UTC; sellers below 25 EUR roll over to the next week." }] }),
      rpc("follow.show", { id: "pilot-sellers", title: "Pilot sellers", blocks: [{ type: "text", md: "Ten pilot sellers: four apparel, three home goods, two books, one electronics." }] }),
      rpc("follow.show", { id: "fee-table", title: "Marketplace fees", blocks: [{ type: "text", md: "8% per order, 5% above 10,000 EUR a month; no listing fee." }] }),
      rpc("follow.sync", { summary: "Payouts approved; ten upstream hook PRs wait on the storefront maintainers.", milestone: { now: "Seller payouts", done: ["Seller sign-up", "Product listings", "Split cart"], next: ["Pilot with ten sellers", "Open sign-ups"] } }),
      msg("Payouts are approved (#825). The ten upstream hook PRs wait on the storefront maintainers; their checks haven't started."),
      scDone("Payouts are approved and the upstream hooks wait on the storefront maintainers.")],
    helpers: Array.from({ length: 20 }, (_, i) => ({ title: `Seller ${SC_AREAS[i % 10]} ${i < 10 ? "tests" : "docs"}`, prompt: `Marketplace helper ${i + 1}: ${i < 10 ? "tests" : "docs"} for seller ${SC_AREAS[i % 10]}.`,
      steps: [msg(`${i < 10 ? "Tests" : "Docs"} for seller ${SC_AREAS[i % 10]} are written.`)] })) },
  { key: "sc-needs-1", project: "lab", title: "acme-returns-window", minute: 338, prompt: "ACME-664: a longer returns window for the holidays.", scenario: "needs-1",
    steps: [rpc("follow.enroll", { goal: "ACME-664 Holiday returns window" }),
      ask("Returns window", "Extend returns to 60 days for orders from Nov 15, or from Dec 1?", ["From Nov 15", "From Dec 1"]),
      msg("The longer window is behind a flag. Q1 picks the start date."),
      rpc("follow.needs-you", { kind: "decision", ask: "Pick when the holiday returns window starts", questions: ["Q1"] })] },
  { key: "sc-needs-3", project: "lab", title: "acme-store-pickup", minute: 340, prompt: "ACME-666: pick up online orders in store.", scenario: "needs-3",
    steps: [rpc("follow.enroll", { goal: "ACME-666 In-store pickup" }),
      ask("Pickup hold", "Hold pickup orders for 3 days or 7 days?", ["3 days", "7 days"]),
      ask("Pickup fee", "Charge 2 EUR for pickup under 20 EUR, or keep it free?", ["Charge 2 EUR", "Always free"]),
      ask("Pickup stores", "Start with the 4 city stores or all 11?", ["4 city stores", "All 11"]),
      rpc("follow.obligation", { title: "Turn on pickup in the store admin", new: true, status: "blocked", need: "action", ask: "Only a store admin can turn on pickup for each store in the admin." }),
      msg("Pickup works end to end behind a flag. Q1 to Q3 shape it; the store admin switch is yours."),
      rpc("follow.needs-you", { kind: "decision", ask: "Pick the pickup hold, fee and stores", questions: ["Q1", "Q2", "Q3"] })] },
  { key: "sc-res-5", project: "lab", title: "acme-loyalty-tiers", minute: 342, prompt: "ACME-668: plan loyalty tiers.", after: "signoff", scenario: "res-5", spec: ["https://docs.acme.dev/loyalty/tiers-spec", "Loyalty tiers spec"],
    steps: [rpc("follow.enroll", { goal: "ACME-668 Loyalty tiers" }), ...SC_RESOURCES(4, "loyalty"), msg("The tier plan and its pages are linked."), scDone("The tier plan and its four pages are linked.")] },
  // Just finished: its turn's declared Done, an unread answer to the developer's question and a merge (updatesShots
  // asks the question and merges #850 after the seed). No milestone, so the overview's fallback shows.
  { key: "sc-finished", project: "lab", title: "acme-low-stock", minute: 344, prompt: "ACME-670: email the warehouse when stock runs low.", scenario: "finished",
    steps: [rpc("follow.enroll", { goal: "ACME-670 Low-stock emails" }), rpc("follow.register-pr", { repo: "example/app", number: 850, stack: "Low stock" }),
      msg("#850 is approved; the warehouse gets an email when an item drops below 10."), scDone("#850 is approved; the warehouse gets an email when an item drops below 10.")] },
];
// A turn that ends in needs_you kind=done is quiet (server/inbox.ts finishIsQuiet, F7): it never flags, so the seed
// doesn't wait for one. Only the needs scenarios end with an ask.
for (const s of UPDATES_SCENARIOS) if (!s.scenario.startsWith("needs")) s.flag = false;
/**
 * progress only (docs/progress.md): workspaces whose
 * main agents keep a run in Progress (installed beside Follow-up; its file is written by seedProgress, in Progress's own
 * format). Fictional data only (Acme shop).
 */
const PROGRESS_STATES = [
  { key: "pg-coupons", project: "app", flag: false, title: "Acme checkout coupons", minute: 161, prompt: "Acme shop checkout: coupon codes at checkout. Keep the run in Progress.",
    steps: [rpc("follow.enroll", { goal: "Acme shop checkout: coupon codes" }), rpc("follow.register-pr", { repo: "example/app", number: 260, stack: "Checkout coupons" }),
      // A milestone left from before the run: the run's ticket and count win while the run is open (walk 11).
      rpc("follow.sync", { summary: "Coupon model done.", milestone: { now: "Wiring the coupon API", done: ["Coupon model"], next: ["Checkout UI", "Emails"] } }),
      msg("Tickets 01 and 02 are done and Ticket 03 is underway. Open in Progress: Q1, coupons on sale items; I'm holding the pricing part until you answer. Ticket 04 is blocked: the sandbox gateway rejects every test card.")] },
  { key: "pg-emails", project: "app", flag: false, title: "Acme order emails", minute: 163, prompt: "Acme shop: order confirmation and receipt emails. Keep the run in Progress.", waitFor: "running",
    steps: [rpc("follow.enroll", { goal: "Acme shop: order emails" }), think("Receipt template next: totals, tax lines, the coupon line."), bash("pnpm test emails", "pass 31"), { hold: true }] },
  { key: "pg-search", project: "app", title: "Acme search filters", minute: 165, prompt: "Acme shop: search filters for size, color and price. Keep the run in Progress.",
    steps: [rpc("follow.enroll", { goal: "Acme shop: search filters" }), msg("The Progress run is finished: all four tickets are done.")] },
  { key: "pg-address", project: "app", flag: false, title: "Acme address book", minute: 167, prompt: "Acme shop: saved addresses for returning customers. Keep the run in Progress.",
    steps: [rpc("follow.enroll", { goal: "Acme shop: saved addresses" }), msg("Open in Progress: Q1, which address autocomplete to use. I'm working on the address list meanwhile.")] },
  { key: "pg-returns", project: "app", flag: false, title: "Acme returns", minute: 168, prompt: "Acme shop: returns and refunds. Keep the run in Progress.",
    steps: [rpc("follow.enroll", { goal: "Acme shop: returns" }), msg("Open in Progress: Q1, who pays return shipping. I'm on the return labels meanwhile.")] },
  { key: "pg-gift", project: "app", flag: false, title: "Acme gift cards", minute: 169, prompt: "Acme shop: gift cards at checkout. Keep the run in Progress.",
    steps: [rpc("follow.enroll", { goal: "Acme shop: gift cards" }), msg("Four open questions in Progress, Q1 to Q4: gift card amounts for each region. Working on the balance page meanwhile.")] },
];

/**
 * Progress's own lines (v1, stamped with the Paseo workspace like Progress 1.17), for the folder the fixture's app
 * project shares. `write(key, ws)` adds a workspace's run right after it is created, before its agent's turn, as the
 * agent's own progress_* calls would; `finish` writes Progress's answer queue and settings mirror.
 */
/**
 * Scrolls setup's step to its end and keeps it there: the step's rows load late (the checks, the helper models) and
 * grow or re-render it, so scroll until two reads in a row sit at the bottom of a height that stopped changing.
 */
/** The one step's scroller at a fraction of its height (setup-popup's setup-mid-<n> frames: the whole step, page by page). */
async function scrollStepTo(page, fraction, anchor = "Settings → Chats & display") {
  await page.evaluate(([fraction, anchor]) => {
    const last = [...document.querySelectorAll("*")].filter(e => e.childElementCount === 0 && e.textContent.includes(anchor) && e.getClientRects().length).at(-1);
    let el = last?.parentElement;
    while (el && !(el.scrollHeight > el.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(el).overflowY))) el = el.parentElement;
    if (!el) throw new Error("scrollStepTo: setup's step has nothing to scroll");
    el.scrollTop = Math.round((el.scrollHeight - el.clientHeight) * fraction);
  }, [fraction, anchor]);
}
async function scrollStepToEnd(page, anchor = "Settings → Chats & display") {
  // The scroller is the step's own: the nearest scrolling ancestor of its last line ("Settings → Chats & display"), so
  // it is found the same way in the desktop dialog and in Paseo's phone sheet (which is no [role="dialog"]).
  // scrollTop, never el.scrollTo(0, y): React Native Web replaces a ScrollView node's scrollTo with its own
  // scrollTo({ x, y }), so scrollTo(0, y) reads as no position and scrolls to the top. Every setup-end frame before
  // this was taken at the top for that reason.
  const scrollTo = end => page.evaluate(([end, anchor]) => {
    const last = [...document.querySelectorAll("*")].filter(e => e.childElementCount === 0 && e.textContent.includes(anchor) && e.getClientRects().length).at(-1);
    if (!last) throw new Error("scrollStepToEnd: the step's last line isn't showing");
    let el = last.parentElement;
    while (el && !(el.scrollHeight > el.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(el).overflowY))) el = el.parentElement;
    if (!el) throw new Error("scrollStepToEnd: setup's step has nothing to scroll");
    if (end) el.scrollTop = el.scrollHeight;
    return { h: el.scrollHeight, bottom: Math.round(el.scrollTop + el.clientHeight) };
  }, [end, anchor]);
  for (let i = 0; i < 12; i++) {
    const at = await scrollTo(true);
    await page.waitForTimeout(400);
    const again = await scrollTo(false);
    if (again.h === at.h && again.bottom >= again.h - 2) break;
  }
  // The capture blurs focus; keep it where it is so the popup's focus handling has nothing to move.
  page.keepFocus = true;
  await page.waitForTimeout(800);
  const end = await scrollTo(false);
  if (end.bottom < end.h - 2) throw new Error(`scrollStepToEnd: the step is at ${end.bottom}px of ${end.h}px, not its end`);
}

async function progressSeeder({ home, root }) {
  const { createHash } = await import("node:crypto");
  const real = await fs.realpath(root);
  const state = join(home, ".local", "state", "paseo-progress");
  const dir = join(state, `${real.split("/").pop()}-${createHash("sha1").update(real).digest("hex").slice(0, 8)}`);
  await fs.mkdir(dir, { recursive: true });
  const ids = {};
  const out = async (key, minute, type, fields = {}) => { const w = ids[key]; await fs.appendFile(join(dir, "progress.jsonl"), JSON.stringify({ v: 1, ts: new Date(at(minute)).toISOString(), by: w.agentId, ws: w.workspaceId, type, ...fields }) + "\n"); };
  const tickets = async (key, minute, list) => { for (const [i, [id, title, status, est = 45]] of list.entries()) await out(key, minute + i * 0.1, "ticket.add", { id, title, estimateMin: est, ...(status ? { status } : {}) }); };
  const RUNS = {
    // Acme checkout coupons: 6 tickets, 2 done, Ticket 03 working, Ticket 04 blocked, Q1 open, two deliverables.
    "pg-coupons": async m => {
      await out("pg-coupons", m, "run.start", { title: "Checkout coupons", subtitle: "Coupon codes, the coupon field, payment retries" });
      await tickets("pg-coupons", m + 0.1, [["T01", "Ticket 01: Coupon model", "done"], ["T02", "Ticket 02: Coupon API", "done"], ["T03", "Ticket 03: Coupon field", "working"], ["T04", "Ticket 04: Payment retries", "working", 20], ["T05", "Ticket 05: Coupon emails"], ["T06", "Ticket 06: Accessibility pass"]]);
      await out("pg-coupons", m + 0.8, "deliverable.add", { id: "D1", title: "Checkout report", path: "docs/checkout-report.md", ticket: "T02", kind: "report" });
      await out("pg-coupons", m + 0.9, "deliverable.add", { id: "D2", title: "Coupon field mock", path: "docs/coupon-field.png", ticket: "T03", kind: "screenshot" });
      await out("pg-coupons", m + 1, "ticket.update", { id: "T04", status: "blocked", note: "The sandbox payment gateway rejects every test card since this morning." });
      await out("pg-coupons", m + 1.2, "question.ask", { id: "Q1", title: "Coupons on sale items", question: "Should a coupon apply to items that are already on sale?", mode: "work-around", ticket: "T03", recommend: "A",
        options: [{ letter: "A", label: "Never stack", consequence: "Simplest; matches the coupon rules doc" }, { letter: "B", label: "Stack, capped at 30% off", consequence: "Needs a cap check at payment" }] });
    },
    // Acme order emails: 4 tickets, 1 done, Ticket 02 working, the agent mid-turn.
    "pg-emails": async m => { await out("pg-emails", m, "run.start", { title: "Order emails" }); await tickets("pg-emails", m + 0.1, [["T01", "Ticket 01: Confirmation email", "done"], ["T02", "Ticket 02: Receipt template", "working"], ["T03", "Ticket 03: Shipping updates"], ["T04", "Ticket 04: Plain-text versions"]]); },
    // Acme search filters: finished.
    "pg-search": async m => {
      await out("pg-search", m, "run.start", { title: "Search filters" });
      await tickets("pg-search", m + 0.1, [["T01", "Ticket 01: Size filter", "done"], ["T02", "Ticket 02: Color filter", "done"], ["T03", "Ticket 03: Price range", "done"], ["T04", "Ticket 04: Filter chips", "done"]]);
      await out("pg-search", m + 0.8, "run.finish", { outcome: "All four filters ship behind the search flag." });
    },
    // Acme address book: Q1, answered in Progress's own pill (finish writes answers.json).
    "pg-address": async m => {
      await out("pg-address", m, "run.start", { title: "Saved addresses" });
      await tickets("pg-address", m + 0.1, [["T01", "Ticket 01: Address list", "working"], ["T02", "Ticket 02: Address autocomplete"], ["T03", "Ticket 03: Default address"]]);
      await out("pg-address", m + 0.5, "question.ask", { id: "Q1", title: "Address autocomplete", question: "Which address autocomplete should saved addresses use?", mode: "work-around", ticket: "T02", recommend: "A",
        options: [{ letter: "A", label: "Browser autofill only", consequence: "No new vendor; weaker on mobile" }, { letter: "B", label: "Acme Maps autocomplete", consequence: "Better entry; a new API key and cost" }] });
    },
    // Acme returns: one open Progress question and nothing else, so the chat's card names it.
    "pg-returns": async m => {
      await out("pg-returns", m, "run.start", { title: "Returns" });
      await tickets("pg-returns", m + 0.1, [["T01", "Ticket 01: Return reasons", "done"], ["T02", "Ticket 02: Return labels", "working"], ["T03", "Ticket 03: Refund emails"]]);
      await out("pg-returns", m + 0.5, "question.ask", { id: "Q1", title: "Who pays return shipping", question: "Who pays for return shipping on a change of mind?", mode: "work-around", ticket: "T02", recommend: "A",
        options: [{ letter: "A", label: "The customer", consequence: "Deducted from the refund" }, { letter: "B", label: "The shop", consequence: "A free label in every return" }] });
    },
    // Acme gift cards: four open questions, one per answer-flow render.
    "pg-gift": async m => {
      await out("pg-gift", m, "run.start", { title: "Gift cards" });
      await tickets("pg-gift", m + 0.1, [["T01", "Ticket 01: Gift card amounts", "working"], ["T02", "Ticket 02: Balance page"], ["T03", "Ticket 03: Redeem at checkout"]]);
      for (const [i, region] of ["North America", "Europe", "Asia Pacific", "Latin America"].entries()) await out("pg-gift", m + 0.5 + i * 0.1, "question.ask", { id: `Q${i + 1}`, title: `Gift card amounts in ${region}`, question: `Which fixed amounts should gift cards offer in ${region}?`, mode: "work-around", ticket: "T01", recommend: "A",
        options: [{ letter: "A", label: "Three amounts: 25, 50, 100", consequence: "Matches the store's current cards" }, { letter: "B", label: "Any amount from 10 to 500", consequence: "Needs an amount field and limits" }] });
    },
  };
  return {
    dir,
    write: async (key, ws, minute) => { ids[key] = ws; await RUNS[key]?.(minute); },
    append: (key, minute, type, fields) => out(key, minute, type, fields),
    finish: async () => {
      const address = ids["pg-address"];
      await fs.writeFile(join(state, "answers.json"), JSON.stringify(address ? [{ root: real, workspaceId: address.workspaceId, questionId: "Q1", askedAt: new Date(at(PROGRESS_STATES.find(s => s.key === "pg-address").minute + 1)).toISOString(), answer: { choice: "A" }, state: "sent" }] : []) + "\n");
      await fs.writeFile(join(state, "settings.json"), JSON.stringify({ questionMode: "work-around" }) + "\n");
    },
  };
}

/**
 * peek only (a-peek-is-bounded-and-never-wakes): agents whose turn the peek shows. A live run with a running step, a
 * waiting permission, and a finished turn with a failed step. Fictional repositories only.
 */
const tool = (name, detail, status = "completed") => ({ item: { type: "tool_call", callId: `call-${name}-${JSON.stringify(detail).length}-${status}`, name, status, error: status === "failed" ? { message: "exit 1" } : null, detail } });
/**
 * Recent steps with Markdown (`--only steps-md`): an agent reply in the Markdown agents write (inline code, bold, a
 * list, a link, a code block with a long line, a quote) and a developer message with inline code, so the shots show
 * it formatted, wrapped inside the step and never wider than the view.
 */
const STEPS_MD_STATES = [
  { key: "md-reply", project: "app", title: "Retry queue backoff", minute: 163, prompt: "APP-220: make `RetryQueue` back off **exponentially** and rebase on `main` when done.",
    steps: [rpc("follow.enroll", { goal: "APP-220 Exponential backoff in the retry queue" }), rpc("follow.register-pr", { repo: "example/app", number: 271, stack: "Retry backoff" }),
      bash("pnpm test retry-queue", "pass 18"),
      // Agent text outside the Chat section (agent-text-renders-its-markdown): a question's title and body, a task
      // done with its note, all with inline code and bold around code.
      ask("Default for `maxBackoffMs`", "Which cap should **`maxBackoffMs`** default to? Both keep `RetryQueue` under the gateway's limit.", ["`30_000` ms", "`60_000` ms"]),
      rpc("follow.obligation", { title: "Cap `RetryQueue` at `maxBackoffMs`", status: "done", evidence: "Ran **`pnpm test retry-queue`**: 18 pass, the cap holds." }),
      msg([
        "Rebased `feat/retry-backoff` onto `main` and pushed. **Checks are green** on example/app#271.",
        "",
        "What changed:",
        "- **`retry-backoff`** ships behind the `BACKOFF_V2` flag",
        "- `RetryQueue` now backs off *exponentially*: 1 s, 2 s, 4 s, capped at `maxBackoffMs`",
        "- New test for the cap: [retry-queue.test.ts](https://github.com/example/app/blob/main/src/billing/retry-queue.test.ts)",
        "",
        "```sh",
        "pnpm test retry-queue --reporter=dot --runInBand --testNamePattern='caps the gap between retries at maxBackoffMs'",
        "```",
        "",
        "> Dana asked for the cap in review.",
      ].join("\n"))] },
];
/**
 * A question with a numbered list (`--only md-list`, rich-text-caller-style-is-the-outer-box): the question card draws
 * RichText with `flex: 1`, and each item's words must start right after its number, nested bullets the same.
 */
const MD_LIST_STATES = [
  { key: "md-list", project: "app", title: "Ledger table move", minute: 199, prompt: "APP-231: move the ledger tables to the new cluster.",
    steps: [rpc("follow.enroll", { goal: "APP-231 Move the ledger tables" }),
      ask("Migration order", [
        "Which order should the move run in? Both keep writes up the whole time.",
        "",
        "1. Move the `acme-billing` tables first",
        "   - the invoice index rebuilds overnight",
        "   - reads stay on the old replica until it's done",
        "2. Move `acme-ledger` next",
        "   - its jobs pause for about ten minutes",
        "3. Switch the writers last",
      ].join("\n"), ["This order", "Ledger first"]),
      msg("The move plan is ready. One call on the order."),
      rpc("follow.needs-you", { kind: "decision", ask: "Pick the order of the ledger move", questions: ["Q1"] })] },
];
/**
 * Images in agent text (`--only chat-images`, an-image-in-text-is-never-its-link): the developer's message carries an
 * attached screenshot as Paseo writes it (`![Image](file://…/paseo-attachments-…/<sha256>.png)`, a real PNG the run
 * writes where Paseo would, in the OS temp dir, and removes at the end: `writeAttachmentFixture`), and the agent's reply names a remote image and an attachment
 * Paseo already cleared, so the shots show the thumbnail and both chips. `{{ATTACH}}` and `{{GONE}}` are filled in once
 * the root exists. Fictional data only.
 */
const CHAT_IMG_STATES = [
  { key: "img-msg", project: "app", title: "Checkout button overlap", minute: 164, prompt: "APP-231: the Pay button overlaps the total on narrow screens, see the screenshot.\n\n![Image]({{ATTACH}})",
    steps: [rpc("follow.enroll", { goal: "APP-231 Pay button overlaps the total" }), bash("pnpm test checkout-layout", "pass 9"), msg([
      "Fixed: the total now wraps above **Pay** below 380 px. Here is the design note it follows:",
      "",
      "![the checkout spacing spec](https://example.com/acme/checkout-spacing.png)",
      "",
      "The earlier screenshot from yesterday's run was cleared: ![Image]({{GONE}})",
    ].join("\n"))] },
];
const PEEK_STATES = [
  { key: "pk-live", project: "app", title: "Retry cap", minute: 160, prompt: "APP-212: cap the gap between charge retries in example/app.", waitFor: "running",
    steps: [rpc("follow.enroll", { goal: "APP-212 Cap the retry gap" }), rpc("follow.sync", { summary: "Capping the gap.", milestone: { now: "Capping the retry gap", next: ["Verifying in staging"] } }),
      think("The gap comes from the gateway's backoff; cap it at 45 s."), tool("Read", { type: "read", filePath: "src/billing/retry-policy.ts" }), tool("Grep", { type: "search", query: "maxBackoff" }),
      tool("Edit", { type: "edit", filePath: "src/billing/retry-policy.ts" }), bash("pnpm test retry-policy", "pass 22"), msg("The cap holds in unit tests. Running the gateway suite next."),
      tool("Bash", { type: "shell", command: "pnpm test gateway --runInBand --reporter=dot" }, "running"), { hold: true }] },
  { key: "pk-perm", project: "web", title: "Widget build", minute: 161, prompt: "WEB-61: rebuild the widgets bundle for acme/widgets.", waitFor: "permission",
    steps: [rpc("follow.enroll", { goal: "WEB-61 Rebuild the widgets bundle" }), rpc("follow.sync", { summary: "Rebuilding.", milestone: { now: "Rebuilding the bundle" } }),
      tool("Read", { type: "read", filePath: "packages/widgets/package.json" }), { permission: { kind: "tool", name: "Bash", title: "Run a command", input: { command: "rm -rf packages/widgets/dist && pnpm --filter @acme/widgets build" } } }] },
  { key: "pk-done", project: "app", title: "Flaky test", minute: 162, prompt: "APP-215: fix the flaky invoice test in example/app.",
    steps: [rpc("follow.enroll", { goal: "APP-215 Fix the flaky invoice test" }), rpc("follow.sync", { summary: "Fixed.", milestone: { now: "Fixing the flaky test" } }),
      tool("Bash", { type: "shell", command: "pnpm test invoices" }, "failed"), think("The test races the timer."), tool("Edit", { type: "edit", filePath: "src/invoices/invoice.test.ts" }),
      bash("pnpm test invoices", "pass 31"), msg("Fixed: the test now waits for the timer instead of racing it. 31 tests pass.")] },
];

/**
 * The Chat section (`--only chat-section`, invariant 135): one agent with an earlier turn and a long current one (a long
 * message from the developer, fourteen steps, a long reply), for the body's steady height, scrolling, Show more and
 * Show earlier messages. `earlier` turns are sent and finished first.
 */
const RS_LONG_ASK = "REF-88: the refunds export times out for acme-north on the first of the month.\n\nWhat I know so far: the export job pages through refunds 500 at a time, and each page re-reads the whole customer row, so a big account makes thousands of extra reads. Last month it took 41 minutes and the gateway cut it at 30. Support has asked twice.\n\nPlease: (1) make the page size a setting with 2,000 as the default, (2) read each customer once per export instead of once per page, (3) add a test that a 20,000-refund account finishes, and (4) don't change the CSV columns, finance imports them by position. If the gateway timeout itself needs raising, ask me first rather than changing it.";
const RS_LONG_REPLY = "Done, the export no longer times out on big accounts.\n\nWhat changed:\n- The page size is now `export_page_size` in settings, default 2,000.\n- Each customer is read once per export and kept for the run, instead of once per page. On the acme-north fixture that is 12 reads instead of 9,400.\n- New test: a 20,000-refund account finishes in 38 s locally.\n- The CSV columns and their order are unchanged; I diffed a full export before and after and only the timestamps moved.\n\nI didn't touch the gateway timeout. With these changes the job fits well inside 30 minutes, so I don't think it needs raising.\n\nOne thing to check: the nightly reconciliation reads the same export. It still passes here, but it runs against staging data, so it is worth a look after the first real run on the 1st.";
const RS_STATES = [
  { key: "rs-long", project: "app", title: "Refund export", minute: 170, prompt: RS_LONG_ASK,
    earlier: [{ prompt: "REF-87: look at why the refunds export is slow before we change anything.", steps: [rpc("follow.enroll", { goal: "REF-88 Refund export finishes" }),
      tool("Read", { type: "read", filePath: "src/exports/refunds.ts" }), tool("Grep", { type: "search", query: "loadCustomer" }), msg("Each page re-reads the customer row: 9,400 reads for acme-north. Fix next.")] }],
    steps: [rpc("follow.sync", { summary: "Fixing the export.", milestone: { now: "Fixing the refunds export" } }), think("Page size first, then the customer cache."),
      tool("Read", { type: "read", filePath: "src/exports/refunds.ts" }), tool("Read", { type: "read", filePath: "src/settings/schema.ts" }), tool("Grep", { type: "search", query: "pageSize" }),
      tool("Edit", { type: "edit", filePath: "src/settings/schema.ts" }), tool("Edit", { type: "edit", filePath: "src/exports/refunds.ts" }), bash("pnpm test exports", "pass 18"),
      msg("Page size is a setting now. Next, read each customer once."), think("A per-run map keyed by customer id."), tool("Edit", { type: "edit", filePath: "src/exports/customer-cache.ts" }),
      tool("Edit", { type: "edit", filePath: "src/exports/refunds.test.ts" }), bash("pnpm test exports --runInBand", "pass 19"), bash("pnpm export:diff acme-north", "columns identical"), msg(RS_LONG_REPLY)] },
];

/**
 * The agent card's one header line (`--only agent-card`, invariant 135): one agent working with stated steps, one idle,
 * and a workspace with a main agent plus a contributor (`helpers`: more root agents in the same workspace, created after
 * the main agent's turn). Fictional data only.
 */
const AC_STATES = [
  { key: "ac-solo", project: "app", title: "Charge retries", minute: 171, prompt: "APP-171: cap the gap between charge retries so a flaky gateway can't double-charge.", waitFor: "running",
    steps: [rpc("follow.enroll", { goal: "APP-171 Cap the retry gap" }),
      rpc("follow.sync", { summary: "Starting on the cap.", milestone: { now: "Capping the retry gap", done: ["Reading the gateway logs"], next: ["Shipping the fix", "Verifying in staging"] } }),
      think("Cap the gap at 45 s and test the boundary."), bash("pnpm test retry-policy", "pass 22"), { hold: true }] },
  { key: "ac-quiet", project: "web", title: "Footer links", minute: 173, prompt: "WEB-61: the footer's legal links 404 on the German site.",
    steps: [rpc("follow.enroll", { goal: "WEB-61 Footer links work" }), tool("Grep", { type: "search", query: "legalLinks" }), tool("Edit", { type: "edit", filePath: "src/footer/links.ts" }),
      bash("pnpm test footer", "pass 9"), msg("Fixed: the German footer now links /de/impressum and /de/datenschutz. 9 tests pass.")] },
  { key: "ac-crew", project: "app", title: "Ledger export", minute: 175, prompt: "APP-190: add a monthly ledger export for acme-north's finance team.",
    steps: [rpc("follow.enroll", { goal: "APP-190 Monthly ledger export" }), tool("Read", { type: "read", filePath: "src/exports/ledger.ts" }),
      msg("The export's shape is done. A second agent is writing the fixture data while I wire the schedule.")],
    helpers: [{ title: "Ledger fixtures", prompt: "Write fixture data for the ledger export: three months, two currencies.", waitFor: "running",
      steps: [rpc("follow.sync", { summary: "Writing fixtures.", milestone: { now: "Writing the ledger fixtures" } }), tool("Edit", { type: "edit", filePath: "tests/fixtures/ledger.json" }), { hold: true }] }] },
];

/** PR fallback review: own and other repositories, in review and checking (invariant 128). */
const PR_NOW_STATES = [8801, 8802, 8803, 8804].map((number, i) => ({
  key: `pr-now-${number}`, project: "app", title: ["Review retry cap", "Check retry cap", "Review widget retry", "Check widget retry"][i],
  minute: 150 + i, prompt: `Follow the retry change ${number}.`, flag: false, waitFor: "running",
  steps: [rpc("follow.enroll", { goal: "Ship the retry cap" }),
    rpc("follow.register-pr", { repo: number > 8802 ? "acme/widgets" : "example/app", number, stack: "Retry cap" }), think("Following the open PR while its checks and review proceed."), bash("git status --short", "clean"), { hold: true }],
}));

/**
 * question-links only (one-answer-flow-for-every-question, checks-say-what-they-are-doing): a needs_you that points at
 * three questions with the agent's note and links (the timeline card shows them as the panel does), one whose card a
 * newer card replaced ("Show original"), and an upstream fork PR whose required checks never started.
 */
const QL_PAGE = { label: "Sidebar design page", url: "https://claude.ai/artifact/acme-sidebar-design" };
const qlAsk = (title, question, background, links, options) => rpc("follow.ask-question", { title, question, background, links, options: options.map((label, i) => ({ letter: "ABC"[i], label })), recommend: "A" });
const QL_STATES = [
  { key: "ql-sidebar", title: "Sidebar redesign", minute: 190, prompt: "WEB-61: redesign the workspace sidebar.",
    steps: [rpc("follow.enroll", { goal: "WEB-61 Sidebar redesign" }),
      qlAsk("Sidebar density", "Which density should the sidebar ship with? Both are on the design page (page below).", "My review adds: the compact rows fit 14 workspaces on a laptop; the roomy ones fit 9.", [QL_PAGE], ["Compact", "Roomy"]),
      qlAsk("Badge placement", "Where should the Needs you badge sit on a row?", "My review adds: the right edge lines up with the time column.", [QL_PAGE, { label: "Badge spec", url: "https://example.com/acme/badge-spec" }], ["Right edge", "Before the title"]),
      qlAsk("Archived rows", "Should archived workspaces stay in the sidebar, folded at the bottom?", "My review adds: folding keeps search working on them.", [QL_PAGE], ["Fold them", "Hide them"]),
      msg("The sidebar redesign is drafted. Three calls decide how it ships."),
      rpc("follow.needs-you", { kind: "decision", ask: "Three calls on the sidebar redesign", questions: ["Q1", "Q2", "Q3"] })] },
  { key: "ql-replaced", title: "Sidebar copy", minute: 192, prompt: "WEB-62: rewrite the sidebar's empty states.",
    steps: [rpc("follow.enroll", { goal: "WEB-62 Sidebar copy" }),
      qlAsk("Empty state tone", "Which tone should the empty sidebar use? The drafts are on the design page (page below).", "My review adds: the plain draft tested better with new users.", [QL_PAGE], ["Plain", "Playful"]),
      msg("Two drafts of the empty state are up."),
      rpc("follow.needs-you", { kind: "decision", ask: "Pick the empty state's tone", questions: ["Q1"] })] },
  { key: "ql-fork", title: "Forked build retries", minute: 194, flag: false, prompt: "Upstream the retry cap for forked builds.",
    steps: [rpc("follow.enroll", { goal: "Upstream the retry cap" }),
      rpc("follow.register-pr", { repo: "example/app", number: 8811, stack: "Retry cap" }),
      msg("Opened #8811 upstream from the fork.")] },
];

/**
 * chip-clip only (invariant 200, a-whole-label-is-never-capped): a question whose options are short capitals ("CSV",
 * "JSON", "XML"), the recommended one first. Each must show whole on Home's row and in the workspace view. Run on the
 * code before the fix with `--chip-clip-before` to name the shots `before-cc-*`.
 */
const CC_STATES = [
  { key: "cc-export", title: "Ledger export", minute: 196, prompt: "ACME-820: export the ledger.",
    steps: [rpc("follow.enroll", { goal: "ACME-820 Ledger export" }),
      rpc("follow.ask-question", { title: "Ledger export format", question: "Which format should the ledger export write?", options: ["CSV", "JSON", "XML"].map((label, i) => ({ letter: "ABC"[i], label })), recommend: "A" }),
      msg("The export is drafted; it waits on the format."),
      rpc("follow.needs-you", { kind: "decision", ask: "Pick the ledger export format", questions: ["Q1"] })] },
];

/**
 * pointer-ask only (invariant 302, a-pointer-ask-is-its-question): a main agent asks Q1 with ask_question, then ends its
 * turn with needs_you kind review "Waiting on your answer to Q1" (the pointer), and another ends with a mixed ask
 * ("Answer Q1, then merge #8841"). The pointer folds into Q1; the mixed ask keeps its own card beside its question.
 * Run on main's code with `--pointer-ask-before` to name the shots `before-ptr-*`.
 */
const PTR_STATES = [
  { key: "ptr-export", title: "Billing export", minute: 196, prompt: "ACME-812: ship the billing export.",
    steps: [rpc("follow.enroll", { goal: "ACME-812 Billing export" }),
      rpc("follow.register-pr", { repo: "example/app", number: 8840, stack: "Billing export" }),
      qlAsk("Billing export format", "Which format should the billing export write? Finance reads it in a spreadsheet; the data team loads it nightly.", "CSV opens anywhere; Parquet is a third of the size and keeps the column types.", [], ["CSV", "Parquet"]),
      msg("The export is drafted in #8840. It waits on the format."),
      rpc("follow.needs-you", { kind: "review", ask: "Waiting on your answer to Q1", links: [{ label: "#8840", pr: "8840" }] })] },
  { key: "ptr-mixed", title: "Invoice reminders", minute: 198, prompt: "ACME-813: send invoice reminder emails.",
    steps: [rpc("follow.enroll", { goal: "ACME-813 Invoice reminders" }),
      rpc("follow.register-pr", { repo: "example/app", number: 8841, stack: "Invoice reminders" }),
      qlAsk("Reminder cadence", "How often should an unpaid invoice get a reminder?", "Weekly matches what support answers by hand today.", [], ["Weekly", "Every 3 days"]),
      msg("#8841 is approved and green. The cadence is the last call."),
      rpc("follow.needs-you", { kind: "review", ask: "Answer Q1, then merge #8841", links: [{ label: "#8841", pr: "8841" }] })] },
];

/**
 * split-scroll only (invariant 307, a-docked-half-scrolls-on-its-own): a workspace whose agent shows a card and asks a
 * long question with three options that points at it. On a phone, Catch up's card link opens the card with the
 * question docked under it. All data fictional.
 */
const SPLIT_STATES = [
  { key: "split-density", title: "Dashboard density", minute: 199, prompt: "ACME-905: pick the dashboard's row density.",
    steps: [rpc("follow.enroll", { goal: "ACME-905 Dashboard density" }), msg("Both densities are drawn in the view. One call decides which ships.")] },
];
/**
 * The one question block (`--only question-block`, invariant 206): a long question with five options, a link in its text
 * and one beside it, and a long note; the same question in the side panel, the 1440 tab, the chat and a 390 phone.
 * `--question-block-before` names the shots `before-qb-*` for the same flow on the code before the change.
 */
const QB_PAGE = { label: "Checkout retry design", url: "https://example.com/acme/checkout-retry-design" };
const QB_DOC = { label: "Card network retry rules", url: "https://example.com/acme/network-retry-rules" };
const QB_QUESTION = `How should checkout retry a declined card? The flows and their numbers are on the design page: ${QB_PAGE.url}. Which one do I build first?`;
const QB_NOTE = "Last month 4.1% of card payments were soft declines (insufficient funds, issuer timeouts). Our processor allows up to 15 retries in 30 days per card, but the card networks fine merchants who retry a hard decline even once. Support saw 212 tickets about double charges after manual retries, and most came from customers who pressed Pay again while the first attempt was still pending. The design page has the timings for each flow and the copy the shopper sees.";
const QB_OPTIONS = [
  { label: "Retry soft declines once after a day", consequence: "Recovers about half of soft declines with no extra fees; the shopper waits a day for the order to confirm." },
  { label: "Retry with backoff up to four times", consequence: "Recovers the most, about 70%, but needs the idempotency backfill first and two more alerts." },
  { label: "Ask the shopper to pick another card", consequence: "No automatic retries at all; the checkout shows a clear message and keeps the cart for a week." },
  { label: "Retry only for returning customers", consequence: "Limits the risk to accounts with a payment history; new shoppers see the message from C." },
  { label: "Ship the message now, retries later", consequence: "The shopper sees what happened today; retries land in a second PR after the backfill." },
];
const qbAsk = (title, question) => rpc("follow.ask-question", { title, question, background: QB_NOTE, links: [QB_PAGE, QB_DOC], options: QB_OPTIONS.map((o, i) => ({ letter: "ABCDE"[i], ...o })), recommend: "A" });
/**
 * --report-sheet-review (after): a report workspace's question, as Follow-up's report agent asks it (`reportAsk` for a
 * bug titled "Send stays queued after a reload", the issue body as its background). Invented text only.
 */
const REPORT_BODY = ["> Bug report filed by an agent for a Follow-up user, with their review and OK. Private names are replaced with placeholders (repo-1, PR-1).",
  "### What happened", "An answer sent from Needs you showed Queued, and after a window reload it still said Queued an hour later.",
  "### Steps to reproduce", "1. Answer a question in Needs you and press Send.\n2. Reload the window before the agent's turn ends.\n3. Open the workspace again.",
  "### Expected", "The answer shows Sent once the agent has it.",
  "### Actual", "The answer stays Queued, though the agent's chat shows it arrived."].join("\n\n");
const REPORT_STATES = [
  { key: "report-q", project: "app", title: "Bug: Send stays queued after a reload", agentTitle: "Report a Follow-up bug", minute: 197,
    prompt: "Report a Follow-up bug: an answer I sent stays Queued after a reload.",
    steps: [rpc("follow.enroll", { goal: "Report a Follow-up bug: Send stays queued after a reload" }),
      rpc("follow.ask-question", { title: "File this bug report?", question: "File \"Send stays queued after a reload\" on GitHub? It's public; read it first.",
        options: [{ letter: "A", label: "File it", consequence: "Posted as shown, then this workspace is archived." },
          { letter: "B", label: "Change it", consequence: "Say what to change in a note; you'll see it again." },
          { letter: "C", label: "Don't file it", consequence: "Nothing is posted; this workspace is archived." }],
        recommend: "A", background: REPORT_BODY }),
      msg("The issue is drafted. Q1 asks whether to file it."),
      rpc("follow.needs-you", { kind: "decision", ask: "File this bug report?", questions: ["Q1"] })] },
];

const QB_STATES = [
  { key: "qb-long", title: "Checkout card retries", minute: 198, prompt: "ACME-520: retry declined cards at checkout.",
    steps: [rpc("follow.enroll", { goal: "ACME-520 Retry declined cards at checkout" }),
      qbAsk("Which retry flow do I build first?", QB_QUESTION),
      msg("The retry flows are drafted. One call decides which ships first."),
      rpc("follow.needs-you", { kind: "decision", ask: "Which retry flow do I build first?", questions: ["Q1"] })] },
  { key: "qb-stop", title: "Refund emails", minute: 199, prompt: "ACME-521: email the shopper when a refund lands.",
    steps: [rpc("follow.enroll", { goal: "ACME-521 Refund emails" }), msg("Drafting the refund email.")] },
];

/** pick-notes only (task 32deeb27): decision cards with no tracked question, one decision and two. */
const PICK_NOTES = [
  { key: "pn-one", title: "Export encoding", minute: 176, prompt: "APP-190: export invoices as a spreadsheet finance can open.",
    steps: [rpc("follow.enroll", { goal: "APP-190 Spreadsheet invoice export" }),
      msg("The export writes a spreadsheet. One call on the encoding."),
      rpc("follow.needs-you", { kind: "decision", ask: "Which encoding should the export use?", decisions: [{ question: "Which encoding should the export use?", recommend: 0,
        options: [{ label: "UTF-8", consequence: "Every spreadsheet app opens it; Excel needs the BOM to guess right." }, { label: "Latin-1", consequence: "Matches the legacy importer, loses non-Latin names." }] }] })] },
  { key: "pn-two", title: "Export delivery", minute: 178, prompt: "APP-191: deliver large invoice exports without blocking the page.",
    steps: [rpc("follow.enroll", { goal: "APP-191 Large invoice exports" }),
      msg("Large exports run in the background now. Two calls decide the format and where it lands."),
      rpc("follow.needs-you", { kind: "decision", ask: "Two calls on the invoice export", decisions: [
        { question: "Which encoding should the export use?", recommend: 0, options: [{ label: "UTF-8", consequence: "Every spreadsheet app opens it." }, { label: "Latin-1", consequence: "Matches the legacy importer." }] },
        { question: "Where should the export land?", recommend: 0, options: [{ label: "The reports bucket" }, { label: "A download link in the email" }] }] })] },
];

/** pr-scale's workspace: the agent registers all of them, each stack chained through parentNumber. */
const PR_SCALE_STATES = [
  { key: "ps-ledger", title: "Ledger rewrite", minute: 182, flag: false, prompt: "APP-300: rewrite the ledger as a stack of small PRs, one table at a time.",
    steps: [rpc("follow.enroll", { goal: "APP-300 Ledger rewrite" }),
      ...Array.from({ length: PR_SCALE.size }, (_, i) => rpc("follow.register-pr", { repo: "example/app", number: PR_SCALE.bottom + i, stack: "Ledger rewrite", ...(i ? { parentNumber: PR_SCALE.bottom + i - 1 } : {}) })),
      ...PR_SCALE_WEB.flatMap(({ stack, numbers }) => numbers.map((n, i) => rpc("follow.register-pr", { repo: "example/web", number: n, stack, ...(i ? { parentNumber: numbers[i - 1] } : {}) }))),
      msg(`Opened example/app#${PR_SCALE.bottom} through #${PR_SCALE_TOP} as one stack, and three small stacks in example/web.`)] },
];

/**
 * paged-lists only (every list pages, pr-scale-lists-batch-not-throw): a busy workspace's history. The agent asks
 * PAGED_QUESTIONS questions and answers each in chat (two timeline rows each), finishes PAGED_TASKS_DONE tasks and
 * keeps PAGED_TASKS_OPEN open, so Activity, its Questions tab and the Tasks card each run to several pages.
 */
const PAGED_QUESTIONS = 140, PAGED_TASKS_DONE = 60, PAGED_TASKS_OPEN = 40;
const PAGED_TOPICS = ["invoice retries", "webhook signatures", "export formats", "ledger rounding", "refund windows", "tax rounding", "receipt layout", "dunning emails", "currency display", "card updates", "proration", "trial ends", "seat limits", "usage alerts"];
const PAGED_STATES = [
  { key: "pl-billing", title: "Billing platform", minute: 183, flag: false, prompt: "APP-400: keep the billing platform moving; ask me whenever a call is mine.",
    steps: [rpc("follow.enroll", { goal: "APP-400 Billing platform" }),
      ...Array.from({ length: PAGED_QUESTIONS }, (_, i) => [
        rpc("follow.ask-question", { title: `${PAGED_TOPICS[i % PAGED_TOPICS.length]}: call ${i + 1}`, question: `For ${PAGED_TOPICS[i % PAGED_TOPICS.length]} (case ${i + 1}), should the job retry once or fail fast?`, options: [{ letter: "A", label: "Retry once" }, { letter: "B", label: "Fail fast" }], recommend: "A" }),
        rpc("follow.record-answer", { id: `Q${i + 1}`, choice: i % 3 ? "A" : "B" }),
      ]).flat(),
      ...Array.from({ length: PAGED_TASKS_DONE }, (_, i) => rpc("follow.obligation", { title: `Check ${PAGED_TOPICS[i % PAGED_TOPICS.length]} on staging, run ${i + 1}`, status: "done", evidence: "Ran it on staging; the numbers match.", new: true })),
      ...Array.from({ length: PAGED_TASKS_OPEN }, (_, i) => rpc("follow.obligation", { title: `Backfill ${PAGED_TOPICS[i % PAGED_TOPICS.length]} for account group ${i + 1}`, status: "pending", new: true })),
      msg(`Answered ${PAGED_QUESTIONS} calls in chat and finished ${PAGED_TASKS_DONE} checks; ${PAGED_TASKS_OPEN} backfills are next.`)] },
];

/**
 * needs-you-chips only (invariant 200, needs-you-chips-read-before-you-pick): one LONG question (paragraphs, a link,
 * five options with long consequences, C recommended) and one short one (two options), beside the audit and billing
 * rows. Read on the long one is the point: the whole ask, one step from the row.
 */
const NYC_BODY = [
  "Tenants on the Scale plan now export up to 2 M rows at a time, and the export worker shares `acme-jobs-pool` with billing runs. Last Tuesday a 1.8 M-row export held the pool for 41 minutes and three invoice runs missed their 09:00 cutoff.",
  "",
  "The [export runbook](https://docs.acme.dev/exports/runbook) assumes exports finish in under 5 minutes, and support promises customers a download link \"within the hour\". Whatever we pick has to keep that promise for the largest tenants and must not delay billing again.",
  "",
  "I have a branch for each option below; none of them changes the export format, only where and when the work runs.",
].join("\n");
const NYC_STATES = [
  { key: "nyc-long", title: "Large CSV exports", minute: 196, prompt: "ACME-512: keep large CSV exports from starving the billing runs.",
    steps: [rpc("follow.enroll", { goal: "ACME-512 Move large CSV exports off the shared job pool" }),
      rpc("follow.ask-question", { title: "Where should exports over 100 k rows run?", question: NYC_BODY,
        background: "The pool has 8 workers; billing needs 5 of them between 08:30 and 09:15. Export volume grew 3x since the Scale plan launched.",
        links: [{ label: "Export runbook", url: "https://docs.acme.dev/exports/runbook" }, { label: "ACME-512", url: "https://example.com/acme/issues/ACME-512" }],
        options: [
          { letter: "A", label: "Keep the shared pool, cap exports at 2 workers", consequence: "One config change and nothing new to run. Billing always keeps 6 workers; a 2 M-row export then takes about 70 minutes, past the hour support promises." },
          { letter: "B", label: "A separate export pool of 4 workers", consequence: "New autoscaling group and a second queue. Exports never touch billing again; costs about $410 a month and one more thing on the on-call's dashboard." },
          { letter: "C", label: "Stream exports to object storage in 50 k-row chunks", consequence: "Each chunk is its own short job, so billing jobs interleave between them and nothing holds a worker for more than 20 seconds. Two days of work; the download link arrives when the last chunk lands, typically in 25 minutes for 2 M rows." },
          { letter: "D", label: "Run large exports only at night", consequence: "Exports over 100 k rows queue until 01:00 UTC. No new infrastructure; breaks the \"within the hour\" promise for the tenants who export most, and support has to say so." },
          { letter: "E", label: "Ask Scale tenants to use the bulk API instead", consequence: "No change to the worker at all. The bulk API already pages results; it needs a docs page and an email to 14 tenants, and the CSV button stays slow for them." }],
        recommend: "C" }),
      msg("The three branches are pushed. Before I open a PR I need to know where large exports run: it changes the infra and the runbook."),
      rpc("follow.needs-you", { kind: "decision", ask: "Where large exports run", questions: ["Q1"] })] },
  { key: "nyc-short", title: "Export file names", minute: 198, prompt: "ACME-515: name export files after the tenant.",
    steps: [rpc("follow.enroll", { goal: "ACME-515 Export file names" }),
      rpc("follow.ask-question", { title: "Date in the export file name?", question: "Should export files be named `acme-contacts-2026-03-04.csv` or just `acme-contacts.csv`?",
        options: [{ letter: "A", label: "With the date", consequence: "Downloads never overwrite each other." }, { letter: "B", label: "Without the date", consequence: "Matches the old exporter; repeat downloads replace the file." }], recommend: "A" }),
      msg("File naming is the last open call on ACME-515."),
      rpc("follow.needs-you", { kind: "decision", ask: "Date in export file names", questions: ["Q1"] })] },
];

/**
 * question-hover only (`a-cut-ask-line-shows-itself-whole`, `chip-lines-read-as-one-block`): beside NYC_STATES' long
 * and short questions, a question whose two options wrap onto a second chip line. Every name and number is invented.
 */
const QH_STATES = [
  { key: "qh-wrap", title: "Release banner", minute: 200, prompt: "ACME-520: add the release banner to the dashboard.",
    steps: [rpc("follow.enroll", { goal: "ACME-520 Release banner on the dashboard" }),
      rpc("follow.ask-question", { title: "After you merge the green PRs #22 and #23, which placement should the release banner use on the dashboard?", question: "Both placements are built behind a flag; the PRs are green either way.",
        options: [{ letter: "A", label: "Top, under the header", consequence: "Seen first on every visit; pushes the usage table down by 40 px." }, { letter: "B", label: "Bottom, as in the prototype", consequence: "Matches the design review; easy to miss below the fold on a laptop." }], recommend: "B" }),
      msg("Both banner placements are behind a flag. One call left before release."),
      rpc("follow.needs-you", { kind: "decision", ask: "Banner placement", questions: ["Q1"] })] },
];

/**
 * view-r only (the new workspace view, a beta; ported from proto/view-v3-r's view-v3 seed): one
 * workspace with everything at once. Q1 long (paragraphs, a numbered list, inline code, three links, five options), Q2 and Q3 short; a merge
 * waiting (#2142 approved) and a repair to send (#2143's failing check, Auto-send off); six PRs in two stacks; four
 * tasks (one done); the spec and five linked items; a long chat (earlier turns) with the main agent running and two
 * helpers (one running, one idle); three subagents of the main agent (Paseo parent/child, one nested a level
 * deeper, one running); one PR outside a stack with a failing optional check; eight cards of mixed kinds and ages (seeded by viewRShots). Every name, number
 * and title is invented.
 */
const R_BODY = [
  "The retry worker needs to know, for each declined payment, how many attempts it has made and when the next one is due. Where that state lives decides the migration, what support can see and what a crash costs.",
  "",
  "Today's numbers, from a staging copy of `acme-payments-prod`:",
  "",
  "1. `payment_attempts` has about 41 M rows and its `(order_id, created_at)` index is the busiest one we have. Adding `next_retry_at` there (see the [payments data model](https://docs.acme.dev/payments/data-model)) means a backfill under live traffic: 52 min in the dry run.",
  "2. The scheduler in [acme/storefront#2144](https://github.com/acme/storefront/pull/2144) polls every 30 s. A Redis sorted set (`retry:due`) pops due payments in O(log n), but a flush loses every pending retry unless the worker rebuilds it on boot.",
  "3. Support's admin panel only reads Postgres ([ACME-431](https://example.com/acme/issues/ACME-431)), so anything outside Postgres needs a new admin endpoint before support can answer \"is my payment retrying?\".",
  "",
  "The on-call asked that nothing add more than 5 ms to the `payment_attempts` write path before the Dec 12 freeze. Writes run at 18 ms p95 today.",
].join("\n");
/** What each R_EARLIER turn says it finished, as its follow_needs_you (kind done) call. Invented. */
const R_EARLIER_DONE = [
  "Nothing needed: the decline flow is mapped and six codes are worth retrying.",
  "Nothing needed: #2141 holds the retry policy.",
  "Nothing needed: idempotency keys are in #2142.",
  "Nothing needed: the banner is in #2143.",
  "Nothing needed: the spike alert is in #2144.",
  "Nothing needed: guest receipts are in #2151 and #2152.",
];
const R_EARLIER = [
  ["ACME-412: retry declined card payments automatically. Start by reading how declines flow today.", [rpc("follow.enroll", { goal: "ACME-412 Retry declined card payments with idempotency keys, show the shopper, alert on spikes" }),
    msg("Declines come back from the gateway as one of 14 codes. Six of them are worth retrying:\n\n- `insufficient_funds`\n- `processing_error`\n- `try_again_later`\n- `issuer_unavailable`\n- `do_not_honor` (once)\n- `generic_decline` (once)\n\nThe rest are final. I'll write the policy against that list.")]],
  ["Good. Write the retry policy first, as its own PR.", [msg("Opened #2141: a `RetryPolicy` with three attempts at 1 min, 10 min and 1 h, and the six codes above.\n\n```ts\nexport const RETRY_AT_MIN = [1, 10, 60];\nexport const RETRYABLE = new Set([\"insufficient_funds\", \"processing_error\", \"try_again_later\", \"issuer_unavailable\"]);\n```")]],
  ["What stops a retry from charging twice?", [msg("An idempotency key per attempt: `order_id:attempt`. The gateway dedupes on it for 24 h, so a worker that crashes after the charge and retries the same attempt gets the first result back. That's #2142.")]],
  ["Show me what the shopper sees while it retries.", [msg("The order page gets a banner: \"We're retrying your payment. Next try in 9 minutes.\" Before and after:\n\n![the order page with the retry banner](https://example.com/acme/retry-banner.png)\n\nThat's #2143; the renders are on the card.")]],
  ["Alerts?", [msg("#2144 adds `checkout.retry.rate` and an alert when retries pass 4% of payments for 10 minutes. The threshold is a guess until we see a week of data; Q3 asks you for it.")]],
  ["Guest checkout too, please.", [msg("Started a second stack for guest receipts: #2151 sends the receipt after the retry settles, #2152 adds the retry line to it. #2152 conflicts with the receipt template change that merged this morning; I'll rebase after #2151's review.")]],
];
/**
 * subagents-idle only (invariant 316, a-subagent-count-is-the-tree-s): one invented workspace whose main agent ended its
 * turn and was signed off, with three subagents: one still running, one idle and one nested under the idle one. The shots step the clock past a day so the main agent has no inbox row, as an idle main agent the developer
 * signed off yesterday has none. Every name, number and title is invented.
 */
/**
 * agent-tree only (docs/client.md "The agents pill", invariant 907): one invented workspace whose main agent asks a decision while
 * a tree of subagents runs under it, three levels deep: a coordinator with two working children (one with a child of
 * its own), one asking for a permission and one done; a finished docs branch of four; a working webhook replay; five
 * done leaves at the top. Every name, number and line is invented.
 */
const AT_TREE = [
  { title: "Payments coordinator", prompt: "Coordinate the retry-table rollout.", waitFor: "running", steps: [msg("Rebasing #212 onto the new retry table, then the scheduler goes in."), bash("git rebase origin/main", "Successfully rebased"), { hold: true }] },
  { title: "Retry scheduler", parent: 0, prompt: "Load-test the retry scheduler.", waitFor: "running", steps: [msg("Let me run the 10x load test against staging first."), bash("pnpm load retry-scheduler --rate 10x", "p95 41 ms"), { hold: true }] },
  { title: "Backfill dry run", parent: 0, prompt: "Dry-run the payment_attempts backfill.", waitFor: "running", steps: [msg("The backfill needs a lock on staging's payment_attempts table."), bash("pnpm backfill:plan payment_attempts", "needs lock"), { permission: { name: "Bash", title: "Run the backfill on staging", input: { command: "pnpm backfill payment_attempts --env staging" } } }] },
  { title: "Index size check", parent: 0, prompt: "Measure the partial index size.", steps: [msg("The partial index on next_retry_at adds about 1.8 GB.")] },
  { title: "Rate limiter review", parent: 1, prompt: "Check the rate limiter under the scheduler's burst.", waitFor: "running", steps: [msg("Checking the limiter under the scheduler's burst of 400 retries a second."), bash("pnpm test limiter --burst 400", "pass 12"), { hold: true }] },
  { title: "Docs coordinator", prompt: "Write the retry docs.", steps: [msg("All five pages are written and linked from the payments index.")] },
  { title: "API reference", parent: 5, prompt: "Write the retry API reference.", steps: [msg("The API reference covers the three new retry endpoints.")] },
  { title: "Migration guide", parent: 5, prompt: "Write the migration guide.", steps: [msg("The migration guide walks through moving off the old retry flag.")] },
  { title: "Changelog entry", parent: 5, prompt: "Write the changelog entry.", steps: [msg("Changelog entry added under 4.2.0.")] },
  { title: "Webhook replay", prompt: "Replay last week's failed webhooks.", waitFor: "running", steps: [msg("Replaying last week's failed webhooks in batches of 500; 3,000 of 8,412 so far."), bash("pnpm webhooks:replay --since 7d", "3000/8412"), { hold: true }] },
  { title: "Fraud rules audit", prompt: "Audit the fraud rules for retries.", steps: [msg("No fraud rule blocks a second attempt on soft declines.")] },
  { title: "Currency rounding check", prompt: "Check rounding on retried charges.", steps: [msg("Retried charges round the same as first attempts in all 14 currencies.")] },
  { title: "Receipt template fix", prompt: "Fix the receipt template's retry line.", steps: [msg("The receipt now says \"Paid on the second try\" when a retry settles.")] },
  { title: "Refund path check", prompt: "Check refunds on retried charges.", steps: [msg("Refunds on retried charges go to the settled attempt only.")] },
  { title: "Load test report", prompt: "Write up the load test.", steps: [msg("Report written: the scheduler holds 10x at p95 41 ms.")] },
];
const AT_STATES = [
  { key: "at-tree", title: "Roll out payment retries", minute: 205, prompt: "Roll out the retry table and keep me posted.",
    steps: [rpc("follow.enroll", { goal: "Payment retries live behind the retry table" }),
      rpc("follow.needs-you", { kind: "decision", ask: "Lock payment_attempts on staging for the backfill (about 4 min), or copy the table first (about 40 min)?" }),
      msg("The retry table is in; the coordinator is rebasing #212. One call for you: lock the table or copy it.")],
    subagents: AT_TREE },
];
const SI_STATES = [
  { key: "si-idle", title: "Speed up the nightly invoice export", minute: 210, after: "signoff", prompt: "Split the invoice export into batches and tell me when it's done.",
    steps: [rpc("follow.enroll", { goal: "Nightly invoice export under 10 minutes" }), think("Three subagents can each take a batch range."),
      rpc("follow.needs-you", { kind: "done", ask: "Nothing needed: the batches are split and the subagents are running them." }),
      msg("Split the export into three batch ranges; the subagents are running them.")],
    subagents: [
      { title: "Batch 1 export", prompt: "Export invoices 1-40,000.", waitFor: "running", steps: [bash("pnpm export:invoices --from 1 --to 40000", "18,204 written"), { hold: true }] },
      { title: "Batch 2 export", prompt: "Export invoices 40,001-80,000.", steps: [msg("Exported 39,996 invoices in 6 min.")] },
      { title: "Checksum check", parent: 1, prompt: "Check batch 2's checksums.", steps: [msg("All 39,996 checksums match.")] },
    ] },
];
const R_STATES = [
  { key: "r-packed", title: "Retry failed card payments at checkout", minute: 196, prompt: "Keep going: the scheduler next, and tell me what you need from me.", waitFor: "running",
    // Each earlier turn ends the way the turn-end check asks (follow_needs_you, kind done). Without it the check queued
    // at each earlier turn's end goes out when the clock steps past the held "Keep going" turn, Paseo cancels that turn
    // to deliver it, and the cancel can read as the developer's Stop: "Follow-up is paused" tops Needs you.
    earlier: R_EARLIER.map(([prompt, steps], i) => ({ prompt, steps: [...steps, rpc("follow.needs-you", { kind: "done", ask: R_EARLIER_DONE[i] })] })),
    steps: [
      ...[2141, 2142, 2143, 2144].map((number, i, all) => rpc("follow.register-pr", { repo: "acme/storefront", number, stack: "Checkout retries", ...(i ? { parentNumber: all[i - 1] } : {}) })),
      rpc("follow.register-pr", { repo: "acme/storefront", number: 2160, stack: "Decline logging" }),
      ...[2151, 2152].map((number, i, all) => rpc("follow.register-pr", { repo: "acme/storefront", number, stack: "Guest receipts", ...(i ? { parentNumber: all[i - 1] } : {}) })),
      rpc("follow.obligation", { title: "Write the retry runbook for support", status: "done", evidence: "docs/runbooks/payment-retries.md, reviewed by support's lead." }),
      rpc("follow.obligation", { title: "Run the idempotency-key backfill after #2142 deploys", status: "waiting", afterPrs: ["acme/storefront#2142"] }),
      rpc("follow.obligation", { title: "Verify retry metrics in production", status: "waiting", afterPrs: ["acme/storefront#2144"] }),
      rpc("follow.obligation", { title: "Update the refund macro once guest receipts ship", status: "waiting", afterPrs: ["acme/storefront#2152"] }),
      rpc("follow.link-item", { ref: "https://example.com/acme/issues/ACME-431", title: "ACME-431 · Retry state survives deploys", why: "What Q1 decides" }),
      rpc("follow.link-item", { ref: "https://example.slack.com/archives/C0PAYMENTS/p1772614800000200", title: "#support-payments: charged twice on retry?", why: "Where support raised it" }),
      rpc("follow.link-item", { ref: "https://docs.acme.dev/payments/data-model", title: "Payments data model", why: "The tables a retry touches" }),
      rpc("follow.link-item", { ref: "https://claude.ai/artifact/acme-retry-states", title: "Retry states, drawn", why: "The state machine Q1 is about" }),
      rpc("follow.link-item", { ref: "https://github.com/acme/payments-sdk/pull/88", title: "acme/payments-sdk#88 · Expose decline codes", why: "The SDK change #2141 reads" }),
      // Q1 links the retry-store card, so it must exist first (viewRShots shows it again whole, at its age).
      rpc("follow.show", { id: "retry-store", title: "Where retry state could live", blocks: [{ type: "text", md: "The five options of Q1, measured on a staging copy." }] }),
      rpc("follow.ask-question", { title: "Where should retry state live while a payment waits for its next attempt?", question: R_BODY,
        background: "Support's runbook assumes an agent can see a payment's retry state in the admin panel.",
        links: [{ label: "Payments data model", url: "https://docs.acme.dev/payments/data-model" }, { label: "ACME-431", url: "https://example.com/acme/issues/ACME-431" }, { card: "retry-store" }], pr: "acme/storefront#2144",
        options: [
          { letter: "A", label: "Postgres: two columns on payment_attempts", consequence: "Add `next_retry_at` and `retry_count`, backfill in 10 k-row batches overnight, and index `WHERE next_retry_at IS NOT NULL`. One source of truth and the admin panel shows it for free; costs the 52-minute backfill and one more index on the busiest table." },
          { letter: "B", label: "Postgres: a separate payment_retries table", consequence: "A narrow table keyed by `payment_id`, written only by the retry worker. No backfill and no lock on `payment_attempts`; the admin panel needs one join and a small change in #2143, and two tables can disagree if the worker crashes between writes." },
          { letter: "C", label: "Redis sorted set, rebuilt when the worker starts", consequence: "`retry:due` scored by due time and rebuilt from `payment_attempts` on boot. Fastest to poll and no migration; a flush between boots delays retries until the next restart, and support can't see retry state without a new admin endpoint." },
          { letter: "D", label: "The gateway's own scheduled retries", consequence: "Hand retries to the gateway's `retry_schedule` and store only its webhook results. Least code on our side; we lose the shopper banner's \"next try in\" and pay 0.4 ¢ per scheduled retry." },
          { letter: "E", label: "Keep it in memory until the dashboards land", consequence: "Ship #2144 with in-process timers and come back to this later. The smallest change today; every deploy drops pending retries, about 40 payments a day, each retried by hand from the support queue." }],
        recommend: "B" }),
      rpc("follow.ask-question", { title: "Show the retry banner to guest shoppers too?", question: "Guests have no order page, only the confirmation screen and email. The banner can show on the confirmation screen for 10 minutes, or guests get a second email when the retry settles.",
        options: [{ letter: "A", label: "Banner on the confirmation screen" }, { letter: "B", label: "A second email when it settles" }], recommend: "A" }),
      rpc("follow.ask-question", { title: "Alert threshold for retry spikes?", question: "#2144 alerts when retries pass a share of payments for 10 minutes. Last week's peak was 2.7%.",
        options: [{ letter: "A", label: "4%" }, { letter: "B", label: "6%" }, { letter: "C", label: "Learn it from a week of data first" }], recommend: "A" }),
      rpc("follow.sync", { summary: "Retry policy merged; idempotency keys approved; banner's unit check failing; guest receipts in review.", milestone: { now: "Writing the retry scheduler", done: ["Retry policy", "Idempotency keys"], next: ["Shopper banner", "Spike alerts", "Guest receipts"] } }),
      msg("Policy merged and #2142 approved. #2143's unit check fails on the banner's countdown; the repair is queued. Three calls for you; Q1 decides the scheduler's storage."),
      think("Scheduler: poll `retry:due` or a Postgres index, depending on Q1."), bash("pnpm test retry-scheduler", "pass 31"), { hold: true }],
    helpers: [
      { title: "Retry metrics dashboard", prompt: "Build the retry metrics dashboard panels for #2144.", waitFor: "running",
        steps: [rpc("follow.sync", { summary: "Building panels.", milestone: { now: "Drawing the retry-rate panel" } }), tool("Edit", { type: "edit", filePath: "dashboards/checkout-retries.json" }), { hold: true }] },
      { title: "Decline code audit", prompt: "Check the gateway docs for decline codes we treat as final but could retry.",
        steps: [tool("Read", { type: "read", filePath: "docs/gateway/decline-codes.md" }), // Its links are what Follow-up finds on its own (passive extraction, shared/linked-extract.ts): view-r-resources'
          // "N more found" row. Never linked with link_item.
          msg("Two final codes could retry once: `card_velocity_exceeded` after 1 h and `pickup_card` never. Noted on ACME-431.\n\n" +
            "Sources: the gateway's own issue https://github.com/acme/gateway-docs/issues/57, the thread where risk agreed https://example.slack.com/archives/C0RISK/p1772618400000300, and the code table I drew https://claude.ai/artifact/acme-decline-table")] },
    ],
    // `subagents`: agents whose parent is the main agent (`parent` absent) or an earlier subagent (its index), by Paseo's
    // paseo.parent-agent-id label, as an agent's delegated children are.
    subagents: [
      { title: "Scheduler load test", prompt: "Load-test the retry scheduler at 10x today's declines.", waitFor: "running",
        steps: [tool("Read", { type: "read", filePath: "scripts/load/retry-scheduler.ts" }), bash("pnpm load retry-scheduler --rate 10x", "p95 41 ms"), { hold: true }] },
      { title: "Backfill dry run", prompt: "Dry-run the payment_attempts backfill on the staging copy and time it.",
        steps: [bash("pnpm backfill:dry-run payment_attempts", "52 min, 41.2 M rows"), msg("Dry run took 52 min for 41.2 M rows; no lock waits over 40 ms.")] },
      { title: "Index size check", parent: 1, prompt: "Measure the partial index size the backfill would add.",
        steps: [bash("psql -c 'select pg_size_pretty(...)'", "1.8 GB"), msg("The partial index on next_retry_at would be about 1.8 GB.")] },
    ] },
];
/**
 * view-r's ov-* shots only (invariant 295, an-overview-row-says-what-it-waits-on): a release workspace with nothing in
 * Needs you whose Overview would read like a raw dump. A 7-line goal; the main agent's milestone; twelve merged PRs in
 * four finished stacks (the open-stack count read "0 of 20"); nine octo/engine PRs whose maintainers start their checks
 * and one there in review (octo/engine is read-only: its maintainers merge); a bot's acme/shop bump with a failed check,
 * parked by a task with a re-check date; three own drafts (one with checks running); a conflict a task rebases and merges
 * after two of the drafts; five acme/registry PRs with checks running. The failed check and the conflict went to the
 * agent once (ovShots' seed step), so their repairs are settled. Every name, number and title is invented.
 */
const OV_ENGINE = [4601, 4602, 4603, 4604, 4605, 4606, 4607, 4608, 4609];
const OV_REGISTRY = [5901, 5902, 5903, 5904, 5905];
const OV_MERGED = [["Changelog", [5701, 5702, 5703]], ["Release scripts", [5704, 5705, 5706]], ["Version bump", [5707, 5708, 5709]], ["Docs site", [5710, 5711, 5712]]];
const OV_GOAL = [
  "Ship acme/shop 2.8.0: the new checkout flow, the plugin registry listing and the engine upgrade.",
  "The engine upgrade needs our fixes in octo/engine first; its maintainers start the checks and merge them.",
  "List every acme/shop plugin on acme/registry with its new manifest before the release notes go out.",
  "Keep the toolchain bump parked until the freeze lifts; nothing merges on a red build.",
  "Draft the release notes from the merged PRs and get them reviewed by the docs team.",
  "Cut the release branch once the engine PRs land, then tag 2.8.0 and publish the packages.",
  "Afterwards: watch the error rate for a day and roll back if checkout errors pass 1%.",
].join("\n");
function ovPulls() {
  const out = { _readOnly: ["acme/plugin-registry", "octo/engine"] };
  const engine = ["Expose the plugin hook registry", "Stable ids for render passes", "Async loader for plugin manifests", "Typed events for cart updates", "Drop the legacy config reader", "Cache compiled templates per locale", "Configurable retry for asset fetches", "Plugin sandbox memory cap", "Deterministic build output order"];
  OV_ENGINE.forEach((n, i) => { out[n] = { repo: "octo/engine", title: engine[i], state: "OPEN", author: "dana", reviewers: ["lin"], checks: [] }; });
  out[4610] = { repo: "octo/engine", title: "Document the plugin hook lifecycle", state: "OPEN", author: "dana", reviewers: ["lin"], checks: [ok("test"), ok("lint")] };
  const merged = ["Changelog generator", "Group changelog entries by area", "Link PRs in the changelog", "Release script dry run", "Sign release tarballs", "Publish packages in order", "Bump versions across packages", "Lockfile check in CI", "Version check on install", "Docs site 2.8 nav", "Migration guide for 2.8", "Docs search index"];
  OV_MERGED.flatMap(([, ns]) => ns).forEach((n, i) => { out[n] = { repo: "acme/shop", title: merged[i], state: "MERGED", mergedAt: `2026-03-0${1 + (i % 3)}T1${i % 10}:00:00Z`, author: "dana", checks: [ok("test"), ok("lint")] }; });
  out[5730] = { repo: "acme/shop", title: "Bump the toolchain from 4.2 to 5.0", state: "OPEN", author: "dependabot[bot]", reviewers: ["dana"], checks: [failed("test"), ok("lint")] };
  out[5741] = { repo: "acme/shop", title: "New checkout flow behind a flag", state: "OPEN", author: "dana", draft: true, checks: [ok("test"), ok("lint")] };
  out[5742] = { repo: "acme/shop", title: "Checkout flow analytics events", state: "OPEN", author: "dana", draft: true, checks: [ok("test"), ok("lint")] };
  out[5743] = { repo: "acme/shop", title: "Release notes for 2.8.0", state: "OPEN", author: "dana", draft: true, checks: [running("test"), ok("lint")] };
  out[5750] = { repo: "acme/shop", title: "Engine 3.0 adapter for plugins", state: "OPEN", author: "dana", conflict: true, reviewers: ["ravi"], checks: [ok("test"), ok("lint")] };
  const registry = ["List the checkout plugin", "List the reviews plugin", "List the wishlist plugin", "List the gift cards plugin", "List the store locator plugin"];
  OV_REGISTRY.forEach((n, i) => { out[n] = { repo: "acme/registry", title: registry[i], state: "OPEN", author: "dana", reviewers: ["kofi"], checks: [running("test"), ok("lint")] }; });
  // OV_HELD's PRs on acme/ledger: #6318 merged alone; the Rate table stack, #6319 in review under #6320, which conflicts
  // once Auto-send's baseline has read it.
  out[6318] = { repo: "acme/ledger", title: "Rate table schema", state: "MERGED", mergedAt: "2026-03-04T10:00:00Z", author: "dana", checks: [ok("test"), ok("lint")] };
  out[6319] = { repo: "acme/ledger", title: "Backfill rates from the old store", state: "OPEN", author: "dana", reviewers: ["mira"], checks: [ok("test"), ok("lint")] };
  out[6320] = { repo: "acme/ledger", title: "Read rates from the new table", state: "OPEN", author: "dana", reviewers: ["mira"], checks: [ok("test"), ok("lint")] };
  return out;
}
/** ov-held-*: a workspace with Auto-send on whose conflict fix is queued while the governor holds auto-sends (CPU). */
const OV_HELD = { key: "ov-held", title: "Move rates to the new table", minute: 188, flag: false, prompt: "Move the rate lookups onto the new rate table, as a stack on acme/ledger.",
  steps: [rpc("follow.enroll", { goal: "Move every rate lookup in acme/ledger onto the new rate table, then drop the old store." }),
    // #6318 merged on its own (a stacked child of a merged parent would add a restack repair beside the conflict's).
    rpc("follow.register-pr", { repo: "acme/ledger", number: 6318, stack: "Rate table schema" }),
    rpc("follow.register-pr", { repo: "acme/ledger", number: 6319, stack: "Rate table" }),
    rpc("follow.register-pr", { repo: "acme/ledger", number: 6320, stack: "Rate table", parentNumber: 6319 }),
    rpc("follow.sync", { summary: "The rate table stack is up; #6320 reads from the new table.", milestone: { now: "moving the rate lookups to the new table", done: ["Rate table schema"], next: ["Drop the old store"] } }),
    msg("The rate table stack is up: #6319 backfills, #6320 reads from the new table."),
    rpc("follow.needs-you", { kind: "done", ask: "Nothing needed: the stack is in review." })] };
/**
 * overview-v4 (fu-280, invariant 320): one invented workspace per shape the live survey found (numbers only, never a
 * real workspace): quiet (a goal and one agent, most workspaces), a few PRs, one big ask, busy (asks, stacks, helpers
 * and subagents), huge (60 PRs, 12 open), research (cards, no PRs); and R_STATES[0], the packed one every round used.
 * Every name, number and string is invented.
 */
const V4_HUGE_SERVICES = ["cart", "search", "checkout", "accounts", "catalog", "pricing", "orders", "shipping", "reviews", "wishlist", "gift-cards", "returns"];
function v4Pulls() {
  const out = {};
  // few: one stack of two on acme/ledger-ui.
  out[7101] = { repo: "acme/invoices", title: "CSV export endpoint for invoices", state: "OPEN", author: "dana", approved: true, reviewed: ["mira"], checks: [ok("test"), ok("lint")] };
  out[7102] = { repo: "acme/invoices", title: "Export button on the invoices page", state: "OPEN", author: "dana", base: "branch-7101", reviewers: ["mira"], checks: [running("test"), ok("lint")] };
  // big ask: one draft.
  out[7201] = { repo: "acme/help", title: "Search index for help articles (spike)", state: "OPEN", author: "dana", draft: true, checks: [ok("test")] };
  // busy: 17 PRs in 5 stacks on acme/billing.
  const busy = [
    ["Invoices", ["Move invoice models into billing/", "Invoice service behind an interface", "Invoice reads through the new service", "Drop invoice tables from the monolith"]],
    ["Payments", ["Payment adapter interface", "Card payments through the adapter", "Bank transfers through the adapter", "Remove the old payment helpers"]],
    ["Tax", ["Tax rules as data", "Tax rule loader with caching", "Tax tests against last year's invoices"]],
    ["Webhooks", ["Webhook signatures in billing", "Replay failed webhooks", "Webhook dashboard panel"]],
    ["Cleanup", ["Delete dead billing flags", "Rename billing env vars", "Billing README"]],
  ];
  let n = 7300;
  for (const [, titles] of busy) titles.forEach((title, i) => {
    n++;
    const state = i === 0 && n < 7310 ? "MERGED" : "OPEN";
    out[n] = { repo: "acme/billing", title, state, ...(state === "MERGED" ? { mergedAt: new Date(Date.now() - (2 + i) * 3_600_000).toISOString() } : {}), author: "dana", ...(i ? { base: `branch-${n - 1}` } : {}),
      ...(n === 7303 ? { checks: [failed("unit (invoices)"), ok("lint")] } : n === 7307 ? { conflict: true, checks: [ok("test"), ok("lint")] } : n === 7310 ? { approved: true, reviewed: ["ravi"], checks: [ok("test"), ok("lint")] } : n >= 7315 ? { draft: true, checks: [running("test"), ok("lint")] } : { reviewers: ["ravi"], checks: [ok("test"), ok("lint")] }) };
  });
  // huge: 60 PRs, a stack of five per service; the first four of each merged, the last open (12 open).
  let h = 7400;
  for (const svc of V4_HUGE_SERVICES) for (let i = 0; i < 5; i++) {
    h++;
    const open = i === 4;
    out[h] = { repo: `acme/${svc}`, title: ["Add the logger package", "Route request logs through it", "Structured error logs", "Drop the old log helper", "Log sampling for hot paths"][i] + ` (${svc})`, state: open ? "OPEN" : "MERGED",
      ...(open ? {} : { mergedAt: new Date(Date.now() - (30 - i) * 3_600_000).toISOString() }), author: "dana", ...(i ? { base: `branch-${h - 1}` } : {}),
      ...(open && svc === "checkout" ? { checks: [failed("integration"), ok("lint")], reviewers: ["kofi"] } : open && svc === "orders" ? { conflict: true, reviewers: ["kofi"], checks: [ok("test")] } : open && ["cart", "search", "catalog"].includes(svc) ? { approved: true, reviewed: ["kofi"], checks: [ok("test"), ok("lint")] } : open ? { reviewers: ["kofi"], checks: [running("test"), ok("lint")] } : { checks: [ok("test"), ok("lint")] }) };
  }
  return out;
}
const V4_BIG_ASK = [
  "The help center's search runs a `LIKE` query over 2,300 articles and misses anything phrased differently: last month 38% of searches ended with no click and 1,140 became tickets that an article already answered.",
  "",
  "Three ways to fix it, measured on a copy of the articles with last month's 9,800 queries replayed:",
  "",
  "1. **Postgres full-text search** (`tsvector` with a GIN index): finds 71% of the answered tickets' articles in the top 3. No new service; no typo tolerance and no synonyms unless we keep a list by hand.",
  "2. **A hosted search service**: 88% in the top 3, typo tolerance and synonyms built in. About $140 a month at our volume, a new vendor review, and articles sync through a webhook.",
  "3. **Embeddings in Postgres** (`pgvector`, one embedding per article section): 91% in the top 3 and it matches meaning, not words. Indexing costs about $3 a month; each query adds 120 ms for the embedding call, and we need a fallback when that call fails.",
  "",
  "The support team wants it before the March launch, when ticket volume doubles. The spike in #7201 has all three behind a flag.",
].join("\n");
const V4_STATES = [
  { key: "v4-quiet", title: "Tidy the onboarding email copy", minute: 30, flag: false, prompt: "Tighten the onboarding emails' copy and fix the broken links.", waitFor: "running",
    steps: [rpc("follow.enroll", { goal: "Tighten the three onboarding emails and fix their broken links." }),
      rpc("follow.sync", { summary: "Reading the three templates.", milestone: { now: "Reading the email templates" } }),
      tool("Read", { type: "read", filePath: "emails/onboarding/welcome.mjml" }), think("The second email links to a docs page that moved."), { hold: true }] },
  { key: "v4-few", title: "Add a CSV export to invoices", minute: 120, flag: false, prompt: "Add a CSV export to the invoices page, as a small stack.",
    steps: [rpc("follow.enroll", { goal: "Let finance export any month's invoices as CSV from the invoices page, with the same columns as the PDF." }),
      ...[7101, 7102].map((number, i, all) => rpc("follow.register-pr", { repo: "acme/invoices", number, stack: "CSV export", ...(i ? { parentNumber: all[i - 1] } : {}) })),
      rpc("follow.link-item", { ref: "https://example.com/acme/issues/ACME-77", title: "ACME-77 · Finance wants invoices as CSV", why: "The ask" }),
      rpc("follow.link-item", { ref: "https://docs.acme.dev/finance/invoice-columns", title: "Invoice columns", why: "What the CSV holds" }),
      rpc("follow.obligation", { title: "Tell finance once the export ships", new: true, status: "waiting", afterPrs: ["acme/invoices#7102"] }),
      rpc("follow.ask-question", { title: "Dates in the CSV as ISO or as the PDF shows them?", question: "The PDF prints `12 Mar 2026`; spreadsheets sort ISO (`2026-03-12`) correctly.", options: [{ letter: "A", label: "ISO dates" }, { letter: "B", label: "As the PDF shows them" }], recommend: "A" }),
      rpc("follow.sync", { summary: "Endpoint approved; the button is in checks.", milestone: { now: "Waiting on the button's checks", done: ["Export endpoint"] } }),
      msg("The endpoint is approved and the button is in checks. One call for you: date format.")] },
  { key: "v4-big-ask", title: "Pick the search for the help center", minute: 90, flag: false, prompt: "Find out why help center search misses and propose a fix.",
    steps: [rpc("follow.enroll", { goal: "Make help center search find the right article, so fewer tickets ask what an article already answers." }),
      rpc("follow.register-pr", { repo: "acme/help", number: 7201, stack: "Search spike" }),
      rpc("follow.link-item", { ref: "https://example.com/acme/issues/ACME-204", title: "ACME-204 · Help search misses rephrased questions", why: "The report" }),
      rpc("follow.link-item", { ref: "https://example.slack.com/archives/C0SUPPORT/p1772600000000100", title: "#support: search can't find the refund article", why: "Where support raised it" }),
      rpc("follow.link-item", { ref: "https://claude.ai/artifact/acme-search-replay", title: "Search replay results", why: "The three options, measured" }),
      rpc("follow.obligation", { title: "Replay last month's queries on the pick", new: true, status: "pending" }),
      rpc("follow.obligation", { title: "Vendor review if we pick the hosted service", new: true, status: "pending" }),
      rpc("follow.ask-question", { title: "Which search should the help center use?", question: V4_BIG_ASK, background: "Support's March launch doubles ticket volume.",
        links: [{ label: "Search replay results", url: "https://claude.ai/artifact/acme-search-replay" }], pr: "acme/help#7201",
        options: [
          { letter: "A", label: "Postgres full-text search", consequence: "No new service; 71% in the top 3. Synonyms by hand." },
          { letter: "B", label: "A hosted search service", consequence: "88% in the top 3; $140 a month and a vendor review." },
          { letter: "C", label: "Embeddings in Postgres", consequence: "91% in the top 3; 120 ms more a query and a fallback to build." },
          { letter: "D", label: "Full-text now, embeddings after the launch", consequence: "Ships this week at 71%; the embedding work moves to April." }],
        recommend: "C" }),
      rpc("follow.sync", { summary: "Three options measured; waiting on the pick.", milestone: { now: "Waiting on your pick", done: ["Replay harness", "Three spikes"] } }),
      msg("All three spikes are behind a flag in #7201 and measured on last month's queries. I need your pick before I build it properly.")] },
  { key: "v4-busy", title: "Split billing out of the monolith", minute: 240, flag: false, prompt: "Move billing out of the monolith into its own module, stack by stack.", waitFor: "running",
    steps: [rpc("follow.enroll", { goal: "Move billing (invoices, payments, tax, webhooks) out of the monolith into billing/, behind interfaces, with no change shoppers can see." }),
      ...[["Invoices", 7301, 4], ["Payments", 7305, 4], ["Tax", 7309, 3], ["Webhooks", 7312, 3], ["Cleanup", 7315, 3]].flatMap(([stack, first, len]) => Array.from({ length: len }, (_, i) => rpc("follow.register-pr", { repo: "acme/billing", number: first + i, stack, ...(i ? { parentNumber: first + i - 1 } : {}) }))),
      ...[["ACME-310", "Billing module plan"], ["ACME-311", "Payment adapter"], ["ACME-312", "Tax rules as data"]].map(([k, t]) => rpc("follow.link-item", { ref: `https://example.com/acme/issues/${k}`, title: `${k} · ${t}`, why: "Part of the split" })),
      rpc("follow.link-item", { ref: "https://docs.acme.dev/billing/module-boundaries", title: "Billing module boundaries", why: "What moves where" }),
      rpc("follow.link-item", { ref: "https://example.slack.com/archives/C0BILLING/p1772610000000100", title: "#billing: freeze dates for the split", why: "When we can merge" }),
      rpc("follow.link-item", { ref: "https://claude.ai/artifact/acme-billing-deps", title: "Billing dependency graph", why: "What still calls the monolith" }),
      ...["Run the invoice backfill on staging", "Check tax totals against last year", "Switch webhooks to the new signer", "Remove the old billing cron", "Update the on-call runbook", "Announce the split in #engineering"].map((title, i) => rpc("follow.obligation", { title, new: true, status: i < 2 ? "pending" : "waiting", ...(i >= 2 ? { afterPrs: [`acme/billing#${7312 + (i % 3)}`] } : {}) })),
      rpc("follow.ask-question", { title: "Keep the old invoice tables for a release?", question: "Dropping them in #7304 frees 40 GB; keeping them one release lets us roll back without a restore.", options: [{ letter: "A", label: "Keep them one release" }, { letter: "B", label: "Drop them now" }], recommend: "A" }),
      rpc("follow.ask-question", { title: "Who reviews the tax stack?", question: "Ravi has the payments stack; tax touches the finance reports.", options: [{ letter: "A", label: "Mira (finance reports)" }, { letter: "B", label: "Ravi, after payments" }, { letter: "C", label: "Kofi" }], recommend: "A" }),
      rpc("follow.ask-question", { title: "Merge webhooks before the freeze?", question: "The freeze starts Thursday; webhooks are in review and nothing else depends on them.", options: [{ letter: "A", label: "Yes, merge before it" }, { letter: "B", label: "After the freeze" }], recommend: "A" }),
      rpc("follow.sync", { summary: "Invoices and payments in review; tax next.", milestone: { now: "Moving tax rules into data", done: ["Invoice models", "Payment adapter"], next: ["Webhooks", "Cleanup"] } }),
      msg("Invoices and payments are up. #7303 fails a unit test and #7307 conflicts; both repairs are queued. Three calls for you."),
      bash("pnpm test billing/tax", "pass 112"), { hold: true }],
    helpers: [
      { title: "Tax tests", prompt: "Write tests that compare tax totals with last year's invoices.", waitFor: "running", steps: [bash("pnpm test billing/tax --update", "pass 40"), { hold: true }] },
      { title: "Webhook replay", prompt: "Build the failed-webhook replay.", steps: [msg("Replay is in #7313; it reads the dead-letter queue.")] },
    ],
    subagents: [
      { title: "Find monolith callers", prompt: "List every call into billing from the monolith.", waitFor: "running", steps: [bash("rg -l 'billing\\.' app/", "212 files"), { hold: true }] },
      { title: "Invoice backfill timing", prompt: "Time the invoice backfill on the staging copy.", steps: [msg("The backfill takes 18 min on staging.")] },
      { title: "Tax fixtures", prompt: "Export last year's invoices as fixtures.", steps: [msg("Exported 4,100 invoices.")] },
      { title: "Flag audit", parent: 0, prompt: "List billing flags nobody reads.", steps: [msg("Nine flags are dead.")] },
    ] },
  { key: "v4-huge", title: "Move every service to the new logger", minute: 300, flag: false, prompt: "Move all twelve services to the new logger package, one stack per service.",
    steps: [rpc("follow.enroll", { goal: "Every service logs through the new logger package: structured, sampled on hot paths, the old helper gone." }),
      ...V4_HUGE_SERVICES.flatMap((svc, s) => Array.from({ length: 5 }, (_, i) => rpc("follow.register-pr", { repo: `acme/${svc}`, number: 7401 + s * 5 + i, stack: `Logger · ${svc}`, ...(i ? { parentNumber: 7400 + s * 5 + i } : {}) }))),
      ...V4_HUGE_SERVICES.slice(0, 10).map(svc => rpc("follow.link-item", { ref: `https://docs.acme.dev/services/${svc}/logging`, title: `${svc} logging notes`, why: "Where its logs go" })),
      rpc("follow.link-item", { ref: "https://example.com/acme/issues/ACME-500", title: "ACME-500 · One logger everywhere", why: "The plan" }),
      ...["Turn sampling on in production", "Delete the old log helper package", "Update the logging guide", "Dashboards read the new fields", "Alert rules read the new fields", "Tell on-call about the new fields", "Remove the log shim", "Close ACME-500"].map((title, i) => rpc("follow.obligation", { title, new: true, status: i < 3 ? "waiting" : "pending", ...(i < 3 ? { afterPrs: ["acme/orders#7435"] } : {}) })),
      rpc("follow.ask-question", { title: "Sample hot paths at 1% or 10%?", question: "At 1% the log bill drops 60%; at 10%, 35%. Incidents last quarter needed about 5% to see the pattern.", options: [{ letter: "A", label: "1%" }, { letter: "B", label: "10%" }, { letter: "C", label: "5%" }], recommend: "C" }),
      rpc("follow.show", { id: "logger-progress", title: "Services on the new logger", blocks: [{ type: "table", columns: ["Service", "Merged", "Open"], rows: V4_HUGE_SERVICES.map(s => [s, "4 of 5", "sampling"]) }] }),
      rpc("follow.sync", { summary: "48 of 60 merged; sampling PRs open.", milestone: { now: "Sampling PRs for the last services", done: ["Logger package", "Request logs", "Error logs", "Old helper"], next: ["Sampling"] } }),
      msg("48 of 60 merged. #7415 fails integration and #7435 conflicts. One call for you: the sampling rate.")],
    helpers: [{ title: "Dashboards", prompt: "Point the dashboards at the new log fields.", steps: [msg("Six dashboards updated.")] }] },
  { key: "v4-research", title: "Compare vector databases for search", minute: 60, flag: false, prompt: "Compare three vector databases for product search and show me.",
    steps: [rpc("follow.enroll", { goal: "Pick a vector database for product search: measure recall, latency and cost on our catalog." }),
      rpc("follow.link-item", { ref: "https://docs.acme.dev/search/vector-requirements", title: "Vector search requirements", why: "What we need" }),
      rpc("follow.link-item", { ref: "https://example.com/acme/issues/ACME-640", title: "ACME-640 · Semantic product search", why: "The project" }),
      rpc("follow.show", { id: "vdb-recall", title: "Recall and latency on 1.2 M products", blocks: [{ type: "text", md: "Each run indexed the same 1.2 M product embeddings and replayed 5,000 real queries." }, { type: "table", columns: ["", "Recall@10", "p95 ms", "$/month"], rows: [["Engine A", "0.94", "38", "410"], ["Engine B", "0.91", "22", "260"], ["pgvector", "0.89", "61", "90"]], recommend: "Engine B" }] }),
      rpc("follow.show", { id: "vdb-latency", title: "Query latency by hour", blocks: [{ type: "chart", kind: "bars", labels: ["00", "04", "08", "12", "16", "20"], series: [{ name: "Engine A", values: [31, 29, 36, 41, 39, 33] }, { name: "Engine B", values: [19, 18, 22, 26, 24, 20] }] }] }),
      rpc("follow.show", { id: "vdb-next", title: "What's left before a pick", blocks: [{ type: "list", items: [{ state: "done", text: "Index the catalog in all three" }, { state: "done", text: "Replay 5,000 queries" }, { state: "running", text: "Filtered queries (brand + price)" }, { state: "todo", text: "Cost at 3x traffic" }] }] }),
      rpc("follow.ask-question", { title: "Weigh latency or recall more?", question: "Engine A finds more; Engine B answers in half the time for less.", options: [{ letter: "A", label: "Recall" }, { letter: "B", label: "Latency and cost" }], recommend: "B" }),
      rpc("follow.sync", { summary: "Three engines measured; filtered queries next.", milestone: { now: "Running filtered queries" } }),
      msg("All three are measured on the full catalog; the cards have the numbers.")] },
];
const OV_STATES = [
  { key: "ov-release", title: "Release acme/shop 2.8.0", minute: 199, flag: false, prompt: "Get 2.8.0 out: the engine PRs, the registry listings and the notes.",
    steps: [rpc("follow.enroll", { goal: OV_GOAL }),
      ...OV_MERGED.flatMap(([stack, ns]) => ns.map((number, i) => rpc("follow.register-pr", { repo: "acme/shop", number, stack, ...(i ? { parentNumber: ns[i - 1] } : {}) }))),
      ...[...OV_ENGINE, 4610].map(number => rpc("follow.register-pr", { repo: "octo/engine", number, stack: `Engine #${number}` })),
      rpc("follow.register-pr", { repo: "acme/shop", number: 5730, stack: "Toolchain bump" }),
      ...[5741, 5742, 5743].map(number => rpc("follow.register-pr", { repo: "acme/shop", number, stack: `Draft #${number}` })),
      rpc("follow.register-pr", { repo: "acme/shop", number: 5750, stack: "Engine adapter" }),
      ...OV_REGISTRY.map(number => rpc("follow.register-pr", { repo: "acme/registry", number, stack: `Registry #${number}` })),
      rpc("follow.obligation", { title: "Merge #5730 after the toolchain freeze", status: "pending", recheck: "2026-03-13", evidence: "The freeze lifts on Mar 13; the bump's test failure is the known 5.0 break the freeze holds back." }),
      rpc("follow.obligation", { title: "Rebase and merge #5750 last", status: "waiting", afterPrs: ["acme/shop#5741", "acme/shop#5742"], dependencyStage: "merged" }),
      rpc("follow.sync", { summary: "Engine PRs wait on octo/engine's maintainers; registry listings in checks.", milestone: { now: "getting 2.8.0 ready for release", done: ["Changelog", "Release scripts", "Version bump", "Docs site"], next: ["Tag 2.8.0"] } }),
      msg("The engine PRs wait on octo/engine's maintainers; the registry listings are in checks. The bump stays parked until the freeze lifts."),
      rpc("follow.needs-you", { kind: "done", ask: "Nothing needed: the engine PRs wait on their maintainers and the bump is parked." })] },
];
/**
 * phone-answer only (invariant 266, one-row-never-blanks-the-view): a workspace whose main agent asks one question
 * with two lettered options, a recommendation, a linked PR and a linked task (asked in the shot, once the task's id is
 * known), answered with A on a 390x844 phone. Every name and number is invented.
 */
const PA_STATES = [
  { key: "pa-ask", project: "app", title: "acme-ledger-export", minute: 205, prompt: "ACME-720: make the ledger export resumable.",
    steps: [rpc("follow.enroll", { goal: "ACME-720 Resumable ledger export" }),
      rpc("follow.register-pr", { repo: "example/app", number: 731, stack: "Ledger export" }),
      rpc("follow.obligation", { title: "Backfill the export cursor table", status: "waiting", afterPrs: ["example/app#731"] }),
      msg("The export now writes a cursor every 10 k rows.")] },
];
/**
 * question-layout only (invariant 254, a-question-reads-whole-in-either-layout): one workspace asking six questions
 * that cover the reader's cases: short with two options, short with five, a few lines with a note, a long paragraph with
 * two options, a long question with paragraphs, a list, links and five options with consequences, and long option
 * labels. Every name and number is invented.
 */
const qlLayoutAsk = (title, question, options, extra = {}) => rpc("follow.ask-question", { title, question, options: options.map((o, i) => ({ letter: "ABCDE"[i], ...(typeof o === "string" ? { label: o } : o) })), recommend: "A", ...extra });
const QL_LAYOUT_STATES = [
  { key: "ql-cases", project: "app", title: "acme-cache-eviction", minute: 200, prompt: "ACME-610: stop the cache dropping entries under load.",
    steps: [rpc("follow.enroll", { goal: "ACME-610 Cache eviction under load" }),
      qlLayoutAsk("Merge #612 now?", "Merge #612 now?", ["Yes", "No"]),
      qlLayoutAsk("Which region first?", "Which region gets the new cache first?", ["eu-west", "us-east", "ap-south", "sa-east", "All at once"]),
      qlLayoutAsk("Rename the data dir now?", "Rename the cache's data dir now? Old nodes keep reading the old path until their next restart, which is fine for a canary but not for every node at once.", ["Rename now", "Wait for the restart window"],
        { background: "The canary nodes restart nightly at 03:00 UTC; the rest restart on deploy." }),
      qlLayoutAsk("Where should the eviction timer run?", "The cache layer drops entries under load. I traced it to the eviction timer, which runs on the request thread. Moving it to a worker fixes the drops, but the worker needs its own config block and a restart of every node. Keeping the timer where it is and raising the cap hides the drops for now, at the cost of more memory per node. A third path rewrites the eviction as a lazy sweep on read, which needs no restart but touches every read path. The sweep also changes when memory is freed, so the dashboards will read differently for a week. Which way should I go?", ["Move it to a worker", "Raise the cap"]),
      qlLayoutAsk("How should the cache store expiry?", [
        "Each cached entry needs an expiry the sweep can read cheaply. Where it lives decides the migration, what the dashboards show and what a crash costs.",
        "",
        "From a staging copy of `acme-cache`:",
        "",
        "1. The `entries` table has about 12 M rows. Adding `expires_at` there (see the [cache data model](https://docs.acme.dev/cache/model)) means a backfill under live traffic: 18 min in the dry run.",
        "2. A sorted set (`cache:expiry`) pops due entries in O(log n), but a flush loses every pending expiry unless the worker rebuilds it on boot.",
        "3. The admin panel only reads Postgres, so anything outside it needs a new endpoint before support can see an entry's expiry.",
        "",
        "Nothing may add more than 3 ms to the read path before the freeze.",
      ].join("\n"), [
        { label: "A column on entries", consequence: "Add `expires_at`, backfill in 10 k-row batches overnight. One source of truth; costs the 18-minute backfill." },
        { label: "A separate expiries table", consequence: "Keyed by entry id, written only by the sweep. No backfill; two tables can disagree after a crash." },
        { label: "A sorted set, rebuilt on boot", consequence: "Fastest to pop; a flush delays expiry until the next restart." },
        { label: "Keep the TTL in the value", consequence: "No schema change; every read decodes the value to check it." },
        { label: "Leave it until the dashboards land", consequence: "The smallest change today; drops continue at about 40 an hour." }]),
      qlLayoutAsk("Which rollout for the worker?", "The worker change is ready. Pick how it reaches the fleet; each path trades speed for how much we learn before every node runs it.", [
        "Canary on two nodes for a day, then the rest of the fleet in one go",
        "Ten percent of nodes an hour, stopping automatically if drops rise",
        "Everything tonight in the maintenance window, with a rollback script ready"]),
      msg("The eviction fix is ready behind a flag. Six calls for you, Q4 and Q5 decide the design."),
      // The chat's card for Q5 (--ql-fit renders it): the turn ends by pointing at it.
      rpc("follow.needs-you", { kind: "decision", ask: "Pick how the cache stores expiry", questions: ["Q5"] })] },
];
/** view-r's eight cards: [id, title, hours before now, blocks]. Six current (one the open question points at), two old. */
const R_CARDS = () => {
  const pair = (n, label) => ({ type: "media", layout: "pairs", items: [{ src: `ui/after-${n}.png`, before: `ui/before-${n}.png`, label }] });
  return [
    ["retry-store", "Where retry state could live", 0.4, [{ type: "text", md: "The five options of Q1, measured on a staging copy." }, { type: "table", columns: ["", "Backfill", "Admin panel", "Crash cost"], rows: [["A · columns", "52 min", "free", "none"], ["B · table", "none", "one join", "rare drift"], ["C · Redis", "none", "new endpoint", "delay to reboot"], ["D · gateway", "none", "webhooks", "none"], ["E · memory", "none", "none", "40/day"]], recommend: "B" }]],
    ["rollout", "Rollout checklist · checkout retries", 0.1, [{ type: "list", items: [{ state: "done", text: "Retry policy behind a flag" }, { state: "done", text: "Idempotency keys on staging" }, { state: "running", text: "Banner on 5% of orders", detail: "312 shoppers so far" }, { state: "todo", text: "Alerts on in production" }, { state: "todo", text: "Flag on for everyone" }] }]],
    ["renders-2143", "Renders · #2143 retry banner", 1.5, [pair(4, "Order page"), pair(5, "Order page, phone"), { type: "text", md: "The countdown is the line #2143's unit check trips on." }]],
    ["retry-rate", "Retries per hour, last 24 h", 2.5, [{ type: "chart", kind: "bars", labels: ["00", "04", "08", "12", "16", "20"], series: [{ name: "retries", values: [14, 9, 31, 58, 47, 22] }, { name: "recovered", values: [11, 7, 24, 45, 39, 18] }] }]],
    ["decline-codes", "Decline codes we retry", 3.5, [{ type: "table", columns: ["Code", "Tries", "Recovered"], rows: [["insufficient_funds", 3, "41%"], ["processing_error", 3, "77%"], ["try_again_later", 3, "68%"], ["issuer_unavailable", 2, "52%"], ["do_not_honor", 1, "9%"]] }]],
    ["retry-explainer", "How a retry moves through checkout", 5, [{ type: "text", md: "## From decline to settled\n\n1. The gateway declines with a retryable code.\n2. The worker stores the attempt and its due time.\n3. The order page shows the banner with the next try.\n4. On success the order settles and the banner turns green; after the last try the shopper gets the failed-payment email.\n\nEvery attempt carries `order_id:attempt` as its idempotency key." }]],
    ["renders-2141", "Renders · #2141 retry policy settings", 50, [pair(6, "Settings")]],
    ["staging-check", "Staging check · retry policy", 52, [{ type: "list", items: [{ state: "done", text: "Decline 200 test cards" }, { state: "done", text: "Retries fire at 1, 10, 60 min" }, { state: "failed", text: "No double charges", detail: "2 duplicates before #2142" }] }]],
  ];
};

/**
 * view-r-panel only (invariant 225, the new view's side panel): four invented workspaces. Big: 14 questions, 4
 * merges waiting, 1 repair to send and a conflict (20 Needs-you entries); 20 PRs in 4 stacks plus 3 lone; 35 tasks;
 * the main agent, 5 helpers and 3 subagents; 12 linked items, a spec and 3 cards. Small: one question, one approved
 * PR, one agent. Working: nothing needs you, two agents running, a PR in checks and one in review. Quiet: nothing
 * needs you, the agent idle, both PRs merged. Every name, number and title is invented.
 */
const RP_STACKS = [
  ["Gateway client", [3101, 3102, 3103, 3104, 3105]],
  ["Gateway webhooks", [3111, 3112, 3113, 3114, 3115]],
  ["Refund flow", [3121, 3122, 3123, 3124]],
  ["Admin views", [3131, 3132, 3133]],
];
const RP_LONE = [3141, 3142, 3143];
const RP_QUESTIONS = [
  ["Cut over card payments in one deploy or by region?", ["One deploy behind the flag", "Region by region over a week"]],
  ["Keep the old gateway as a fallback for 30 days?", ["Yes, read-only", "No, remove it at cutover"]],
  ["Which webhook signature scheme do we verify first?", ["HMAC-SHA256 only", "Both schemes during the move"]],
  ["Refunds older than the cutover: old gateway or new?", ["Old gateway", "Migrate them"]],
  ["Store gateway customer ids on the account or the card?", ["Account", "Card"]],
  ["Retry webhooks we miss during a deploy?", ["Replay from the gateway's log", "Ignore and reconcile nightly"]],
  ["Show the new gateway's decline reason to shoppers?", ["Plain words only", "The raw code too"]],
  ["Timeout for the authorize call?", ["8 s", "15 s", "Learn it from a week of data"]],
  ["Let support issue partial refunds from the admin?", ["Yes", "Full refunds only"]],
  ["Alert when the new gateway's error rate passes?", ["1%", "3%"]],
  ["Run both gateways side by side in staging for a week?", ["Yes", "Two days is enough"]],
  ["Rename the gateway_v2 feature flag before launch?", ["Keep gateway_v2", "Rename to new_gateway"]],
  ["Charge the new fee to marketplace sellers now or next quarter?", ["Now", "Next quarter"]],
  ["Keep 3-D Secure on for returning shoppers?", ["Yes", "Only above 200 EUR"]],
];
const RP_TASKS = [
  "Write the cutover runbook", "Load-test authorize at twice peak", "Rotate the gateway API keys", "Back up the payment_methods table",
  "Ask finance for the new fee table", "Draft the shopper email about the move", "Map every decline code to plain words", "Verify webhook replay on staging",
  "Turn on the gateway_v2 flag for staff", "Check refund totals match after a day", "Remove the old SDK from the bundle", "Update the on-call dashboard",
  "Record a demo of the admin refund page", "Clean up unused currency settings", "Measure p95 of authorize in production", "Archive the legacy webhook queue",
  "Confirm PCI scope with security", "Translate the checkout error strings", "Add the gateway status page to the runbook", "Tag every payment with its gateway",
  "Rebuild the nightly reconciliation job", "Write the incident playbook for outages", "Pin the SDK version in CI", "Delete the test merchant accounts",
  "Send the launch note to support", "Review the fraud rules after cutover", "Drop the gateway_v1 columns", "Move saved cards in batches of ten thousand",
  "Watch the dispute rate for a week", "Close the old gateway contract", "Benchmark the tokenizer on phones", "Write tests for split refunds",
  "Check Apple Pay on the new gateway", "Teach the support bot the new refund rules", "Document the webhook retry window",
];
const RP_LINKS = [
  ["https://example.com/acme/issues/ACME-700", "ACME-700 · Move card payments to the new gateway"], ["https://example.com/acme/issues/ACME-701", "ACME-701 · Webhook signatures"],
  ["https://example.com/acme/issues/ACME-702", "ACME-702 · Refunds after cutover"], ["https://example.slack.com/archives/C0GATEWAY/p1772614800000300", "#payments-gateway: cutover plan"],
  ["https://example.slack.com/archives/C0SUPPORT/p1772614800000400", "#support: refund questions"], ["https://docs.acme.dev/payments/gateway-v2", "Gateway v2 integration guide"],
  ["https://docs.acme.dev/payments/webhooks", "Webhook events reference"], ["https://docs.acme.dev/payments/fees", "Fee table, new gateway"],
  ["https://claude.ai/artifact/acme-cutover-timeline", "Cutover timeline, drawn"], ["https://claude.ai/artifact/acme-decline-map", "Decline codes, old to new"],
  ["https://example.com/acme/issues/ACME-703", "ACME-703 · Admin refund page"], ["https://docs.acme.dev/payments/runbook", "Payments on-call runbook"],
];
const RP_STATES = [
  { key: "rp-big", title: "Move card payments to the new gateway", minute: 200, prompt: "Keep going on the cutover, and tell me what you need from me.", waitFor: "running",
    steps: [
      rpc("follow.enroll", { goal: "ACME-700 Move card payments to the new gateway: cut over by region, keep refunds working, retire the old webhooks" }),
      ...RP_STACKS.flatMap(([stack, numbers]) => numbers.map((number, i) => rpc("follow.register-pr", { repo: "acme/storefront", number, stack, ...(i ? { parentNumber: numbers[i - 1] } : {}) }))),
      ...RP_LONE.map(number => rpc("follow.register-pr", { repo: "acme/storefront", number, stack: { 3141: "SDK bump", 3142: "Refund rounding", 3143: "Gateway latency" }[number] })),
      ...RP_TASKS.map((title, i) => rpc("follow.obligation", { title, status: i < 6 ? "done" : i % 5 === 0 ? "working" : "waiting", ...(i % 4 === 1 && i >= 6 ? { afterPrs: [`acme/storefront#${3101 + (i % 5)}`] } : {}), ...(i < 6 ? { evidence: "Done and checked." } : {}) })),
      ...RP_LINKS.map(([ref, title]) => rpc("follow.link-item", { ref, title, why: "Background for the cutover" })),
      ...RP_QUESTIONS.map(([title, options]) => rpc("follow.ask-question", { title, question: `${title} The cutover plan depends on it.`, options: options.map((label, i) => ({ letter: "ABC"[i], label })), recommend: "A" })),
      rpc("follow.sync", { summary: "Gateway client half merged; webhooks in review; refunds waiting on decisions.", milestone: { now: "Wiring the refund flow to the new gateway", done: ["Gateway client", "Signature checks"], next: ["Refunds", "Admin views", "Cutover"] } }),
      msg("Twelve calls for you; the cutover order waits on the first two."), bash("pnpm test gateway", "pass 214"), { hold: true }],
    // Every helper is still at work, so the chat on screen (the last helper's) never shows a "Finished · No ask stated" card.
    helpers: [
      { title: "Webhook replay tool", prompt: "Build the webhook replay tool for missed events.", waitFor: "running", steps: [tool("Edit", { type: "edit", filePath: "tools/replay.ts" }), { hold: true }] },
      { title: "Refund reconciliation", prompt: "Reconcile refund totals between the gateways.", waitFor: "running", steps: [bash("pnpm reconcile --since 7d", "0 mismatches"), { hold: true }] },
      { title: "Decline code map", prompt: "Map the new gateway's decline codes to plain words.", waitFor: "running", steps: [msg("Mapped 41 codes; 3 have no plain-words match yet."), tool("Edit", { type: "edit", filePath: "payments/decline-codes.ts" }), { hold: true }] },
      { title: "Admin refund page", prompt: "Draft the admin refund page.", waitFor: "running", steps: [msg("Drafted the page; it waits on the partial-refund decision."), tool("Edit", { type: "edit", filePath: "admin/refunds.tsx" }), { hold: true }] },
      { title: "Fee table check", prompt: "Compare the old and new fee tables.", waitFor: "running", steps: [msg("New fees are 0.1 points lower on cards, higher on wallets."), bash("pnpm fees:diff --old v1 --new v2", "12 rows differ"), { hold: true }] },
    ],
    subagents: [
      { title: "Authorize load test", prompt: "Load-test authorize at twice peak.", waitFor: "running", steps: [bash("pnpm load authorize --rate 2x", "p95 212 ms"), { hold: true }] },
      { title: "Saved card migration dry run", prompt: "Dry-run the saved card migration.", steps: [msg("Dry run moved 120 k cards in 9 min.")] },
      { title: "Token format check", parent: 1, prompt: "Check the token format the migration writes.", steps: [msg("Tokens match the new gateway's format.")] },
    ] },
  { key: "rp-small", title: "Fix the receipt footer link", minute: 205, prompt: "Fix the broken link in the receipt footer.",
    // Each turn ends with needs_you (done, then a decision pointing at Q1), so no turn-end check lands in the chat as a prompt.
    earlier: [{ prompt: "Find out why the receipt footer link is broken.", steps: [
      rpc("follow.needs-you", { kind: "done", ask: "Nothing needed: the help page it pointed at was removed last week." }),
      msg("The footer points at /help/receipts, which was removed last week.")] }],
    steps: [rpc("follow.register-pr", { repo: "acme/storefront", number: 3201, stack: "Receipt footer" }),
      rpc("follow.ask-question", { title: "Point the footer at the help center or the contact page?", question: "The old link is gone. Which page should the receipt footer open?", options: [{ letter: "A", label: "Help center" }, { letter: "B", label: "Contact page" }], recommend: "A" }),
      rpc("follow.needs-you", { kind: "decision", ask: "Pick where the receipt footer points", questions: ["Q1"] }),
      msg("#3201 fixes the link and is approved; one call for you on where it points.")] },
  // Nothing needs you, but work is moving: two agents running, one PR in checks, one waiting on review.
  { key: "rp-working", title: "Add order notes to the packing slip", minute: 210, prompt: "Show the shopper's order note on the packing slip.", waitFor: "running", flag: false,
    steps: [rpc("follow.enroll", { goal: "Print the shopper's order note on every packing slip" }),
      rpc("follow.register-pr", { repo: "acme/storefront", number: 3301, stack: "Packing slip notes" }),
      rpc("follow.register-pr", { repo: "acme/storefront", number: 3302, stack: "Order note field" }),
      msg("#3302 is in review; #3301's checks are running. Laying out the note on the slip next."), tool("Edit", { type: "edit", filePath: "slips/packing.tsx" }), { hold: true }],
    helpers: [{ title: "Slip print preview", prompt: "Render packing slips with long notes to check they wrap.", waitFor: "running", steps: [bash("pnpm slips:preview --long-notes", "rendered 12 slips"), { hold: true }] }] },
  // Nothing needs you and nothing is moving: the agent is idle and every PR merged.
  { key: "rp-quiet", title: "Tidy the shipping rate cache", minute: 90, prompt: "Expire shipping rates after an hour instead of a day.", flag: false,
    steps: [rpc("follow.enroll", { goal: "Shipping rates expire after an hour" }),
      rpc("follow.register-pr", { repo: "acme/storefront", number: 3311, stack: "Rate cache" }),
      rpc("follow.register-pr", { repo: "acme/storefront", number: 3312, stack: "Rate cache metrics" }),
      // One task still waits (on a day of data), so the workspace isn't finished and no "declare Done" send is queued.
      rpc("follow.obligation", { title: "Check the rate cache hit rate after a day", status: "waiting" }),
      rpc("follow.needs-you", { kind: "done", ask: "Nothing needed: #3311 and #3312 merged and rates now expire after an hour." }),
      msg("Both PRs merged; rates expire after an hour now.")] },
];
/** sidebar-rows-empty: nothing needs you. One agent at work, one idle with its task waiting on a day of data. */
const SR_EMPTY_STATES = [
  { key: "sr-working", title: "Add gift wrap to checkout", minute: 40, prompt: "Offer gift wrap at checkout.", waitFor: "running", flag: false,
    steps: [rpc("follow.enroll", { goal: "Shoppers can add gift wrap at checkout" }), msg("Adding the gift wrap option to the cart summary next."), tool("Edit", { type: "edit", filePath: "checkout/summary.tsx" }), { hold: true }] },
  { key: "sr-quiet", title: "Shorten the coupon cache", minute: 95, prompt: "Expire coupon lookups after ten minutes.", flag: false,
    steps: [rpc("follow.enroll", { goal: "Coupon lookups expire after ten minutes" }),
      rpc("follow.obligation", { title: "Check the coupon cache hit rate after a day", status: "waiting" }),
      rpc("follow.needs-you", { kind: "done", ask: "Nothing needed: lookups now expire after ten minutes." }),
      msg("Lookups expire after ten minutes now.")] },
];
/** The fake GitHub's PRs for RP_STATES. */
const rpPrs = () => {
  const titles = { 3101: "Gateway v2 client and config", 3102: "Authorize through the new gateway", 3103: "Capture and void calls", 3104: "Map decline codes", 3105: "Feature flag for gateway_v2",
    3111: "Verify webhook signatures", 3112: "Store webhook events", 3113: "Replay missed webhooks", 3114: "Webhook metrics", 3115: "Drop legacy webhook handler",
    3121: "Refund through the new gateway", 3122: "Partial refunds", 3123: "Refund emails", 3124: "Refund reconciliation job",
    3131: "Admin payment view", 3132: "Admin refund button", 3133: "Admin gateway filter",
    3141: "Bump the payments SDK", 3142: "Fix currency rounding on refunds", 3143: "Log gateway latency", 3201: "Point the receipt footer at a live page",
    3301: "Print the order note on packing slips", 3302: "Add an order note field to checkout", 3311: "Expire shipping rates after an hour", 3312: "Count shipping rate cache hits" };
  const state = {
    3101: { state: "MERGED" }, 3102: { state: "MERGED" }, 3103: { approved: true, reviewed: ["ravi"] }, 3104: { reviewers: ["ravi"], checks: [failed("unit (gateway)"), ok("lint")] }, 3105: { draft: true, checks: [running("test"), ok("lint")] },
    3111: { state: "MERGED" }, 3112: { approved: true, reviewed: ["kofi"] }, 3113: { reviewers: ["kofi"] }, 3114: { reviewers: ["kofi"], conflict: true }, 3115: { draft: true },
    3121: { reviewers: [] }, 3122: { reviewers: ["ravi"] }, 3123: { reviewers: ["ravi"] }, 3124: { draft: true },
    3131: { reviewers: [] }, 3132: { reviewers: ["kofi"] }, 3133: { reviewers: ["kofi"] },
    3141: { approved: true, reviewed: ["ravi"] }, 3142: { approved: true, reviewed: ["kofi"] }, 3143: { reviewers: [] }, 3201: { approved: true, reviewed: ["ravi"] },
    3301: { reviewers: [], checks: [running("test"), running("lint")] }, 3302: { reviewers: ["kofi"] }, 3311: { state: "MERGED" }, 3312: { state: "MERGED" },
  };
  const base = {};
  for (const [, numbers] of RP_STACKS) numbers.forEach((n, i) => { if (i) base[n] = `branch-${numbers[i - 1]}`; });
  return Object.fromEntries(Object.entries(titles).map(([n, title]) => [n, { repo: "acme/storefront", title, state: "OPEN", author: "dana", checks: [ok("test"), ok("lint")], ...(base[n] ? { base: base[n] } : {}), ...state[n] }]));
};

/** review-mode only (a-no-review-repo-never-asks-for-review-or-merge): a PR with no reviewers in a reviewed repository. */
const REVIEW_MODE_STATES = [
  { key: "rm-audit", title: "Audit log export", minute: 180, prompt: "APP-190: export the audit log as CSV from the admin page.", flag: false,
    steps: [rpc("follow.enroll", { goal: "APP-190 Audit log export" }), rpc("follow.register-pr", { repo: "example/app", number: 246, stack: "Audit export" }),
      msg("Opened example/app#246; checks are running.")] },
];

/** pr-hover only (invariants 461, 462): a question naming one PR the Pull requests page lists (#2210) and one it doesn't (#2299). */
/** prs-drafts only: a question whose words link two draft PRs, for the PR link's hover preview. */
const DR_STATES = [
  { key: "dr-audit", title: "Audit export streaming", minute: 183, prompt: "Stream the audit export so big accounts don't time out.", flag: false,
    steps: [rpc("follow.enroll", { goal: "Stream the audit export" }),
      rpc("follow.ask-question", { title: "Keep the spike a draft?", question: "https://github.com/example/app/pull/2226 streams the export in chunks and https://github.com/example/app/pull/2212 tries a queue. Keep both as drafts until the load test, or mark the spike ready?", options: [{ letter: "A", label: "Keep both as drafts" }, { letter: "B", label: "Mark the spike ready" }], recommend: "A" }),
      msg("Two draft PRs for the export; one question for you.")] },
];
const PH_STATES = [
  { key: "ph-import", title: "CSV import cleanup", minute: 181, prompt: "Clean up the CSV import paths before the webhook work lands.", flag: false,
    steps: [rpc("follow.enroll", { goal: "One CSV import path" }),
      rpc("follow.ask-question", { title: "Wait for the webhook retries?", question: "https://github.com/example/app/pull/2210 changes the delivery queue this cleanup touches, and https://github.com/example/app/pull/2299 drops the old importer. Rebase on both, or go first?", options: [{ letter: "A", label: "Wait and rebase on both" }, { letter: "B", label: "Go first" }], recommend: "A" }),
      msg("Two open PRs touch the same code; one question for you.")] },
  // The workspace that owns #2210 waits on a question: the Pull requests pane names it beside Open workspace.
  { key: "ph-retries", title: "Webhook retry window", minute: 182, prompt: "Retry failed webhook deliveries with backoff.", flag: false,
    steps: [rpc("follow.enroll", { goal: "Webhook retries with backoff" }), rpc("follow.register-pr", { repo: "example/app", number: 2210, stack: "Webhook retries" }),
      rpc("follow.ask-question", { title: "Retry for 24 or 72 hours?", question: "Failed deliveries retry with backoff. Stop after 24 hours, or keep going for 72?" }),
      msg("Opened example/app#2210; one question on the retry window.")] },
];

/** own-repos only (own-repos-are-opt-in): a PR in a repository under the developer's GitHub login, beside an org's. */
const OWN_REPOS_STATES = [
  { key: "or-notes", title: "Notes search", minute: 184, prompt: "Add full-text search to the notes app.", flag: false,
    steps: [rpc("follow.enroll", { goal: "Full-text search in notes" }), rpc("follow.register-pr", { repo: "dana-dev/notes", number: 731, stack: "Notes search" }),
      msg("Opened dana-dev/notes#731; checks are running.")] },
];

/** who-merges only (a-pr-you-cant-merge-never-asks-you): a PR its repository's maintainers merge, and a merge row with its link. */
/** prs-send-fix (invariant 397): a tracked workspace that owns #2201, returned with changes, so its repair is queued (Auto-send off). */
const SF_STATES = [
  { key: "sf-audit", title: "Audit log off the request path", minute: 186, prompt: "APP-240: move the audit log writes off the request path.", flag: false,
    steps: [rpc("follow.enroll", { goal: "APP-240 Audit log off the request path" }), rpc("follow.register-pr", { repo: "example/app", number: 2201, stack: "Audit log writes" }),
      msg("Opened example/app#2201.")] },
];
/** rerun-checks (invariant 834): a tracked workspace owning #2301, whose required lint and optional docs-preview fail. */
const RC_STATES = [
  { key: "rc-exports", title: "CSV exports for invoices", minute: 184, prompt: "APP-251: add CSV exports to the invoices page.", flag: false,
    steps: [rpc("follow.enroll", { goal: "APP-251 CSV exports for invoices" }), rpc("follow.register-pr", { repo: "example/app", number: 2301, stack: "Invoice CSV export" }),
      msg("Opened example/app#2301.")] },
];
const WHO_MERGES_STATES = [
  { key: "wm-outside", title: "Registry listing", minute: 182, prompt: "List the acme-exports plugin in the plugin registry.", flag: false,
    steps: [rpc("follow.enroll", { goal: "List acme-exports in the plugin registry" }), rpc("follow.register-pr", { repo: "acme/plugin-registry", number: 290, stack: "Registry listing" }),
      msg("Opened acme/plugin-registry#290; the registry's maintainers merge it.")] },
  { key: "wm-merge", title: "Invoice CSV export", minute: 184, prompt: "APP-230: export invoices as CSV from the billing page.", flag: false,
    steps: [rpc("follow.enroll", { goal: "APP-230 Invoice CSV export" }), rpc("follow.register-pr", { repo: "example/app", number: 291, stack: "Invoice CSV" }),
      msg("Opened example/app#291; it's approved and green.")] },
];

/**
 * gitlab only (gitlab-writes-go-through-glab, invariant 336): GitLab merge requests on an invented host, read by the real
 * worker through the fake glab (tests/fixtures/fake-glab.mjs over GL_FIXTURE): an approved, mergeable MR registered by
 * its URL, and a two-MR stack whose bottom has a failed job and an open discussion.
 */
const GL_REPO = "gitlab.acme.dev/platform/web/app";
const GL_URL = `https://${GL_REPO}`;
const GL_STATES = [
  { key: "gl-ready", title: "Export retries", minute: 186, prompt: "Retry failed invoice exports, on the GitLab project.", flag: false,
    steps: [rpc("follow.enroll", { goal: "Retry failed invoice exports" }), rpc("follow.register-pr", { url: `${GL_URL}/-/merge_requests/41`, stack: "Export retries" }),
      msg("Opened !41 with glab mr create; it's approved and its pipeline passed.")] },
  { key: "gl-stack", title: "Payload signatures", minute: 188, prompt: "Sign outgoing webhooks, split into two merge requests.", flag: false,
    steps: [rpc("follow.enroll", { goal: "Sign outgoing webhooks" }), rpc("follow.register-pr", { url: `${GL_URL}/-/merge_requests/57`, stack: "Payload signatures" }),
      rpc("follow.register-pr", { url: `${GL_URL}/-/merge_requests/58`, stack: "Payload signatures", parentNumber: 57 }),
      msg("Opened !57 and !58; the unit job failed on !57.")] },
];
/** The fake glab's answers for GL_STATES: every string and number invented. */
function glFixture() {
  const id = "projects/platform%2Fweb%2Fapp";
  const at = new Date(BASE - 40 * 60_000).toISOString();
  const mr = (iid, o) => ({ iid, title: o.title, web_url: `${GL_URL}/-/merge_requests/${iid}`, state: "opened", sha: o.sha, source_branch: o.branch, target_branch: o.target ?? "main", draft: false, has_conflicts: false,
    detailed_merge_status: o.status, merge_status: "can_be_merged", merge_when_pipeline_succeeds: false, updated_at: at, merged_at: null, closed_at: null, merge_commit_sha: null,
    head_pipeline: { id: o.pipeline, sha: o.sha, status: o.pipelineStatus }, author: { username: "dana.dev" }, reviewers: (o.reviewers ?? []).map(username => ({ username })) });
  const job = (n, name, status) => ({ id: n, name, status, allow_failure: false, stage: "test" });
  return {
    [`gitlab.acme.dev ${id}`]: { id: 4242, default_branch: "main", path_with_namespace: "platform/web/app" },
    [`gitlab.acme.dev ${id}/merge_requests/41`]: mr(41, { title: "Retry failed invoice exports", sha: "4a1c9e0", branch: "feat/export-retries", status: "mergeable", pipeline: 9101, pipelineStatus: "success", reviewers: ["jane.doe"] }),
    [`gitlab.acme.dev ${id}/merge_requests/41/approvals`]: { approved: true, approvals_left: 0, approved_by: [{ user: { username: "jane.doe" } }] },
    [`gitlab.acme.dev ${id}/merge_requests/41/discussions`]: [],
    [`gitlab.acme.dev ${id}/pipelines/9101/jobs`]: [job(1, "lint", "success"), job(2, "unit", "success"), job(3, "build", "success")],
    [`gitlab.acme.dev ${id}/merge_requests/57`]: mr(57, { title: "Sign webhook payloads", sha: "57b2d11", branch: "feat/webhook-sign", status: "ci_must_pass", pipeline: 9201, pipelineStatus: "failed", reviewers: ["jane.doe"] }),
    [`gitlab.acme.dev ${id}/merge_requests/57/approvals`]: { approved: false, approvals_left: 1, approved_by: [] },
    [`gitlab.acme.dev ${id}/merge_requests/57/discussions`]: [{ id: "d-57", notes: [{ id: 1, resolvable: true, resolved: false, created_at: at, updated_at: at, body: "An invented review note." }] }],
    [`gitlab.acme.dev ${id}/pipelines/9201/jobs`]: [job(1, "lint", "success"), job(2, "unit", "failed")],
    [`gitlab.acme.dev ${id}/merge_requests/58`]: mr(58, { title: "Verify signatures in the receiver", sha: "58c3e22", branch: "feat/webhook-verify", target: "feat/webhook-sign", status: "ci_still_running", pipeline: 9202, pipelineStatus: "running" }),
    [`gitlab.acme.dev ${id}/merge_requests/58/approvals`]: { approved: false, approvals_left: 1, approved_by: [] },
    [`gitlab.acme.dev ${id}/merge_requests/58/discussions`]: [],
    [`gitlab.acme.dev ${id}/pipelines/9202/jobs`]: [job(1, "lint", "success"), job(2, "unit", "running")],
  };
}

/** reviewers-click only (a-click-on-add-reviewers-asks): four workspaces of five PRs without reviewers, one per theme and size. */
const REVIEWERS_CLICK_STATES = [
  ["rc-panel-light", "Invoice exports", 280], ["rc-panel-dark", "Webhook retries", 285], ["rc-phone-light", "Admin search", 290], ["rc-phone-dark", "Usage alerts", 295],
].map(([key, title, first], i) => {
  const prs = ["Add the model", "Wire the API route", "Add the admin view", "Write the docs page", "Add the e2e test"].map((t, j) => [first + j, `${title}: ${t.toLowerCase()}`]);
  return { key, title, minute: 170 + i, prompt: `APP-${210 + i}: ${title.toLowerCase()}, split into five small PRs.`, flag: false, prs,
    steps: [rpc("follow.enroll", { goal: `APP-${210 + i} ${title}` }), ...prs.map(([n]) => rpc("follow.register-pr", { repo: "example/app", number: n, stack: `${title} ${n}` })),
      msg(`Opened example/app#${first} through #${first + 4}; each is ready for review.`)] };
});

/** merge-click only (a-click-on-merge-merges): a three-PR stack, all approved, so its top PR's Merge names all three. */
const MERGE_CLICK_STATES = [
  { key: "mc-stack", title: "Export filters", minute: 178, prompt: "APP-198: filter invoice exports by date range in the admin page.", flag: false,
    steps: [rpc("follow.enroll", { goal: "APP-198 Export filters" }), rpc("follow.register-pr", { repo: "example/app", number: 250, stack: "Export filters" }),
      rpc("follow.register-pr", { repo: "example/app", number: 251, stack: "Export filters", parentNumber: 250 }),
      rpc("follow.register-pr", { repo: "example/app", number: 252, stack: "Export filters", parentNumber: 251 }),
      msg("Opened example/app#250, #251 and #252; all three are approved.")] },
  // The light panel's click: one approved PR, so its done shot shows the header, row and Activity agreeing.
  { key: "mc-receipts", title: "Receipt PDFs", minute: 179, prompt: "APP-201: attach a PDF receipt to every paid invoice email.", flag: false,
    steps: [rpc("follow.enroll", { goal: "APP-201 Receipt PDFs" }), rpc("follow.register-pr", { repo: "example/app", number: 255, stack: "Receipt PDFs" }),
      msg("Opened example/app#255; it's approved and green.")] },
  // The dark phone's click: Home's detail pane drops the ask with the toast.
  { key: "mc-digest", title: "Invoice digest", minute: 180, prompt: "APP-202: send a weekly digest of paid invoices.", flag: false,
    steps: [rpc("follow.enroll", { goal: "APP-202 Invoice digest" }), rpc("follow.register-pr", { repo: "example/app", number: 256, stack: "Invoice digest" }),
      msg("Opened example/app#256; it's approved and green.")] },
];

/** closed-settled only (closed-prs-are-settled): every stack closed; and merged + closed + open mixed. */
const CLOSED_SETTLED_STATES = [
  { key: "cs-closed", title: "Legacy importer", minute: 181, prompt: "APP-210: import legacy CSV files, or drop the importer if the rates cache covers it.", flag: false,
    steps: [rpc("follow.enroll", { goal: "APP-210 Legacy importer" }),
      rpc("follow.register-pr", { repo: "example/app", number: 301, stack: "Legacy importer" }),
      rpc("follow.register-pr", { repo: "example/app", number: 302, stack: "Legacy importer", parentNumber: 301 }),
      rpc("follow.register-pr", { repo: "example/app", number: 303, stack: "Legacy importer", parentNumber: 302 }),
      rpc("follow.register-pr", { repo: "example/app", number: 304, stack: "Rates cache" }),
      rpc("follow.register-pr", { repo: "example/app", number: 305, stack: "Rates cache", parentNumber: 304, disposition: "Superseded by the shared cache" }),
      msg("Closed #301 to #305: the importer isn't needed after all.")] },
  { key: "cs-mixed", title: "Ledger export", minute: 182, prompt: "APP-211: export the ledger as CSV and email the link.", flag: false,
    steps: [rpc("follow.enroll", { goal: "APP-211 Ledger export" }),
      rpc("follow.register-pr", { repo: "example/app", number: 311, stack: "Ledger export" }),
      rpc("follow.register-pr", { repo: "example/app", number: 312, stack: "Ledger export", parentNumber: 311 }),
      rpc("follow.register-pr", { repo: "example/app", number: 313, stack: "Ledger export", parentNumber: 312 }),
      rpc("follow.register-pr", { repo: "example/app", number: 314, stack: "Ledger export", parentNumber: 312 }),
      rpc("follow.register-pr", { repo: "example/app", number: 315, stack: "Batch writer spike" }),
      rpc("follow.register-pr", { repo: "example/app", number: 316, stack: "Batch writer spike", parentNumber: 315 }),
      msg("#311 and #312 merged, #313 closed, #314 is in review.")] },
];

/** done-brief only (a-done-brief-is-never-an-ask): the agent's turn ends "nothing needed" while its PR's merge flags the row. */
const DONE_BRIEF = [
  { key: "db-merged", title: "Export streaming", minute: 177, prompt: "APP-195: stream large invoice exports instead of building them in memory.",
    steps: [rpc("follow.enroll", { goal: "APP-195 Stream large invoice exports" }), rpc("follow.register-pr", { repo: "example/app", number: 240, stack: "Export streaming" }),
      msg("#240 is merged: large exports stream now."),
      rpc("follow.needs-you", { kind: "done", ask: "Nothing needed: #240 is merged and exports stream." })] },
  // a-done-card-is-never-answered: a turn ends "nothing needed", then the developer sends the next task. The first card
  // stays the muted Nothing needed line; it never reads "You replied · Answered".
  { key: "db-next", title: "Receipt footer link", minute: 176, flag: false,
    earlier: [{ prompt: "Find out why the receipt footer link is broken.", steps: [
      msg("The footer points at /help/receipts, which was removed last week."),
      rpc("follow.needs-you", { kind: "done", ask: "Nothing needed: the help page it pointed at was removed last week." })] }],
    prompt: "Point the receipt footer at the help center.",
    steps: [msg("The footer now opens the help center."), rpc("follow.needs-you", { kind: "done", ask: "Nothing needed: the footer opens the help center." })] },
];

/**
 * replied-open only (invariant 280, a-card-never-says-answered-while-its-question-is-open): a turn ends on a decision
 * stored as Q1, then the developer writes about something else. The card stays open with its options; in the second
 * workspace the agent then records the answer (record_answer) and the card reads answered with the choice.
 */
const RO_DECISION = rpc("follow.needs-you", { kind: "decision", ask: "Choose where the nightly ledger export lands",
  decisions: [{ question: "Which bucket gets the nightly ledger export?", options: [{ label: "The cold archive", consequence: "Cheapest; restores take an hour" }, { label: "The shared reports bucket", consequence: "Finance can open it directly" }], recommend: 0 }] });
const RO_STATES = [
  // The unrelated turn is held running: the card right after the message, before any turn end replaces it.
  { key: "ro-open", title: "Nightly ledger export", minute: 175, flag: false, waitFor: "running",
    earlier: [{ prompt: "APP-301: set up the nightly ledger export.", steps: [rpc("follow.enroll", { goal: "APP-301 Nightly ledger export" }), msg("The export job runs at 02:00 and writes one CSV per day."), RO_DECISION] }],
    prompt: "Unrelated: rename the staging banner to Preview.",
    steps: [msg("Renaming the staging banner to Preview."), tool("Bash", { type: "shell", command: "pnpm test banner --reporter=dot" }, "running"), { hold: true }] },
  { key: "ro-recorded", title: "Ledger export bucket", minute: 174, flag: false,
    earlier: [{ prompt: "APP-302: set up the nightly ledger export.", steps: [rpc("follow.enroll", { goal: "APP-302 Nightly ledger export" }), msg("The export job runs at 02:00 and writes one CSV per day."), RO_DECISION] }],
    prompt: "Archive is fine, finance can ask when they need a file.",
    steps: [rpc("follow.record-answer", { id: "Q1", choice: "A", words: "Finance asks when they need a file" }), msg("Recorded: the export goes to the cold archive.")] },
  // An Action card, then an unrelated message (held running): the card stays open with Done and Reply.
  { key: "ra-open", title: "Staging key rotation", minute: 173, flag: false, waitFor: "running",
    earlier: [{ prompt: "APP-303: rotate the staging signing key.", steps: [rpc("follow.enroll", { goal: "APP-303 Rotate the staging signing key" }), msg("The new key is generated; the vault entry needs a person with vault access."),
      rpc("follow.needs-you", { kind: "action", ask: "Paste the new staging signing key into the vault entry acme/staging/signing" })] }],
    prompt: "Unrelated: the onboarding email has a typo in the footer.",
    steps: [msg("Fixing the footer typo in the onboarding email."), tool("Bash", { type: "shell", command: "pnpm test onboarding-email --reporter=dot" }, "running"), { hold: true }] },
];

/** A fixture agent in workspace `w`. The client's socket can be between reconnects (the crawling clock): that one error is retried for up to 20 s. */
/**
 * A main agent's own title, as Paseo would name it from its first prompt, never the workspace's
 * (`a-fixture-agent-has-its-own-title`). 2026-12-05: every fixture main agent took its workspace's title, so a row or
 * header that names the agent beside its workspace read "Billing retries › Billing retries" in renders, or hid the
 * agent line as a repeat, which a real workspace never does. A spec's `agentTitle` wins; otherwise the prompt's first
 * clause without its issue key, at most six words, ending on a content word.
 */
const SOFT_END = new Set(["a", "an", "the", "to", "for", "with", "and", "or", "of", "in", "on", "new", "as", "at", "by"]);
// Clicks an agent tab by its label. Paseo's tab row (0.21) starts with an opacity-0 copy of every label, used to
// measure them, at the row's top-left; Playwright counts opacity 0 as visible, so `.filter({ visible: true }).first()`
// picked the copy and every click landed on the real tab above it until the 10 s timeout (2026-12-13, rn-panel/rn-tab
// whenever a workspace opened on its other agent's tab). Skip any label under an opacity-0 ancestor.
async function clickWorkspaceTab(page, title) {
  const labels = page.getByTestId("workspace-tabs-row").getByText(title, { exact: true });
  await labels.first().waitFor({ timeout: 10_000 });
  const shown = await labels.evaluateAll(els => els.findIndex(el => {
    for (let n = el; n; n = n.parentElement) if (getComputedStyle(n).opacity === "0") return false;
    return el.getClientRects().length > 0;
  }));
  if (shown < 0) throw new Error(`no shown workspace tab "${title}"`);
  await labels.nth(shown).click({ timeout: 10_000 });
}

function agentTitleFor(spec) {
  if (spec.agentTitle) return spec.agentTitle;
  const clause = String(spec.prompt ?? "").replace(/^[A-Z][A-Z0-9]+-\d+:\s*/, "").split(/[.,;:!?]|\s(?:then|and then|so)\s/)[0].trim();
  const words = clause.split(/\s+/).filter(Boolean).slice(0, 6);
  while (words.length > 2 && SOFT_END.has(words.at(-1).toLowerCase())) words.pop();
  const title = words.join(" ");
  const named = title ? title[0].toUpperCase() + title.slice(1) : "";
  return named && named.toLowerCase() !== String(spec.title).toLowerCase() ? named : `${spec.title} work`;
}
/** The scripted agents' provider. They stand in for Claude Code, so the daemon counts it as running Follow-up's Stop hook
 * (FOLLOW_UP_HOOKED_PROVIDERS, server/turn-end.ts): a turn-end check is never drawn as the developer's own bubble. */
const FIXTURE_PROVIDER = "followup-fixture/fixture";
async function createFixtureAgent(w, title) {
  for (let tries = 0; ; tries++) {
    try { return await w.agents.create({ config: { provider: FIXTURE_PROVIDER, model: "fixture", modeId: "default" }, title }); }
    catch (error) { if (tries >= 20 || !/Transport not connected/.test(String(error?.message))) throw error; await new Promise(r => setTimeout(r, 1000)); }
  }
}
async function seed({ call, home }) {
  // A fixed (empty) project folder: Paseo derives the project's avatar color from it, so a random temp path would
  // recolor the sidebar on every run.
  // Two projects, so the sidebar and Quiet's folds don't read as one repo.
  const repos = {};
  // New (`--only new`) starts worktrees, so its projects are Git repositories on main, in folders of their own.
  for (const name of ["app", "web", ...(wants("repo-ops") ? ["ops"] : []), ...(only.includes("updates") ? ["lab", "ops", "docs"] : [])]) {
    repos[name] = join(tmpdir(), only.includes("pr-now") ? "follow-up-shots-fixture-pr-now" : only.includes("new") ? "follow-up-shots-fixture-new" : "follow-up-shots-fixture", name); await fs.mkdir(repos[name], { recursive: true });
    if ((only.includes("new") || only.includes("pr-now")) && !existsSync(join(repos[name], ".git"))) {
      const git = (...a) => exec("git", ["-C", repos[name], ...a], { timeout: 30000 });
      await git("init", "-q", "-b", "main");
      if (only.includes("pr-now")) await git("remote", "add", "origin", `https://github.com/example/${name}.git`); await fs.writeFile(join(repos[name], "README.md"), `# example/${name}\n`);
      await git("add", "."); await git("-c", "user.name=Dana", "-c", "user.email=dana@example.com", "commit", "-q", "-m", "init");
    }
    // --parity-review: "app" has its own icon (an invented mark), so Paseo 0.21's ProjectIcon shows a real one beside
    // "web"'s lettered square (invariant 480). The folder is fixed and shared, so every other run removes it again.
    const favicon = join(repos[name], "favicon.svg");
    if (name === "app" && argv.includes("--parity-review")) await fs.writeFile(favicon, '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="#2f7d6d"/><path d="M9 22 16 8l7 14z" fill="#f4efe2"/></svg>\n');
    else await fs.rm(favicon, { force: true });
    // New's projects name their repository (example/<name>), as a real checkout does, so words can name a project by
    // owner/repo (the-words-name-the-project: "app" and "web" alone are too generic to drive the guess).
    if (only.includes("new")) {
      const git = (...a) => exec("git", ["-C", repos[name], ...a], { timeout: 30000 });
      await git("remote", "get-url", "origin").catch(() => git("remote", "add", "origin", `https://github.com/example/${name}.git`));
    }
  }
  // review-mode: someone reviews example/app, so its PR without reviewers asks for them.
  if (wants("reviewer-ravi")) await call("follow.save-reviewers", { repo: "example/app", reviewers: [{ login: "ravi", name: "Ravi" }] });
  // reviewers-click: Ravi and Mina review example/app, so each PR's row reads "Add reviewers to #N: Ravi and Mina".
  if (only.includes("group-alike")) await call("follow.save-reviewers", { repo: "example/app", reviewers: [{ login: "alice", name: "alice" }, { login: "bob", name: "bob" }] });
  if (only.includes("reviewers-click")) await call("follow.save-reviewers", { repo: "example/app", reviewers: [{ login: "ravi", name: "Ravi" }, { login: "mina", name: "Mina" }] });
  const specs = [...(only.includes("sidebar-rows-empty") ? SR_EMPTY_STATES : []), ...WORKSPACES.filter(w => !only.includes("sidebar-rows-empty")).filter(w => !(only.includes("pr-now") || only.includes("prs-load")) || ["audit", "billing"].includes(w.key)).filter(w => !(argv.includes("--rename-fixup-review") || only.includes("local-titles")) || ["audit", "billing"].includes(w.key)), ...(wants("needs-you-states") || PASTE_LIKE(only) ? NEEDS_YOU_STATES : []), ...(only.includes("done-brief") ? DONE_BRIEF : []), ...(only.includes("replied-open") ? RO_STATES : []), ...(only.includes("closed-settled") ? CLOSED_SETTLED_STATES : []), ...(wants("pick-notes-states") ? PICK_NOTES : []), ...(only.includes("review-mode") || only.includes("pr-link") || (only.includes("pr-hover") || only.includes("prs-load")) ? REVIEW_MODE_STATES : []), ...((only.includes("pr-hover") || only.includes("prs-load")) ? PH_STATES : []), ...(only.includes("sending") ? SENDING_STATES : []), ...(only.includes("merge-click") || only.includes("dismiss") || only.includes("instant-remove") ? MERGE_CLICK_STATES : []), ...(only.includes("reviewers-click") ? REVIEWERS_CLICK_STATES : []), ...(only.includes("pr-scale") ? PR_SCALE_STATES : []), ...(only.includes("batch-churn") ? BATCH_CHURN_STATES : []), ...(only.includes("scheduled-tasks") ? SCHEDULED_STATES : []), ...(only.includes("paged-lists") ? PAGED_STATES : []), ...(only.includes("now-line") || only.includes("spinner-phase") ? NOW_LINE_STATES : []), ...(only.includes("coordination-load") ? CL_STATES : []), ...(only.includes("note-turns") ? NT_STATES : []), ...(only.includes("peek") ? PEEK_STATES : []), ...(only.includes("steps-md") ? STEPS_MD_STATES : []), ...(only.includes("chat-images") ? CHAT_IMG_STATES : []), ...(only.includes("chat-section") ? RS_STATES : []), ...(only.includes("pr-now") ? PR_NOW_STATES : []), ...(only.includes("question-links") ? QL_STATES : []), ...(only.includes("chip-clip") ? CC_STATES : []), ...(only.includes("pointer-ask") ? PTR_STATES : []), ...(only.includes("split-scroll") ? SPLIT_STATES : []), ...(only.includes("progress") ? PROGRESS_STATES : []), ...(only.includes("question-block") ? QB_STATES : []), ...(only.includes("needs-you-chips") ? NYC_STATES : []), ...(only.includes("question-hover") ? [...NYC_STATES, ...QH_STATES] : []), ...(only.includes("cards") ? CARD_STATES : only.includes("instant-remove") || only.includes("feature-switches") ? CARD_STATES.slice(0, 1) : []), ...(only.includes("agent-card") ? AC_STATES : []), ...(only.includes("md-list") ? MD_LIST_STATES : []), ...(only.includes("who-merges") ? WHO_MERGES_STATES : []), ...(only.includes("prs-send-fix") ? SF_STATES : []), ...(only.includes("rerun-checks") ? RC_STATES : []), ...(only.includes("gitlab") || only.includes("prs-gitlab") ? GL_STATES : []), ...(only.includes("view-r") ? R_STATES : []), ...(only.includes("overview-v4") ? [...V4_STATES, R_STATES[0]] : []), ...(only.includes("view-r-resources") && !only.includes("view-r") ? [R_STATES[0]] : []), ...SCENES.filter(sc => sc.names.some(n => only.includes(n))).flatMap(sc => sc.states?.() ?? []), ...(only.includes("view-r-panel") ? RP_STATES : []), ...(only.includes("subagents-idle") ? SI_STATES : []), ...(only.includes("agent-tree") ? AT_STATES : []), ...((only.includes("running-needs") || only.includes("working-filter")) ? RUNNING_NEEDS_STATES : []), ...(only.includes("quota-wait") ? QUOTA_STATES : []), ...(only.includes("one-row") ? ONE_ROW_STATES : []), ...(only.includes("report-local") ? RL_STATES : []), ...(only.includes("restack-waiting") ? RESTACK_WAIT_STATES : []), ...(only.includes("read-pill") ? READ_PILL_STATES : []), ...(only.includes("needs-you-rows") ? [R_STATES[0], ...NEEDS_YOU_ROWS_STATES] : []), ...(only.includes("person-part") ? PERSON_PART_STATES : []), ...(only.includes("group-alike") ? GROUP_ALIKE_STATES : []), ...(only.includes("question-number") ? QN_STATES : []), ...(only.includes("question-layout") ? QL_LAYOUT_STATES : []), ...(only.includes("phone-answer") ? PA_STATES : []), ...(only.includes("task-ask") ? TASK_ASK_STATES : []), ...(only.includes("own-repos") ? [...REVIEW_MODE_STATES, ...OWN_REPOS_STATES] : []), ...(only.includes("attention") ? ATTENTION_STATES : []), ...(only.includes("approvals") ? APPROVAL_STATES : []), ...(only.includes("done-check") ? DONE_CHECK_STATES : []), ...(only.includes("stale-rows") ? STALE_ROWS_STATES : []), ...(argv.includes("--report-sheet-review") && !argv.includes("--report-sheet-before") ? REPORT_STATES : []), ...(only.includes("updates") ? [...UPDATES_STATES, ...UPDATES_SCENARIOS, ...UPDATES_VOLUME] : [])];
  // running-needs draws its five rows alone.
  if ((only.includes("running-needs") || only.includes("working-filter"))) specs.splice(0, specs.length, ...specs.filter(w => RUNNING_NEEDS_STATES.includes(w)));
  if (only.includes("one-row")) specs.splice(0, specs.length, ...specs.filter(w => ONE_ROW_STATES.includes(w)));
  if (only.includes("restack-waiting")) specs.splice(0, specs.length, ...specs.filter(w => RESTACK_WAIT_STATES.includes(w)));
  if (only.includes("read-pill")) specs.splice(0, specs.length, ...specs.filter(w => READ_PILL_STATES.includes(w)));
  // needs-you-rows too: its own workspaces only.
  // (and view-r's packed workspace, first: its minute is the earliest)
  if (only.includes("needs-you-rows")) specs.splice(0, specs.length, ...specs.filter(w => w === R_STATES[0] || NEEDS_YOU_ROWS_STATES.includes(w)));
  // attention too: its own workspaces only.
  if (only.includes("attention")) specs.splice(0, specs.length, ...specs.filter(w => ATTENTION_STATES.includes(w)));
  if (only.includes("approvals")) specs.splice(0, specs.length, ...specs.filter(w => APPROVAL_STATES.includes(w)));
  if (only.includes("report-local")) specs.splice(0, specs.length, ...RL_STATES);
  // prs-gitlab only: a GitLab-only host (no gh), so only the GitLab workspaces; a GitHub PR would never read.
  if (only.includes("prs-gitlab") && PRS_GL === "only") specs.splice(0, specs.length, ...specs.filter(w => GL_STATES.includes(w)));
  // activity-filter: its own aged workspaces only, oldest first.
  if (only.includes("activity-filter")) specs.splice(0, specs.length, ...AF_STATES);
  if (only.includes("sidebar-locate")) specs.splice(0, specs.length, ...SL_STATES);
  if (only.includes("prs-send-fix")) specs.splice(0, specs.length, ...SF_STATES);
  if (only.includes("prs-drafts")) specs.push(...DR_STATES);
  if (only.includes("rerun-checks")) specs.splice(0, specs.length, ...RC_STATES);
  if (only.includes("stale-rows")) specs.splice(0, specs.length, ...specs.filter(w => STALE_ROWS_STATES.includes(w)));
  if (only.includes("question-layout")) specs.splice(0, specs.length, ...QL_LAYOUT_STATES);
  if (only.includes("phone-answer")) specs.splice(0, specs.length, ...PA_STATES);
  // updates: its own workspaces only.
  if (only.includes("updates")) specs.splice(0, specs.length, ...UPDATES_STATES, ...UPDATES_SCENARIOS, ...UPDATES_VOLUME);
  // Keyboard shots need the answer workspace and the Home fixtures, without unrelated held repair turns.
  if ((only.includes("keyboard-room") || only.includes("enter-send"))) specs.splice(0, specs.length, ...specs.filter(w => ["audit", "billing", "ny-lone"].includes(w.key)));
  if (only.includes("needs-you-chips")) specs.splice(0, specs.length, ...specs.filter(w => ["audit", "billing"].includes(w.key) || NYC_STATES.includes(w)));
  if (only.includes("overseer-pane")) specs.splice(0, specs.length, ...specs.filter(w => ["audit", "billing"].includes(w.key)));
  if (wants("seed-audit-billing-email")) specs.splice(0, specs.length, ...specs.filter(w => ["audit", "billing", "email"].includes(w.key)));
  // Geometry checks need one question, one repair and one permission row, not the full README inventory.
  // optimistic-answers needs one lone question and one chat card; the clock only moves forward (pn-one sits before the last needs-you states).
  if (only.includes("optimistic-answers")) specs.splice(0, specs.length, ...specs.filter(w => !NEEDS_YOU_STATES.includes(w) && !PICK_NOTES.includes(w) || ["ny-lone", "pn-one"].includes(w.key)));
  if (only.includes("menu-bounds")) specs.splice(0, specs.length, ...specs.filter(w => ["billing", "email", "search"].includes(w.key)));
  if (only.includes("layout-search")) {
    specs.splice(0, specs.length, ...specs.filter(w => ["audit", "billing"].includes(w.key)));
    specs.push(
      { key: "smart", flag: false, project: "app", title: "Smart Session", minute: 0, prompt: "Keep the session working", steps: [rpc("follow.enroll", { goal: "Keep the session working" }), msg("Waiting for review.")] },
      { key: "invoice", flag: false, project: "app", title: "Invoice exports", minute: 1, prompt: "Export invoices", steps: [rpc("follow.enroll", { goal: "Export invoices" }), msg("Waiting for review.")] });
  }
  // view-r's ov-* shots: the release workspace, last (its minute is the latest).
  if (only.includes("view-r")) specs.push(...OV_STATES, OV_HELD);
  // seed-clock-only-moves-forward (scripts/seed-order.mjs): created in clock order, on a clock that never moves back.
  specs.splice(0, specs.length, ...seedOrder(specs));
  const clock = seedClock(setDaemonClock);
  await fs.writeFile(join(home, "fixture-scripts.json"), JSON.stringify(Object.fromEntries(specs.flatMap(w => [...(w.earlier ?? []).map(e => [e.prompt, e.steps]), [w.prompt, w.steps], ...(w.helpers ?? []).map(h => [h.prompt, h.steps]), ...(w.subagents ?? []).map(h => [h.prompt, h.steps])]))));
  const workspaces = [];
  const progress = only.includes("progress") ? await progressSeeder({ home, root: repos.app }) : null;
  for (const spec of specs) {
    await clock.set(at(spec.minute), spec.key);
    const w = await api.workspaces.create({ title: spec.title, source: { kind: "directory", path: repos[spec.project ?? "app"] } });
    const agent = await createFixtureAgent(w, agentTitleFor(spec));
    // Discovery can miss an agent created a moment ago on a loaded machine: retry that one error for up to 20 s.
    for (let tries = 0; ; tries++) {
      try { await call("follow.activate", { workspaceId: w.id }); break; }
      catch (error) { if (tries >= 20 || !/no available main agent/.test(String(error?.message))) throw error; await new Promise(r => setTimeout(r, 1000)); }
    }
    await call("follow.control", { workspaceId: w.id, enable_auto_sends: false });
    // `helpers`: more root agents in the same workspace (its contributors), each with its own turn, created once the
    // main agent is recorded (so they join as contributors) and before its turn, while no clock step is pending.
    const helpers = [];
    for (const [n, h] of (spec.helpers ?? []).entries()) {
      const helper = await createFixtureAgent(w, h.title);
      // A helper joins the workspace's contributors on the engine's next discovery pass; a turn that calls Follow-up
      // before then (r-packed's follow.sync) is refused as "expected main agent" (2026-12-05, a seed race).
      await until(`${spec.key} helper ${n} joins as a contributor`, async () => (await call("follow.get", { workspaceId: w.id })).workspace?.contributorAgentIds?.includes(helper.id));
      await client.sendMessage(helper.id, h.prompt, { messageId: `shots-${spec.key}-helper-${n}` });
      const said = [...h.steps].reverse().find(s => s.item?.type === "assistant_message")?.item.text;
      await until(`${spec.key} helper ${n} turn`, async () => {
        const entries = (await client.fetchAgentTimeline(helper.id, { projection: "canonical", limit: 50 })).entries;
        return h.waitFor === "running" ? entries.some(e => e.item.type === "tool_call") : (await client.fetchAgent(helper.id)).agent?.status === "idle" && entries.some(e => e.item.type === "assistant_message" && e.item.text === said);
      });
      helpers.push({ title: h.title, prompt: h.prompt, agentId: helper.id });
    }
    // Earlier turns (the Chat section's scroll-back): each sent and finished before the spec's own.
    for (const [n, e] of (spec.earlier ?? []).entries()) {
      await client.sendMessage(agent.id, e.prompt, { messageId: `shots-${spec.key}-earlier-${n}` });
      const said = [...e.steps].reverse().find(s => s.item?.type === "assistant_message")?.item.text;
      await until(`${spec.key} earlier turn ${n}`, async () => (await client.fetchAgent(agent.id)).agent?.status === "idle"
        && (await client.fetchAgentTimeline(agent.id, { projection: "canonical", limit: 50 })).entries.some(x => x.item.type === "assistant_message" && x.item.text === said));
    }
    // `subagents`: the main agent's delegated children (and theirs), each with its own turn, as Paseo records an agent
    // one starts (`parent`: callerAgentId and the paseo.parent-agent-id label). Created after the main agent is recorded, so none becomes main.
    const subs = [];
    for (const [n, h] of (spec.subagents ?? []).entries()) {
      const parent = h.parent === undefined ? agent.id : subs[h.parent].agentId;
      const sub = await w.agents.create({ config: { provider: FIXTURE_PROVIDER, model: "fixture", modeId: "default" }, title: h.title, parent });
      await client.sendMessage(sub.id, h.prompt, { messageId: `shots-${spec.key}-sub-${n}` });
      const said = [...h.steps].reverse().find(s => s.item?.type === "assistant_message")?.item.text;
      await until(`${spec.key} subagent ${n} turn`, async () => {
        const entries = (await client.fetchAgentTimeline(sub.id, { projection: "canonical", limit: 50 })).entries;
        return h.waitFor === "running" ? entries.some(e => e.item.type === "tool_call") : (await client.fetchAgent(sub.id)).agent?.status === "idle" && entries.some(e => e.item.type === "assistant_message" && e.item.text === said);
      });
      subs.push({ title: h.title, agentId: sub.id, parentAgentId: parent });
    }
    // progress: the agent's run is in Progress's file before its turn ends, as its own progress_* calls would put it.
    if (progress && spec.key.startsWith("pg-")) await progress.write(spec.key, { workspaceId: w.id, agentId: agent.id }, spec.minute + 0.5);
    await client.sendMessage(agent.id, spec.prompt, { messageId: `shots-${spec.key}` });
    const last = [...spec.steps].reverse().find(s => s.item?.type === "assistant_message")?.item.text;
    // `worked`: the turn spans that many minutes of the clock (the chat's "Worked for"), held at its gate meanwhile.
    const gate = spec.steps.find(s => s.gate)?.gate;
    if (gate) {
      await until(`${spec.key} at its gate`, () => fs.access(join(home, `fixture-gated-${gate}`)).then(() => true, () => false));
      await clock.set(at(spec.minute + (spec.worked ?? 0)), `${spec.key} at its gate`);
      await fs.writeFile(join(home, `fixture-gate-${gate}`), "");
    }
    await until(`${spec.key} turn`, async () => {
      const entries = (await client.fetchAgentTimeline(agent.id, { projection: "canonical", limit: 50 })).entries;
      const failure = entries.find(e => e.item.type === "assistant_message" && /\[System Error\]/.test(e.item.text));
      // waitFor "failed": the turn is meant to fail (updates' error row).
      if (spec.waitFor === "failed") return !!failure || ["error", "idle"].includes((await client.fetchAgent(agent.id)).agent?.status) && entries.some(e => e.item.type === "tool_call");
      if (failure) throw new Error(`${spec.key}: ${failure.item.text}`);
      if (spec.waitFor === "running") return entries.some(e => e.item.type === "tool_call");
      if (spec.waitFor === "permission") return (await client.fetchAgent(agent.id)).agent?.pendingPermissions?.length > 0 || entries.some(e => e.item.type === "assistant_message" && e.item.text === last) && await new Promise(r => setTimeout(() => r(true), 500));
      return (await client.fetchAgent(agent.id)).agent?.status === "idle" && entries.some(e => e.item.type === "assistant_message" && e.item.text === last);
    });
    // Settle this workspace inside its own phase. Under the crawling clock, Date-based caches (the daemon directory) and
    // settle windows (a permission's 30 s) only pass when the clock moves, so step it a minute and wait for the row and
    // two inbox ticks (every 15 s, real time). Otherwise they settle in whichever later phase comes first.
    await clock.set(at(spec.minute + (spec.worked ?? 0)) + 61_000, `${spec.key} settling`);
    if (spec.waitFor !== "running" && spec.flag !== false) {
      let seen = "no inbox-list answer yet";
      await until(() => `${spec.key} inbox flag (Needs you on agent ${agent.id}; last saw ${seen})`, async () => {
        const rows = (await call("follow.inbox-list", {})).rows, row = rows.find(r => r.agentId === agent.id);
        seen = row ? `its row, needs ${JSON.stringify(row.needs)}` : `no row for the agent among ${rows.length} (the inbox's agent list doesn't have it yet)`;
        return !!row?.needs;
      }, { tries: 120, every: 500 });
    }
    await inboxTicks(home, 2);
    workspaces.push({ key: spec.key, title: spec.title, workspaceId: w.id, agentId: agent.id, ...(helpers.length ? { helpers } : {}), ...(subs.length ? { subagents: subs } : {}) });
  }
  // AI priority off: the ranker would call a real model (and Home would show its spinner). Through the agent tool,
  // planned then confirmed, like any agent would.
  const caller = (workspaces.find(w => w.key === "audit") ?? workspaces[0]).agentId;
  await actPlanned(call, caller, "set_display", { values: { enable_ranker: false } });
  // PR snapshots from the fake gh, then Done for the shipped workspace.
  let missing = [];
  await until(() => `PR snapshots (missing ${missing.join(", ")})`, async () => {
    await call("follow.refresh", {});
    missing = (await call("follow.list", {})).workspaces.flatMap(w => w.prs).filter(p => !p.snapshot).map(p => p.error ? `${p.key}: ${p.error}` : p.key);
    return !missing.length;
  }, { tries: 120, every: 500 });
  for (const spec of specs.filter(s => s.done)) {
    const w = workspaces.find(x => x.key === spec.key);
    const done = await call("follow.done", { agentId: w.agentId, summary: spec.done });
    if (done.blockers.length) throw new Error(`${spec.key} could not be Done: ${done.blockers.join("; ")}`);
  }
  // The developer's moves: sign a turn off (its PRs then wait on others), put a question off until tomorrow, or send a
  // repair batch the agent is now working on (Fixing). The agent holds that turn open, so it stays Fixing.
  const scripts = JSON.parse(await fs.readFile(join(home, "fixture-scripts.json"), "utf8"));
  for (const spec of specs.filter(s => s.after)) {
    const w = workspaces.find(x => x.key === spec.key);
    if (spec.after === "snooze") { await call("follow.inbox-act", { action: "snooze", agentIds: [w.agentId], until: "2026-03-05T09:00:00.000Z" }); continue; }
    await call("follow.inbox-act", { action: "sign_off", agentIds: [w.agentId] });
    if (spec.after !== "fix") continue;
    let batch = null;
    await until(`${spec.key} repair batch`, async () => {
      await call("follow.refresh", {});
      batch = (await call("follow.list", {})).workspaces.find(x => x.id === w.workspaceId)?.batches.find(b => b.state === "pending");
      return !!batch;
    }, { tries: 120, every: 500 });
    scripts[`agent:${w.agentId}`] = [think("Reproduce the failure locally first, then fix it at the source."), { hold: true }];
    await fs.writeFile(join(home, "fixture-scripts.json"), JSON.stringify(scripts));
    await call("follow.send", { workspaceId: w.workspaceId, batchId: batch.id });
    await until(`${spec.key} fixing`, async () => (await client.fetchAgent(w.agentId)).agent?.status === "running", { tries: 120, every: 500 });
  }
  // needs-you-states' person item (a-human-only-outcome-is-a-human-item): the review repair goes out, and the agent
  // acknowledges it blocked with humanOnly, as an agent does when only the reviewer can clear a stale review.
  if (only.includes("needs-you-states")) {
    const w = workspaces.find(x => x.key === "ny-person");
    let batch = null;
    await until("ny-person repair batch", async () => {
      await call("follow.refresh", {});
      batch = (await call("follow.list", {})).workspaces.find(x => x.id === w.workspaceId)?.batches.find(b => b.state === "pending");
      return !!batch;
    }, { tries: 120, every: 500 });
    scripts[`agent:${w.agentId}`] = [msg("Nothing to fix: the changes-requested review predates the fix.")];
    await fs.writeFile(join(home, "fixture-scripts.json"), JSON.stringify(scripts));
    await call("follow.send", { workspaceId: w.workspaceId, batchId: batch.id });
    await until("ny-person sent", async () => ["sent", "sending"].includes((await call("follow.list", {})).workspaces.find(x => x.id === w.workspaceId)?.batches.find(b => b.id === batch.id)?.state), { tries: 120, every: 500 });
    await call("follow.acknowledge", { agentId: w.agentId, batchId: batch.id, outcome: "blocked", humanOnly: true,
      result: "No change on #262 since the last two messages: 0 unresolved threads. Changes requested is ravi's review from before the fix, which is already in. Needs ravi to re-review or dismiss it; nothing for an agent to fix." });
    await call("follow.refresh", {});
  }
  // view-r's ov-* shots: the release workspace's failed check (#5730) and conflict (#5750) went to the agent once; it
  // answered that tasks hold both (the freeze, merging last), so no repair waits on a Send and Needs you stays empty.
  if (only.includes("view-r")) {
    const w = workspaces.find(x => x.key === "ov-release");
    const keys = ["acme/shop#5730", "acme/shop#5750"];
    for (let round = 0; round < 3; round++) {
      let batch = null;
      const found = await until(`ov-release repair batch ${round}`, async () => {
        await call("follow.refresh", {});
        batch = (await call("follow.list", {})).workspaces.find(x => x.id === w.workspaceId)?.batches.find(b => b.state === "pending");
        return !!batch;
      }, { tries: round ? 40 : 240, every: 500 }).then(() => true, () => false);
      if (!found) break;
      log(`ov-release: repair batch ${batch.id}: ${batch.tasks.map(t => t.target).join(", ")}`);
      scripts[`agent:${w.agentId}`] = [rpc("follow.acknowledge", { batchId: batch.id, outcome: "completed", result: "Both are held on purpose: #5730 waits for the toolchain freeze to lift (a task re-checks it), and #5750 is rebased and merged last, after #5741 and #5742." }),
        msg("#5730 stays parked until the freeze lifts; #5750 is rebased and merged last."),
        rpc("follow.needs-you", { kind: "done", ask: "Nothing needed: #5730 and #5750 are held by their tasks." })];
      await fs.writeFile(join(home, "fixture-scripts.json"), JSON.stringify(scripts));
      await call("follow.send", { workspaceId: w.workspaceId, batchId: batch.id });
      await until("ov-release repair settled", async () => !["pending", "sending", "sent", "uncertain"].includes((await call("follow.list", {})).workspaces.find(x => x.id === w.workspaceId)?.batches.find(b => b.id === batch.id)?.state), { tries: 240, every: 500 });
      if (keys.every(k => batch.tasks.some(t => t.target === k))) break;
    }
    await call("follow.refresh", {});
  }
  // One item the developer added by hand ("Added by you" in the Linked list).
  const billing = workspaces.find(w => w.key === "billing");
  if (billing) await call("follow.set-linked-items", { workspaceId: billing.workspaceId, action: "add", ref: "APP-151" });
  if (only.includes("local-titles")) {
    await call("follow.workspace-spec", { workspaceId: billing.workspaceId, action: "set", url: "https://claude.ai/artifact/charge-retry-spec", title: "Charge retry spec" });
    await call("follow.set-linked-items", { workspaceId: billing.workspaceId, action: "add", ref: "https://claude.ai/artifact/retry-rollout", title: "Retry rollout checklist" });
    await call("follow.link-item", { agentId: billing.agentId, ref: "https://claude.ai/artifact/example-untitled" });
  }
  // needs-you-states: the developer answers, so the question and its brief leave every surface.
  for (const spec of specs.filter(s => s.answer)) await call("follow.answer-question", { workspaceId: workspaces.find(w => w.key === spec.key).workspaceId, ...spec.answer, action: "send" });
  await call("follow.refresh", {});
  if (progress) { await progress.finish(); await call("follow.refresh", {}); }
  // The inbox loop folds PR, CI and review state into each brief; let it run on the snapshots before the clock moves.
  await inboxTicks(home, 2);
  return { workspaces, progress };
}

/**
 * Waits for `n` more runs of the worker's inbox loop, which runs every 15 s of real time (a real setTimeout, not the
 * crawling clock). Not by watching inbox.json: since #123 (store-writes-only-real-changes) a lastSeen-only change is
 * written at most every LAST_SEEN_WRITE_MS of the clock, and the fake clock crawls, so it is never written during a run
 * and a wait on the file times out ("timed out waiting for an inbox tick").
 */
async function inboxTicks(_home, n) {
  await new Promise(r => setTimeout(r, n * 15_000 + 2_000));
}

async function until(label, check, { tries = 120, every = 250 } = {}) {
  for (let i = 0; i < tries; i++) { if (await check()) return; await new Promise(r => setTimeout(r, every)); }
  throw new Error(`timed out waiting for ${typeof label === "function" ? label() : label}`);
}

// ---------- shooting ----------
const UI_SIZE = arg("--ui-size") ? Number(arg("--ui-size")) : null;
if (UI_SIZE !== null && !(UI_SIZE >= 10 && UI_SIZE <= 21)) fail("--ui-size takes Paseo's Interface size, 10 to 21");
const INIT = ({ seen, uiSize }) => {
  try {
    localStorage.setItem("@paseo:onboarding", JSON.stringify({ completedAt: "2026-03-04T09:00:00.000Z" }));
    if (uiSize) { let s = {}; try { s = JSON.parse(localStorage.getItem("@paseo:app-settings") ?? "{}") ?? {}; } catch {} localStorage.setItem("@paseo:app-settings", JSON.stringify({ ...s, uiBaseFontSize: uiSize })); }
    if (seen) localStorage.setItem("follow-up.whats-new.seen", seen);
    // Paseo 0.19 asks "Allow plugin in this app?" before any plugin runs; the harness trusts it (older Paseo ignores it).
    localStorage.setItem("@paseo:plugin-execution-approval-bypass", "true");
  } catch {}
};

// ---------- reaching Home (scripts/ui-home.mjs) ----------
let ORIGIN = null; let SERVER_ID = null;
/**
 * The header button's Needs-you dot is drawn whole (follow-up-has-one-mark): the amber box in a screenshot of the
 * button is as tall as it is wide, within 1 px. Paseo clips a header icon to its 16 px box, and 2026-11-16 the dot
 * drew flat-topped (7 wide, 6 tall). Measures pixels, so it catches any clipper, not one known style.
 */
async function checkNeedDot(page) {
  const dot = page.getByTestId("follow-up-need-dot").first();
  await dot.waitFor();
  if (await page.getByTestId("follow-up-need-dot").count() !== 1) throw new Error("expected one header Needs-you dot");
  // Geometry first, exact: the dot lies inside every ancestor that clips (a 0.2 px cut can hide in anti-aliasing).
  const cut = await dot.evaluate(el => {
    const d = el.getBoundingClientRect();
    for (let a = el.parentElement; a; a = a.parentElement) {
      if (getComputedStyle(a).overflow === "visible") continue;
      const r = a.getBoundingClientRect();
      if (d.left < r.left - 0.01 || d.top < r.top - 0.01 || d.right > r.right + 0.01 || d.bottom > r.bottom + 0.01) return { dot: [d.left, d.top, d.right, d.bottom], clipper: [r.left, r.top, r.right, r.bottom] };
    }
    return null;
  });
  if (cut) throw new Error(`the header's Needs-you dot pokes out of a clipping box: ${JSON.stringify(cut)}`);
  const color = await dot.evaluate(el => getComputedStyle(el).backgroundColor);
  const b = await dot.boundingBox();
  const clip = { x: b.x - 8, y: b.y - 8, width: b.width + 16, height: b.height + 16 };
  const png = (await page.screenshot({ clip })).toString("base64");
  const box = await page.evaluate(async ({ png, color }) => {
    const img = new Image(); img.src = `data:image/png;base64,${png}`; await img.decode();
    const c = document.createElement("canvas"); c.width = img.width; c.height = img.height;
    const g = c.getContext("2d"); g.drawImage(img, 0, 0);
    const [r0, g0, b0] = color.match(/\d+/g).map(Number); const px = g.getImageData(0, 0, c.width, c.height).data;
    let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
    for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) {
      const i = (y * c.width + x) * 4;
      if (Math.abs(px[i] - r0) + Math.abs(px[i + 1] - g0) + Math.abs(px[i + 2] - b0) > 60) continue;
      x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
    }
    return x1 < 0 ? null : { width: x1 - x0 + 1, height: y1 - y0 + 1, image: img.width };
  }, { png, color });
  const dpr = box ? box.image / clip.width : 1; // device px per css px
  const w = box && box.width / dpr, h = box && box.height / dpr;
  if (!box || Math.abs(w - h) > 1) throw new Error(`the header's Needs-you dot is clipped: amber box ${JSON.stringify({ w, h })} css px`);
  if (w < 5 || w > 9) throw new Error(`the amber box isn't the 7 px dot: ${w.toFixed(1)} x ${h.toFixed(1)} css px`);
  log(`need dot ok: ${w.toFixed(1)} x ${h.toFixed(1)} css px`);
}

/** Follow-up Home by URL, asserted (scripts/ui-home.mjs); `keepDialogs` leaves Getting started or What's new open. */
const openHome = (page, { keepDialogs = false } = {}) => openHomeAt(page, { origin: ORIGIN, serverId: SERVER_ID, keepDialogs });

/**
 * Renders go into this public repo's PRs and README. harnessEnv pins every harness process's hostname to HARNESS_HOST;
 * this is the backstop: a shot whose page text or title names the real machine (its full name or first label, as a
 * truncated header shows it), its user or the company fails instead of being saved (scripts/real-names.mjs).
 */
async function noRealHost(page) {
  assertNoRealNames(await page.evaluate(() => `${document.title}\n${document.body.innerText}`), "the page");
}

const failures = [];
function makeShooter({ browser, port, out, scheme: forced, optimiser, results, crashed }) {
  /** Opens the web app in a fresh context, runs `drive`, and returns the PNG (optionally clipped to what drive returns). */
  // `motion`: shots run with reduced motion (one still frame); a scene about motion itself (spinner-phase) passes
  // "no-preference", else Spinner draws its still mark and there is no spin to judge (invariant 207).
  async function capture(name, viewport, theme, drive, { seen = null, scale = null, init = null, ws = null, mobile = false, after = null, motion = "reduce" } = {}) {
    const colorScheme = forced ?? theme;
    // Always open at desktop width: on a phone Paseo's sidebar is a drawer, so phone frames open Home first, then narrow.
    // `mobile`: Chromium as a phone browser, where text-size-adjust (search-wrap's large font) takes effect.
    const context = await browser.newContext({ viewport: DESKTOP, colorScheme, deviceScaleFactor: scale ?? (viewport.width < 768 ? 2 : desktopScale), reducedMotion: motion, timezoneId: "UTC", locale: "en-US", ...(mobile ? { isMobile: true, hasTouch: true } : {}) });
    try {
      await context.addInitScript(INIT, { seen, uiSize: UI_SIZE });
      if (init) await context.addInitScript(init);
      // A stand-in for one daemon reply or descriptor (the archive review), every other frame passed through as is.
      if (ws) await context.routeWebSocket(/.*/, ws);
      const page = await context.newPage();
      // A wide copy (invariant 301): a drive's own 1440-wide size (a TAB, a TALL) becomes the wide one, as tall or taller.
      if (DESKTOP.width !== BASE_DESKTOP.width) { const set = page.setViewportSize.bind(page); page.setViewportSize = vp => set(vp.width === BASE_DESKTOP.width ? { width: DESKTOP.width, height: Math.max(vp.height, DESKTOP.height) } : vp); }
      // SHOTS_CONSOLE=1 prints the page's errors, to tell a real bug from a flaky frame.
      if (process.env.SHOTS_CONSOLE) { page.on("console", m => { if (m.type() === "error" || (process.env.SHOTS_CONSOLE === "all" && m.type() === "warning")) log(`${name} console:`, m.text().slice(0, 600)); }); page.on("pageerror", e => log(`${name} pageerror:`, e.message.slice(0, 600))); }
      await page.clock.setFixedTime(BASE + VIEW);
      page.setDefaultTimeout(30000);
      await page.goto(`http://127.0.0.1:${port}/`);
      await page.getByText("Follow-up", { exact: true }).first().waitFor();
      const clip = await drive(page);
      // A phone shot is drawn at the phone's width: a drive that never narrowed the page saved a desktop frame under a
      // phone name (2026-12-16, overseer-setup-settings-phone). Fail it instead.
      const drawn = page.viewportSize();
      if (viewport.width < 768 && drawn && drawn.width !== viewport.width) throw new Error(`the drive left the page ${drawn.width} wide; a ${viewport.width}-wide shot must setViewportSize to it`);
      if (!page.keepPointer) await page.mouse.move(1, viewport.height - 1);
      // A focused field draws a focus ring only some of the time (it depends on how the last key event landed).
      // The keyboard walk's shots keep it: their focus ring is the point (page.keepFocus, set by the drive).
      if (!page.keepFocus) await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
      await settle(page);
      await noRealHost(page);
      // Spinners and other endless animations stop at their first frame, and the caret is hidden.
      const png = await page.screenshot({ ...(clip ? { clip } : {}), animations: "disabled", caret: "hide" });
      // Undo what the shot set that outlives its browser context (the cards' folds), after the frame is taken.
      if (after) await after(page);
      return { png, colorScheme };
    } catch (error) {
      const page = context.pages()[0];
      if (page) await page.screenshot({ path: join(out, `${name}-failed.png`) }).catch(() => {});
      throw new Error(`shot ${name}: ${error.message}`);
    } finally { await context.close(); }
  }
  async function save(name, png, colorScheme) {
    const path = join(out, `follow-up-${name}.png`);
    await fs.writeFile(path, png);
    const bytes = await optimise(path, optimiser);
    results.push({ name, path, bytes, scheme: colorScheme });
    log(`${name}: ${path} (${Math.round(bytes / 1024)} KB, ${colorScheme})`);
  }
  /** One failed shot is logged and counted; the rest still run, and the script exits non-zero at the end. */
  // A crashed daemon worker fails the run at once with its log line: after a restart every later shot only times out.
  const guard = work => async (name, ...rest) => {
    try { await work(name, ...rest); } catch (error) { failures.push(name); console.error(`[shots] ${name} FAILED: ${error.message.split("\n")[0]} (see ${join(out, `${name}-failed.png`)})`); }
    const crash = await crashed();
    if (crash) throw new Error(`the harness daemon crashed during ${name}: ${crash}`);
  };
  // --shot <regex>: render only the matching shots of the chosen set (a quick re-render of a few).
  // dictation-boxes rides on another set's seed (`--only dictation-boxes,<set>`): only its own db- shots render.
  const shotFilter = argv.includes("--shot") ? new RegExp(argv[argv.indexOf("--shot") + 1]) : only.includes("dictation-boxes") ? /^db-/ : null;
  const one = async (name, viewport, theme, drive, options) => { if (shotFilter && !shotFilter.test(name)) return; const { png, colorScheme } = await capture(name, viewport, theme, drive, options); await save(name, png, colorScheme); };
  // Wide screens (invariant 301): every desktop shot (one as wide as DESKTOP) is shot again at each WIDE size, named
  // `<shot>-w<width>`, with DESKTOP itself widened for the drive, so drives that size to DESKTOP follow. `--wide-themes
  // both` adds the other theme (`-<theme>` suffix) for an audit.
  const shoot = guard(async (name, viewport, theme, drive, options) => {
    let base = null;
    try { await one(name, viewport, theme, drive, options); } catch (error) { base = error; }
    if (viewport.width !== BASE_DESKTOP.width || options?.noWide) { if (base) throw base; return; }
    for (const size of WIDE) for (const t of WIDE_THEMES === "both" ? ["light", "dark"] : [theme]) {
      Object.assign(DESKTOP, size); widePass = size.width;
      try {
        await one(`${name}-w${size.width}${WIDE_THEMES === "both" ? `-${t}` : ""}`, { width: size.width, height: Math.max(size.height, viewport.height === BASE_DESKTOP.height ? size.height : viewport.height) }, t, drive, options);
      } catch (error) { failures.push(`${name}-w${size.width}`); console.error(`[shots] ${name}-w${size.width} FAILED: ${error.message.split("\n")[0]}`); }
      finally { Object.assign(DESKTOP, BASE_DESKTOP); widePass = null; }
    }
    if (base) throw base;
  });
  /** A frame taken mid-drive (merge-click's "Merging…"), saved like a shot. */
  shoot.now = async (name, page, theme) => save(name, await page.screenshot({ animations: "disabled" }), forced ?? theme);
  /** Several captures side by side on one canvas (the phone shot: the list and a detail). */
  shoot.side = guard(async (name, theme, frames) => {
    const shots = [];
    for (const [i, f] of frames.entries()) shots.push(await capture(`${name}-${i + 1}`, f.viewport, theme, f.drive));
    const colorScheme = shots[0].colorScheme;
    const width = frames.reduce((sum, f) => sum + f.viewport.width, 0) + 24 * (frames.length + 1);
    const height = Math.max(...frames.map(f => f.viewport.height)) + 48;
    const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2 });
    try {
      const page = await context.newPage();
      const bg = colorScheme === "light" ? "#e9e9e7" : "#0b0b0c";
      await page.setContent(`<body style="margin:0;background:${bg};display:flex;gap:24px;padding:24px;align-items:flex-start">${shots.map((s, i) => `<img style="width:${frames[i].viewport.width}px;height:${frames[i].viewport.height}px;border-radius:18px;box-shadow:0 1px 3px rgba(0,0,0,.18)" src="data:image/png;base64,${s.png.toString("base64")}">`).join("")}</body>`);
      await page.evaluate(() => Promise.all([...document.images].map(i => i.decode())));
      await save(name, await page.screenshot({ animations: "disabled" }), colorScheme);
    } finally { await context.close(); }
  });
  return shoot;
}

// ---------- feeds (npm run test:feeds) ----------
/**
 * Plan item 6's end-to-end check (invariant idle-client-makes-at-most-one-rpc-a-minute keeps the client quiet; this keeps
 * it correct). Home, a workspace's panel and a chat's collapsed pill are open, each its own client. State changes on the
 * worker's side (an agent's turn ends with a question, an agent sets the sort, a priorities write, Smart Session writes
 * its usage file), and each surface must show it within 5 s (usage: the watch debounce plus 2 s) with no poll RPC in between. Then the worker is reloaded,
 * killed, and the daemon restarted under the open pages: after each, a change must still show within 5 s, with no page
 * reload. On Paseo 0.15 (no subscriptions) the same cases run and record how long the polls take; they pass within the
 * poll interval. Writes feeds.json to --out.
 */
const POLL_RPCS = /"(follow\.(list|inbox-list|overseer-status|priorities|rank-status|usage)|settings\.display\.read)"/;
async function checkFeeds({ seeded, call, cli, home }) {
  const live = paseo016;
  const BUDGET = live ? 5_000 : 75_000;
  // Usage lands after the worker's watch debounce (shared/usage.ts, read here so the two can't drift), plus 2 s.
  const debounce = Number((await fs.readFile("shared/usage.ts", "utf8")).match(/USAGE_WATCH_DEBOUNCE_MS = ([\d_]+)/)?.[1].replaceAll("_", ""));
  if (!debounce) throw new Error("feeds: no USAGE_WATCH_DEBOUNCE_MS in shared/usage.ts");
  const USAGE_BUDGET = live ? debounce + 2_000 : BUDGET;
  // 0.15 polls follow.usage, which answers from a cache with a USAGE_POLL_MS TTL on the worker's clock. The harness
  // crawls that clock (1 s a real 1000 s), so the cache never expires here; in real time it is at most two polls.
  const USAGE_ON_015 = "0.15 reads usage through follow.usage's 60 s cache, timed on the worker's clock, which the harness crawls; not measurable here";
  const WAIT = live ? 15_000 : 90_000;
  const ws = key => seeded.workspaces.find(w => w.key === key);
  const spec = key => WORKSPACES.find(w => w.key === key);
  const polls = [];
  const rows = [];
  const fail = [];
  const context = await browser.newContext({ viewport: DESKTOP, colorScheme: "dark", reducedMotion: "reduce", timezoneId: "UTC", locale: "en-US" });
  await context.addInitScript(INIT, { seen: null, uiSize: UI_SIZE });
  const open = async (label, drive) => {
    const page = await context.newPage();
    page.setDefaultTimeout(30_000);
    page.on("websocket", socket => socket.on("framesent", f => {
      const text = typeof f.payload === "string" ? f.payload : f.payload.toString("utf8");
      if (!text.includes("plugin.rpc.invoke")) return;
      const m = text.match(POLL_RPCS);
      if (m) polls.push({ at: Date.now(), page: label, name: m[1] });
    }));
    await page.clock.setFixedTime(BASE + VIEW);
    await page.goto(ORIGIN);
    await page.getByText("Follow-up", { exact: true }).first().waitFor();
    await drive(page);
    await page.evaluate(() => { window.__followFeedsMark = "kept"; });
    return page;
  };
  // A usage file the worker can watch: Smart Session's directory exists before anyone subscribes.
  const smart = join(home, "plugin-data", "smart-session"); await fs.mkdir(smart, { recursive: true });
  const daemonNow = async () => { const c = JSON.parse(await fs.readFile(clockFile, "utf8")); return c.fake + (Date.now() - c.real) * c.rate; };
  const writeUsage = async pct => {
    const now = new Date(await daemonNow());
    const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
    const row = { accountId: "claude-main", family: "claude", fetchedAt: now.toISOString(), windows: { five_hour: { pct, resetsAt: new Date(now.getTime() + 3 * 3600_000).toISOString() }, seven_day: { pct: 20, resetsAt: new Date(now.getTime() + 4 * 86400_000).toISOString() } } };
    await fs.appendFile(join(smart, `accounts-${month}.jsonl`), JSON.stringify(row) + "\n");
  };
  await writeUsage(30);
  const caller = ws("audit").agentId;
  const agentAct = (tool, args) => actPlanned(call, caller, tool, args);
  /** An agent's next turn ends with `ask`: Needs you flags it when the turn ends (agent.turn_ended), not on a tick. */
  const ask = async (key, text) => {
    const scripts = JSON.parse(await fs.readFile(join(home, "fixture-scripts.json"), "utf8"));
    scripts[`agent:${ws(key).agentId}`] = [think("Checking before I go on."), { item: { type: "assistant_message", text } }];
    await fs.writeFile(join(home, "fixture-scripts.json"), JSON.stringify(scripts));
    await client.sendMessage(ws(key).agentId, `Feeds check: ${text}`, { messageId: `feeds-${key}-${Date.now()}` });
  };
  const needsCount = async page => {
    const label = await page.getByRole("toolbar", { name: "Status", exact: true }).getByRole("button", { name: /^Needs you, \d+/ }).first().getAttribute("aria-label", { timeout: 5_000 }).catch(() => null);
    return label ? Number(label.match(/^Needs you, (\d+)/)[1]) : 0;
  };
  /** Runs `change`, then times each surface until it shows it; counts the poll RPCs every open page made meanwhile. */
  const fresh = async (name, change, surfaces, { note = "", budget = BUDGET, only016 = null } = {}) => {
    if (only016 && !live) {
      rows.push({ case: name, surface: surfaces.map(s => s[0]).join(", "), ms: null, skipped: only016, ok: true });
      log(`feeds SKIP ${name} on ${paseoVersion}: ${only016}`);
      return;
    }
    const t0 = Date.now();
    await change();
    const changed = Date.now();
    await Promise.all(surfaces.map(async ([surface, page, shown]) => {
      let ms = null;
      try { await shown(page, WAIT); ms = Date.now() - changed; } catch { /* not shown within WAIT */ }
      const between = polls.filter(p => p.at >= t0 && p.at <= (ms === null ? Date.now() : changed + ms));
      const kept = await page.evaluate(() => window.__followFeedsMark === "kept").catch(() => false);
      const ok = ms !== null && ms <= budget && kept && (!live || between.length === 0);
      const row = { case: name, surface, ms, budgetMs: budget, polls: between.length, pollNames: [...new Set(between.map(p => p.name))], pageReloaded: !kept, ok, note };
      rows.push(row);
      log(`feeds ${ok ? "PASS" : "FAIL"} ${name} / ${surface}: ${ms === null ? `not shown in ${WAIT / 1000} s` : `${ms} ms`}, ${between.length} poll RPC(s)${row.pollNames.length ? ` (${row.pollNames.join(", ")})` : ""}${kept ? "" : ", PAGE RELOADED"}${note ? ` [${note}]` : ""}`);
      if (!ok) fail.push(`${name} / ${surface}`);
    }));
  };
  const text = (t, opts = {}) => (page, timeout) => page.getByText(t, opts).first().waitFor({ state: "visible", timeout });
  const label = re => (page, timeout) => page.getByRole("button", { name: re }).first().waitFor({ state: "visible", timeout });
  const workerUp = async () => { for (let i = 0; i < 240; i++) { try { await call("follow.inbox-list", {}); return; } catch { await new Promise(r => setTimeout(r, 250)); } } throw new Error("the worker did not come back"); };
  const quiet = ms => new Promise(r => setTimeout(r, ms));
  try {
    // The flagged workspace's own chat: its panel and, in another tab, its collapsed pill.
    const homePage = await open("home", page => openHome(page));
    const panelPage = await open("panel", async page => {
      await openChat(page, spec("invites").title, spec("invites").prompt);
      await page.getByRole("button", { name: "Follow-up", exact: true }).last().click();
    });
    const pillPage = await open("pill", page => openChat(page, spec("invites").title, spec("invites").prompt));
    const pillBefore = await pillPage.getByRole("button", { name: /^Follow-up · / }).last().getAttribute("aria-label").catch(() => null);
    // Idle first: the opening reads are over, and every client is on its feeds.
    await quiet(20_000);
    const idleFrom = Date.now(); await quiet(60_000);
    const idle = polls.filter(p => p.at >= idleFrom).length;
    log(`feeds idle: ${idle} poll RPC(s) in 60 s across Home, the panel and the pill`);

    const n0 = await needsCount(homePage);
    const question = "Should invite links expire after 7 days or 30?";
    await fresh("Needs-you flag (an agent's turn ends with a question)", () => ask("invites", question), [
      ["Home: Needs you count", homePage, async (page, timeout) => { const end = Date.now() + timeout; while (Date.now() < end) { if (await needsCount(page) > n0) return; await quiet(100); } throw new Error("count"); }],
      ["panel: the ask", panelPage, text(question)],
      ["pill (collapsed): its label", pillPage, async (page, timeout) => { await page.waitForFunction(before => [...document.querySelectorAll('[aria-label^="Follow-up · "]')].some(el => el.getAttribute("aria-label") !== before), pillBefore, { timeout }); }],
    ], { note: "includes the fixture agent's turn" });
    await fresh("Sort set by another client (set_display home_sort)", () => agentAct("set_display", { values: { home_sort: "name" } }), [
      ["Home: sort button", homePage, label(/^Display: .*sort Name/)],
    ]);
    await fresh("Sort set back by another client", () => agentAct("set_display", { values: { home_sort: "priority" } }), [
      ["Home: sort button", homePage, label(/^Display: .*sort Priority/)],
    ]);
    await fresh("Priorities written (the ranker's store write, via set_priorities)", () => agentAct("set_priorities", { priorities: [{ workspace: ws("billing").workspaceId, score: 90, reason: "Feeds check: first priority" }], replace: false }), [
      ["Home: the priority line", homePage, text("Feeds check: first priority")],
    ]);
    await fresh("Usage file written (Smart Session)", () => writeUsage(63), [
      ["Home: usage meter", homePage, label(/5h 63%/)],
    ], { budget: USAGE_BUDGET, note: `${debounce} ms watch debounce`, only016: USAGE_ON_015 });

    // The worker restarts under the open pages: Paseo closes every subscription, the client polls and resubscribes.
    await cli("plugin", "reload", "follow-up");
    await workerUp(); await quiet(3_000);
    await fresh("After a plugin reload", () => agentAct("set_priorities", { priorities: [{ workspace: ws("billing").workspaceId, score: 91, reason: "Feeds check: after the reload" }], replace: false }), [
      ["Home: the priority line", homePage, text("Feeds check: after the reload")],
    ]);
    await fresh("After a plugin reload: a new flag", () => ask("usage", "Should the usage chart default to 30 days?"), [
      ["Home: Needs you count", homePage, async (page, timeout) => { const n = await needsCount(page); const end = Date.now() + timeout; while (Date.now() < end) { if (await needsCount(page) !== n) return; await quiet(100); } throw new Error("count"); }],
    ], { note: "includes the fixture agent's turn" });

    // A crash: the worker process is killed. Paseo restarts it, or (if it doesn't) a reload does.
    // The worker's pid is in the lock it holds.
    const worker = Number((await fs.readFile(join(home, "plugin-data", "follow-up", "worker.lock"), "utf8").catch(() => "")).split(":")[0]) || 0;
    let crashNote = "no worker.lock";
    if (worker) {
      process.kill(worker, "SIGKILL");
      crashNote = "Paseo restarted the worker";
      try { await quiet(1_000); await Promise.race([workerUp(), quiet(30_000).then(() => { throw new Error("late"); })]); }
      catch { crashNote = "Paseo did not restart the worker within 30 s; reloaded"; await cli("plugin", "reload", "follow-up"); await workerUp(); }
      await quiet(3_000);
    }
    await fresh("After the worker is killed", () => agentAct("set_priorities", { priorities: [{ workspace: ws("billing").workspaceId, score: 92, reason: "Feeds check: after the crash" }], replace: false }), [
      ["Home: the priority line", homePage, text("Feeds check: after the crash")],
    ], { note: crashNote });

    // The daemon restarts: every page's websocket drops and reconnects; the host replays its subscriptions.
    // The change waits for Home's page to reconnect (a frame from the new daemon): until then nothing can reach it, push or poll,
    // and the app's own reconnect backoff is Paseo's, not Follow-up's.
    let heard = 0;
    homePage.on("websocket", socket => socket.on("framereceived", () => { heard = Date.now(); }));
    daemon.kill("SIGTERM");
    for (let i = 0; i < 100 && daemon.exitCode === null; i++) await quiet(100);
    if (daemon.exitCode === null) daemon.kill("SIGKILL");
    const restartAt = Date.now();
    await respawnDaemon(); await workerUp();
    const daemonBack = Date.now();
    for (let i = 0; heard <= daemonBack; i++) { if (i > 1800) throw new Error("Home's page did not reconnect within 180 s"); await quiet(100); }
    const pageBack = Date.now();
    await quiet(3_000);
    await fresh("After a daemon restart (websocket reconnect)", () => agentAct("set_priorities", { priorities: [{ workspace: ws("billing").workspaceId, score: 93, reason: "Feeds check: after the daemon restart" }], replace: false }), [
      ["Home: the priority line", homePage, text("Feeds check: after the daemon restart")],
    ], { note: `daemon back after ${Math.round((daemonBack - restartAt) / 1000)} s, Home's page reconnected ${Math.round((pageBack - daemonBack) / 1000)} s later` });
    await fresh("After a daemon restart: usage", () => writeUsage(71), [
      ["Home: usage meter", homePage, label(/5h 71%/)],
    ], { budget: USAGE_BUDGET, note: `${debounce} ms watch debounce`, only016: USAGE_ON_015 });
    await fs.writeFile(join(out, "feeds.json"), JSON.stringify({ paseo: paseoVersion, budgetMs: BUDGET, idlePollsPerMinute: idle, rows }, null, 2));
    if (fail.length) throw new Error(`feeds: ${fail.length} case(s) failed: ${fail.join("; ")}`);
    log(`feeds: all ${rows.length} passed on ${paseoVersion}`);
  } catch (error) {
    await fs.writeFile(join(out, "feeds.json"), JSON.stringify({ paseo: paseoVersion, budgetMs: BUDGET, rows, error: String(error?.message ?? error) }, null, 2)).catch(() => {});
    for (const [i, page] of context.pages().entries()) await page.screenshot({ path: join(out, `feeds-failed-${i}.png`) }).catch(() => {});
    failures.push("feeds");
    throw error;
  } finally { await context.close().catch(() => {}); }
}

/** No spinners or skeletons on screen, fonts loaded, and two quiet frames. */
async function settle(page) {
  await page.evaluate(() => document.fonts.ready);
  // Getting started's step indicator is a progressbar too ("Step 1 of N"), but not a loading state.
  await page.waitForFunction(() => ![...document.querySelectorAll('[role="progressbar"], [aria-busy="true"]')].some(n => n.getBoundingClientRect().width > 0 && !/^Step \d+ of \d+$/.test(n.getAttribute("aria-label") ?? "")), null, { timeout: 15000 }).catch(() => {});
  await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
}

const BASE_DESKTOP = Object.freeze({ width: 1440, height: 900 });
/** Widened in place while a shot's wide copies run (makeShooter's `shoot`); BASE_DESKTOP keeps the 1440×900 base. */
const DESKTOP = { ...BASE_DESKTOP };
/**
 * The wide sizes every desktop shot is also shot at (invariant 301): `--wide 2000x1050,2560x1440`, `--wide none` to skip.
 * A review may add narrower desktops too (`--wide 1024x768,1280x800,…`), shot the same way.
 * Default 2000×1050, about the window of a large monitor.
 */
const WIDE = (arg("--wide", "2000x1050") === "none" ? [] : arg("--wide", "2000x1050").split(",")).map(s => { const [width, height] = s.split("x").map(Number); if (!(width >= 768 && width !== BASE_DESKTOP.width && height > 0)) throw new Error(`--wide: bad size ${s}`); return { width, height }; });
const WIDE_THEMES = arg("--wide-themes", "same");
const PHONE = { width: 390, height: 844 };
/** Paseo 0.16+ draws Follow-up's settings categories as its own tabs, one screen each (client/settings-screens.ts). */
const nativeSettingsTabs = paseoAtLeast(paseoVersion, 0, 16);
/**
 * The categories, their titles and order, read from the code that draws them (shared/settings-nav.ts), so a renamed or
 * added tab can't leave the checks expecting the old set. Screen ids follow client/settings-screens.ts: General keeps
 * the old "projects" id, every other category is its own id.
 */
const { SETTINGS_CATEGORIES } = await tsImport("../shared/settings-nav.ts", import.meta.url);
const { NEW_NAME } = await tsImport("../shared/new-name.ts", import.meta.url);
// The dock's move names (Read, Read & next, Later) from the one text layer, so a rename can't leave a drive waiting on a
// button that's gone (2026-12-06 "Read replaces Sign off": every phone decision-card shot timed out on "Sign off").
const MOVES = (await tsImport("../shared/i18n.ts", import.meta.url)).englishText().moves;
const SETTINGS_SCREENS = Object.fromEntries(SETTINGS_CATEGORIES.map(c => [c.id, c.id === "general" ? "projects" : c.id]));
const SETTINGS_TITLES = Object.fromEntries(SETTINGS_CATEGORIES.map(c => [c.id, c.title]));
/** Settings → Follow-up → a category, on either host: 0.16+ opens its screen; 0.15 picks Follow-up's own tab (phone: its row). */
/**
 * activity's failure links (invariant 440, `a-failure-links-to-its-story`): the link's box, kept in
 * activity-link-boxes.json beside the shots (merged, so each scene adds its own), for the review's red boxes.
 */
const ACT_TRUST = () => { try { localStorage.setItem("@paseo:plugin-execution-approval-bypass", "true"); } catch { /* none */ } };
async function activityLinkBox(page, key, testId) {
  const l = page.locator(`[data-testid="${testId}"]`).filter({ visible: true }).first();
  await l.waitFor({ timeout: 60_000 }); await l.scrollIntoViewIfNeeded(); await page.waitForTimeout(500);
  const b = await l.boundingBox();
  const file = join(out, "activity-link-boxes.json");
  const all = JSON.parse(await fs.readFile(file, "utf8").catch(() => "{}"));
  all[`${key}@${page.viewportSize().width}`] = { viewport: page.viewportSize(), boxes: b ? [[Math.round(b.x - 4), Math.round(b.y - 4), Math.round(b.width + 8), Math.round(b.height + 8)]] : [] };
  await fs.writeFile(file, JSON.stringify(all, null, 2));
}
async function openSettingsAt(page, category, vp = page.viewportSize()) {
  // A shot's page opens at desktop width (capture): a phone caller passes PHONE, so narrow to it here, or the "phone" shot
  // is a desktop frame (and on 0.15 the phone-only Sources button below is never drawn, so the click times out).
  const now = page.viewportSize();
  if (vp.width < 768 && now?.width !== vp.width) await page.setViewportSize(vp);
  if (nativeSettingsTabs) {
    await page.goto(`${ORIGIN}/settings/hosts/${SERVER_ID}/plugins/follow-up/${SETTINGS_SCREENS[category]}`);
    await page.locator(`[data-testid="plugin-settings-tab-${SETTINGS_SCREENS[category]}"]`).filter({ visible: true }).first().waitFor();
    return;
  }
  await page.goto(`${ORIGIN}/settings/hosts/${SERVER_ID}/plugins/follow-up/projects`);
  const title = SETTINGS_TITLES[category];
  await (vp.width >= 768 ? page.getByRole("tab", { name: new RegExp(`^${title}`) }) : page.getByRole("button", { name: title, exact: true })).filter({ visible: true }).first().click();
}
/** The sidebar shot's window: every group of the fixture fits, down to Quiet, and the chat beside it lays out whole. */
const SIDEBAR = { width: 960, height: 1060 };
/** Setup's sizes (Tom's screens, up to 2560): a phone, the side panel's 860, 1440, 1920 and 2560. */
const SETUP_SIZES = [["phone", PHONE], ["panel", { width: 860, height: 1000 }], ["1440", DESKTOP], ["1920", { width: 1920, height: 1080 }], ["2560", { width: 2560, height: 1440 }]];
/**
 * The phone detail pane scrolls under a dock pinned to the bottom. Where the dock's top edge cuts a bordered block (an
 * option card, a button), the shot shows a sliver of it above the dock. Scroll the pane just enough that the cut block
 * shows whole, so the dock's edge falls in the gap after it.
 */
async function clearDock(page, inPane, dockButton) {
  const dock = page.getByRole("button", { name: dockButton, exact: true }).filter({ visible: true }).first();
  try { await dock.waitFor({ timeout: 10_000 }); }
  catch { throw new Error(`clearDock: no visible "${dockButton}" button in the dock within 10 s (waited to scroll "${inPane}" clear of it)`); }
  const dockTop = await dock.evaluate(el => el.getBoundingClientRect().top);
  await page.getByText(inPane).first().evaluate((el, edge) => {
    let pane = el.parentElement;
    while (pane && !(pane.scrollHeight > pane.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(pane).overflowY))) pane = pane.parentElement;
    if (!pane) return;
    const blocks = [...pane.querySelectorAll("*")].map(e => ({ e, r: e.getBoundingClientRect(), s: getComputedStyle(e) }))
      .filter(({ r, s }) => r.height > 24 && r.width > 120 && (parseFloat(s.borderTopWidth) > 0 || s.backgroundColor !== "rgba(0, 0, 0, 0)"));
    const cut = blocks.filter(({ r }) => r.top < edge && r.bottom > edge - 12).sort((a, b) => b.r.top - a.r.top)[0];
    if (cut && cut.r.bottom - edge + 12 < 240) pane.scrollTop += cut.r.bottom - edge + 12;
  }, dockTop);
}
/**
 * Opens a workspace's chat from Paseo's sidebar like a person would (deep links land before the host is known). The sidebar shows a project's first rows and folds the rest under
 * "Show more", and the order moves as earlier shots touch workspaces: a later pass found "Billing retries" folded and
 * timed out (ny-brief-same-q-panel-dark, 2026-11-13). Unfold every project until the row is there, then click it.
 */
async function openChat(page, title, prompt) {
  const row = page.getByText(title, { exact: true }).first();
  for (let i = 0; i < 4 && !await row.isVisible().catch(() => false); i++) {
    const more = page.getByText("Show more", { exact: true }).filter({ visible: true }).first();
    if (!await more.isVisible().catch(() => false)) break;
    await more.click();
  }
  await row.click({ timeout: 30000 });
  // The pointer leaves the sidebar, as a person's does once the chat opens: left on the row, the row's hover card
  // covers the chat's left half and eats the scene's next click there ("Ran N commands", pic-card-sent).
  const view = page.viewportSize();
  if (view) await page.mouse.move(view.width - 2, Math.round(view.height / 2));
  await page.getByText(prompt).first().waitFor();
  await composerSettled(page);
}

// Paseo focuses an agent's composer on open and retries until it holds focus or 1.5 s pass by Date.now(); the scenes
// pin the clock, so those 1.5 s never pass and the composer takes focus back from any field a scene clicks first (a
// note's caret "lost on refresh" was this). A scene that opens a chat lets the composer take its focus first.
async function composerSettled(page) {
  for (let i = 0; i < 30; i++) {
    if (await page.evaluate(() => { const a = document.activeElement; return a?.tagName === "TEXTAREA" && /^Message/.test(a.getAttribute("aria-label") ?? a.getAttribute("placeholder") ?? ""); }).catch(() => false)) return;
    await page.waitForTimeout(100);
  }
}

async function shootAll({ shoot, seeded, plugin, home, cli, call }) {
  // dictation-boxes rides on another set's seed and renders only its own shots, so the set's own shots never run.
  if (only.includes("dictation-boxes")) { await dictationBoxesShots({ shoot, call, seeded, home }); return; }
  if (only.includes("layout-search")) {
    for (const theme of ["light", "dark"]) for (const [device, viewport] of [["desktop", DESKTOP], ["phone", PHONE]]) {
      await shoot(`layout-search-${device}-${theme}`, viewport, theme, async page => {
        await openHome(page);
        await page.setViewportSize(viewport);
        const field = page.getByRole("textbox", { name: /^(Search workspaces, branches, PRs|Search, or ask the Assistant|Search or ask the Assistant)$/ }).first();
        await field.fill("דצשרא דקדדןםמ");
        await page.getByText(/Showing results for.*smart session/).waitFor();
        if (await field.inputValue() !== "דצשרא דקדדןםמ") throw new Error("search rewrote the query");
        // The visible result: on a phone the hidden sidebar's copy of the row comes first in the page.
        await page.getByText("Smart Session", { exact: true }).filter({ visible: true }).first().waitFor();

      });
    }
    await shoot("layout-search-physical-desktop-dark", DESKTOP, "dark", async page => {
      await openHome(page);
      const field = page.getByRole("textbox", { name: /^(Search workspaces, branches, PRs|Search, or ask the Assistant|Search or ask the Assistant)$/ }).first();
      await field.fill(""); await field.focus();
      const latin = "smart session", greek = "σμαρτ σεσσιον";
      for (const [i, key] of [...greek].entries()) {
        const code = latin[i] === " " ? "Space" : `Key${latin[i].toUpperCase()}`;
        await field.evaluate((el, e) => el.dispatchEvent(new KeyboardEvent("keydown", { ...e, bubbles: true })), { key, code });
        await page.keyboard.insertText(key);
      }
      await page.getByText(/Showing results for.*smart session/).waitFor();
      await page.keyboard.press("Backspace");
      await page.getByText(/Showing results for.*smart sessio[”\u2069]/).waitFor();
      await field.evaluate(el => el.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true })));
      await page.getByText(/Showing results for.*smart sessio[”\u2069]/).waitFor({ state: "hidden" });
      await field.evaluate(el => el.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true })));
      // Restore a trustworthy fresh sequence for the evidence image.
      await field.fill(""); await field.focus();
      for (const [i, key] of [...greek].entries()) {
        const code = latin[i] === " " ? "Space" : `Key${latin[i].toUpperCase()}`;
        await field.evaluate((el, e) => el.dispatchEvent(new KeyboardEvent("keydown", { ...e, bubbles: true })), { key, code });
        await page.keyboard.insertText(key);
      }
      await page.getByText(/Showing results for.*smart session/).waitFor();
    });
    return;
  }
  if (only.includes("menu-bounds")) return menuBoundsShots({ shoot });
  if (only.includes("feeds")) return checkFeeds({ seeded, call, cli, home });
  if (argv.includes("--whats-new-review")) return whatsNewReview({ shoot, seeded, plugin, home, cli, call });
  if (only.includes("notes-after-update")) return notesAfterUpdate({ shoot, plugin, home, cli, call });
  const billing = WORKSPACES.find(w => w.key === "billing");
  // Review evidence for Report an issue… (invariant 154; not README images): the panel's ⋯ with the
  // entry, the row menu on a phone, the sheet already about the workspace; desktop and phone, light and dark. Each shot
  // fails on any horizontal overflow (bounded's own check).
  if (argv.includes("--report-panel-review")) {
    const panelOpen = async page => {
      await openChat(page, "Billing retries", billing.prompt);
      await page.getByRole("button", { name: "Follow-up", exact: true }).last().click();
      await page.getByRole("button", { name: "More actions for this workspace" }).first().waitFor();
    };
    const entry = page => page.getByRole("menuitem", { name: "Report an issue…" }).filter({ visible: true }).first();
    const noOverflow = async page => {
      const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (over > 0) throw new Error(`horizontal overflow: ${over}px`);
    };
    const sheet = vp => async page => {
      await panelOpen(page);
      await page.getByRole("button", { name: "More actions for this workspace" }).first().click();
      await entry(page).click();
      await page.getByText("About Billing retries", { exact: true }).last().waitFor();
      if (vp !== DESKTOP) { await page.setViewportSize(vp); await page.getByText("About Billing retries", { exact: true }).last().waitFor(); }
      await noOverflow(page);
    };
    for (const sc of ["light", "dark"]) {
      await shoot(`report-panel-more-${sc}`, DESKTOP, sc, async page => {
        await panelOpen(page);
        await page.getByRole("button", { name: "More actions for this workspace" }).first().click();
        await entry(page).waitFor(); await entry(page).hover(); await noOverflow(page);
      });
      await shoot(`report-panel-sheet-${sc}`, DESKTOP, sc, sheet(DESKTOP));
      await shoot(`report-panel-sheet-phone-${sc}`, PHONE, sc, sheet(PHONE));
      // The dry run the agent shows before any yes (scripts/report-preview.ts: the real Reporter, fictional data, offline).
      const { stdout: preview } = await exec("npx", ["tsx", "scripts/report-preview.ts", sc], { cwd: fileURLToPath(new URL("..", import.meta.url)), maxBuffer: 8 << 20 });
      for (const [tag, vp] of [["", DESKTOP], ["-phone", PHONE]]) for (const part of ["top", "workspace"]) await shoot(`report-panel-dryrun${tag}-${part}-${sc}`, vp, sc, async page => {
        if (vp !== DESKTOP) await page.setViewportSize(vp);
        await page.setContent(preview); await noOverflow(page);
        // "workspace": the This workspace section at the top of the view, the only part the workspace adds.
        if (part === "workspace") await page.evaluate(() => [...document.querySelectorAll("p")].find(p => p.textContent === "This workspace")?.scrollIntoView({ block: "start" }));
      });
      await shoot(`report-panel-menu-phone-${sc}`, PHONE, sc, async page => {
        // Opening a chat sizes the page for desktop: open the panel there, then narrow it to the phone and open ⋯.
        await panelOpen(page); await page.setViewportSize(PHONE);
        await page.getByRole("button", { name: "More actions for this workspace" }).filter({ visible: true }).first().click();
        await entry(page).scrollIntoViewIfNeeded(); await entry(page).waitFor(); await noOverflow(page);
      });
    }
    return;
  }
  // Review evidence for the Report an issue sheet itself (before/after a redesign; not README images): opened from the
  // panel's ⋯ (bug, About line) with nothing typed, with ~12 typed lines, and with the Send to picker open (skipped when
  // the sheet has no Send to button), desktop and 390×844, light and dark. Writes report-sheet.json with the dialog's
  // on-screen box per shot. Fails on horizontal overflow; `--report-sheet-before` names the shots `before-` and only records.
  if (argv.includes("--report-sheet-review")) {
    const before = argv.includes("--report-sheet-before");
    const records = [];
    const LONG = ["Steps:", "1. Open the panel on a workspace with two open PRs.", "2. Press ⋯ and pick Mark done.", "3. Undo from the toast within a few seconds.",
      "", "What happened: the row came back, but its PR chips were empty", "until I reloaded the window.", "",
      "Expected: the chips come back with the row, same as before.", "It happens about one time in three, on desktop and phone.",
      "Nothing in the error toast; the row just looks bare.", "Tried with the sidebar view open and closed, same result."].join("\n");
    const dialog = page => page.getByRole("dialog").filter({ hasText: "Report an issue" }).last();
    const measure = async (name, vp, page) => {
      await page.waitForTimeout(400);
      // Desktop: Paseo's dialog. Phone: the bottom sheet has no dialog role, so climb from its title to the first
      // full-width box that starts above it and reaches the window's bottom (the sheet with its handle, not its title row).
      const box = (await dialog(page).count() ? await dialog(page).boundingBox().catch(() => null) : null) ?? await page.evaluate(() => {
        const title = [...document.querySelectorAll("div, span")].find(el => el.childElementCount === 0 && el.textContent === "Report an issue" && el.getClientRects().length);
        if (!title) return null;
        const top = title.getBoundingClientRect().top;
        for (let el = title.parentElement; el && el !== document.body; el = el.parentElement) {
          const r = el.getBoundingClientRect();
          if (r.width >= window.innerWidth - 1 && r.top < top - 16 && r.bottom >= window.innerHeight - 2 && r.height < window.innerHeight) return { x: r.x, y: r.y, width: r.width, height: r.height };
        }
        return null;
      });
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      records.push({ name, viewport: vp, dialog: box && { x: Math.round(box.x), y: Math.round(box.y), width: Math.round(box.width), height: Math.round(box.height) }, overflow });
      if (!box) throw new Error("no Report an issue dialog on screen");
      if (overflow > 0 && !before) throw new Error(`horizontal overflow: ${overflow}px`);
    };
    const open = vp => async page => {
      await openChat(page, "Billing retries", billing.prompt);
      await page.getByRole("button", { name: "Follow-up", exact: true }).last().click();
      await page.getByRole("button", { name: "More actions for this workspace" }).first().click();
      await page.getByRole("menuitem", { name: "Report an issue…" }).filter({ visible: true }).first().click();
      await page.getByText("About Billing retries", { exact: true }).last().waitFor();
      if (vp !== DESKTOP) { await page.setViewportSize(vp); await page.getByText("About Billing retries", { exact: true }).last().waitFor(); }
      // The agent list loads after the sheet opens: wait for it so every shot shows the same Send to.
      await page.getByLabel("Loading agents").waitFor({ state: "detached", timeout: 30_000 }).catch(() => {});
      // The redesign reads its one project instead: Start report waits on it.
      await page.getByRole("button", { name: /^Start report/ }).filter({ visible: true }).last().waitFor({ timeout: 5_000 }).catch(() => {});
      await page.waitForTimeout(400);
    };
    const states = [
      ["closed", async () => true],
      ["long", async page => { await page.getByLabel("Describe it").last().fill(LONG); return true; }],
      ["dropdown", async (page, vp) => {
        const to = page.getByRole("button", { name: "Send to", exact: true }).filter({ visible: true });
        if (!await to.count()) return false;
        await to.last().click(); const agents = page.getByText("Agents", { exact: true }).last(); await agents.waitFor();
        if (vp !== DESKTOP) await agents.scrollIntoViewIfNeeded();
        return true;
      }],
    ];
    const sheetShot = async (state, drive, tag, vp, sc) => {
      const name = `${before ? "before-" : ""}report-sheet-${state}${tag}-${sc}`;
      let skipped = false;
      const shot = async page => {
        await open(vp)(page);
        if (!await drive(page, vp)) { skipped = true; return; }
        await measure(name, vp, page);
      };
      // A shot whose state the sheet doesn't have (no Send to) is dropped silently, with no file left behind.
      await shoot(name, vp, sc, shot);
      if (skipped) { await fs.rm(join(out, `follow-up-${name}.png`), { force: true }); records.push({ name, skipped: "no Send to button" }); }
    };
    for (const sc of ["light", "dark"]) for (const [tag, vp] of [["", DESKTOP], ["-phone", PHONE]]) for (const [state, drive] of states) await sheetShot(state, drive, tag, vp, sc);
    if (!before) {
      const noOverflow = async (name, vp, page) => {
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        records.push({ name, viewport: vp, overflow });
        if (overflow > 0) throw new Error(`horizontal overflow: ${overflow}px`);
      };
      // The report agent's question (REPORT_STATES): Home's Needs you on desktop, the workspace's panel on a phone.
      const report = REPORT_STATES[0];
      const options = page => page.getByRole("radiogroup", { name: /Options for Q1/ }).filter({ visible: true }).first();
      for (const sc of ["light", "dark"]) {
        await shoot(`report-question-home-${sc}`, DESKTOP, sc, async page => {
          await openHome(page); await openHomeRow(page, report.title);
          await options(page).waitFor({ timeout: 60_000 }); await page.getByText("File it", { exact: true }).filter({ visible: true }).first().waitFor();
          await page.waitForTimeout(600); await noOverflow(`report-question-home-${sc}`, DESKTOP, page);
        });
        await shoot(`report-question-panel-phone-${sc}`, PHONE, sc, async page => {
          await openChat(page, report.title, report.prompt);
          await page.getByRole("button", { name: "Follow-up", exact: true }).last().click();
          await page.setViewportSize(PHONE);
          await options(page).waitFor({ timeout: 60_000 }); await page.getByText("File this bug report?").filter({ visible: true }).first().scrollIntoViewIfNeeded();
          await page.waitForTimeout(600); await noOverflow(`report-question-panel-phone-${sc}`, PHONE, page);
        });
      }
      // The outcome toast: a filed report row in reports.json (the store re-reads the file when it changes); the
      // app's one watcher reads it when Home opens. Rewritten before each shot, since showing it marks it seen.
      const filed = async () => {
        const iso = new Date(at(190)).toISOString();
        await fs.writeFile(join(home, "plugin-data", "follow-up", "reports.json"), JSON.stringify({ reports: [{ id: `shots-${Date.now()}`, kind: "bug", title: "Bug: Send stays queued after a reload",
          workspaceId: "ws-shots-report", agentId: "agent-shots-report", subjectId: null, state: "filed", url: "https://github.com/example/app/issues/412",
          issueTitle: "Send stays queued after a reload", reason: null, startedAt: iso, endedAt: iso, archivedAt: iso, seenAt: null }] }, null, 2));
      };
      // The toast closes before a settled frame: it is taken the moment it shows (shoot.now) under its own name, and the
      // settled frame after it is dropped.
      for (const sc of ["light", "dark"]) for (const [tag, vp] of [["", DESKTOP], ["-phone", PHONE]]) {
        const name = `report-toast${tag}-${sc}`;
        await shoot(`${name}-settled`, vp, sc, async page => {
          await filed();
          await openHome(page); if (vp !== DESKTOP) await page.setViewportSize(vp);
          await page.getByText("Issue filed: Send stays queued after a reload").filter({ visible: true }).first().waitFor({ timeout: 60_000 });
          await page.getByText("Open issue", { exact: true }).filter({ visible: true }).first().waitFor();
          await noOverflow(name, vp, page);
          await shoot.now(name, page, sc);
        });
        await fs.rm(join(out, `follow-up-${name}-settled.png`), { force: true });
      }
      // Last, since each one opens a real report workspace on the harness daemon: a line typed, then Start report.
      const sent = async page => {
        await page.getByLabel("Describe it").last().fill("An answer I sent stays Queued after a reload.");
        await page.getByRole("button", { name: /^Start report/ }).filter({ visible: true }).last().click();
        // Its own record by name, never a /^Started/ pattern (screenshots-real-clock.test.ts), or the failure line.
        const done = page.getByText("Started Bug: An answer I sent stays Queued after a reload", { exact: true }).or(page.getByText(/^Not sent:/)).filter({ visible: true }).first();
        await done.waitFor({ timeout: 90_000 });
        log(`report-sheet-sent: ${await done.textContent()}`);
        return true;
      };
      for (const sc of ["light", "dark"]) for (const [tag, vp] of [["", DESKTOP], ["-phone", PHONE]]) await sheetShot("sent", sent, tag, vp, sc);
    }
    await fs.writeFile(join(out, "report-sheet.json"), JSON.stringify(records, null, 2) + "\n");
    return;
  }
  // Review evidence for Rename title with AI (not README images): the row menu item, the panel's More button and menu, the
  // dialog suggesting, ready, edited and failed, the toast with Undo and the Undo link; desktop and phone, dark and light.
  if (argv.includes("--rename-review")) {
    const mode = m => fs.writeFile(join(home, "claude-mode"), m);
    // One state can't hold the harness slot: each shot gets 90 s, then fails on its own and the run moves on.
    // --rename-only a,b: a subset of these shots (the rest are skipped).
    const pick = arg("--rename-only")?.split(",").map(x => x.trim());
    const bounded = async (name, ...rest) => {
      if (pick && !pick.includes(name)) return;
      let timer;
      const late = new Promise(r => { timer = setTimeout(() => { failures.push(`${name} (timed out)`); r(); }, 90_000); });
      try { await Promise.race([shoot(name, ...rest), late]); } finally { clearTimeout(timer); }
    };
    const billingId = seeded.workspaces.find(w => w.key === "billing").workspaceId;
    const rowMenuAt = async page => {
      await openHome(page);
      await (await homeRow(page, "Billing retries")).click({ button: "right", position: { x: 160, y: 18 } });
      const menu = page.getByRole("menu", { name: "Actions for Billing retries" });
      await menu.getByRole("menuitem", { name: "Rename title with AI…" }).waitFor();
      return menu;
    };
    const dialog = (vp, wait) => async page => {
      await (await rowMenuAt(page)).getByRole("menuitem", { name: "Rename title with AI…" }).click();
      if (vp !== DESKTOP) await page.setViewportSize(vp);
      await wait(page);
    };
    const ready = page => page.getByRole("textbox", { name: "New name" }).last().evaluate(el => el.value.length > 0 || Promise.reject(new Error("empty"))).catch(async () => { await page.waitForFunction(() => [...document.querySelectorAll('[aria-label="New name"]')].some(el => el.value)); });
    if (argv.includes("--rename-fixup-review")) {
      await mode("repair");
      for (const scheme of ["light", "dark"]) await bounded(`rename-fixed-${scheme}`, DESKTOP, scheme, dialog(DESKTOP, async page => {
        await ready(page);
        const name = await page.getByRole("textbox", { name: "New name" }).last().inputValue();
        if (name !== "Add backoff for soft card declines in billing") throw new Error("repairable model reply was not normalized");
        if (!await page.getByRole("button", { name: "Rename", exact: true }).last().isEnabled()) throw new Error("repaired suggestion cannot be renamed");
      }));
      await mode("unusable");
      for (const scheme of ["light", "dark"]) await bounded(`rename-editable-${scheme}`, DESKTOP, scheme, dialog(DESKTOP, async page => {
        await ready(page);
        await page.getByText("Use words, not a branch name.", { exact: true }).last().waitFor();
        if (await page.getByText("Couldn't suggest a name. Type one, or try again.", { exact: true }).count()) throw new Error("unusable model reply was shown as a provider failure");
        if (await page.getByRole("button", { name: "Rename", exact: true }).last().isEnabled()) throw new Error("an invalid candidate can bypass the name rule");
      }));
      return;
    }
    const panelOpen = async page => {
      await openChat(page, "Billing retries", billing.prompt);
      await page.getByRole("button", { name: "Follow-up", exact: true }).last().click();
      await page.getByRole("button", { name: "More actions for this workspace" }).first().waitFor();
    };
    await bounded("rename-menu", DESKTOP, "dark", async page => { await rowMenuAt(page); });
    await bounded("rename-panel-header", DESKTOP, "light", async page => { await panelOpen(page); });
    await bounded("rename-panel-more", DESKTOP, "dark", async page => {
      await panelOpen(page);
      await page.getByRole("button", { name: "More actions for this workspace" }).first().click();
      await page.getByRole("menuitem", { name: "Rename title with AI…" }).waitFor();
    });
    await mode("slow");
    for (const [n, vp, sc] of [["rename-suggesting", DESKTOP, "dark"], ["rename-suggesting-phone-light", PHONE, "light"]])
      await bounded(n, vp, sc, dialog(vp, page => page.getByText("Suggesting a name…").last().waitFor()));
    // Let the slow replies drain from the job queue (one at a time) before the next state.
    await new Promise(r => setTimeout(r, 42000));
    await mode("fail");
    for (const [n, vp, sc] of [["rename-error", DESKTOP, "dark"], ["rename-error-phone-light", PHONE, "light"]])
      await bounded(n, vp, sc, dialog(vp, page => page.getByText(/Couldn't suggest a name/).last().waitFor()));
    await mode("ready");
    for (const [n, vp, sc] of [["rename-ready", DESKTOP, "dark"], ["rename-ready-light", DESKTOP, "light"], ["rename-ready-phone", PHONE, "dark"], ["rename-ready-phone-light", PHONE, "light"]])
      await bounded(n, vp, sc, dialog(vp, ready));
    await bounded("rename-invalid", DESKTOP, "dark", dialog(DESKTOP, async page => {
      await ready(page);
      await page.getByRole("textbox", { name: "New name" }).last().fill("feat/retry-soft-declines");
      await page.getByText("Use words, not a branch name.").last().waitFor();
    }));
    await bounded("rename-toast", DESKTOP, "dark", dialog(DESKTOP, async page => {
      await ready(page);
      await page.getByRole("button", { name: "Rename" }).last().click();
      await page.getByText(/^Renamed to Add APP-142 backoff for soft card declines/).last().waitFor();
      // The toast lasts 10 s (held under the pointer): shoot it now, with the pointer resting on it.
      await page.getByText(/^Renamed to Add APP-142/).last().hover();
      await page.screenshot({ path: join(out, "follow-up-rename-toast-live.png"), animations: "disabled", caret: "hide" });
    }));
    await bounded("rename-undo-link", DESKTOP, "light", async page => {
      await openHome(page);
      await (await homeRow(page, "Add APP-142 backoff for soft card declines")).click({ button: "right", position: { x: 160, y: 18 } });
      await page.getByRole("menuitem", { name: "Rename title with AI…" }).click();
      await page.getByRole("button", { name: "Undo last rename" }).last().waitFor();
      await page.getByText("Suggesting a name…").last().waitFor({ state: "detached" });
    });
    await call("follow.rename-workspace", { workspaceId: billingId, undo: true }).catch(error => log(`undo after review: ${error.message}`));
  }
  // The sort menu's footer (--sortfoot-review, Paseo 0.16): only when the ranking last ran. The ranker is turned on so
  // the menu has Re-rank now, with ranker.json's last run in the future so the schedule never calls a real model.
  // Never ran first (no priorities: "Not ranked yet"), then priorities set through the agent tool ("Ranked …"), on
  // the sidebar view's menu and on Home's. Everything is put back after.
  if (argv.includes("--sortfoot-review")) {
    const rankerFile = join(home, "plugin-data", "follow-up", "ranker.json");
    await fs.writeFile(rankerFile, JSON.stringify({ version: 1, lastHash: null, lastRunAt: "2099-01-01T00:00:00.000Z", lastModelAt: null, day: null, runsToday: 0, health: {}, notStarted: [], last: null, slackSince: null, planning: null, prev: {}, model: null }));
    const caller = seeded.workspaces.find(w => w.key === "audit").agentId;
    await actPlanned(call, caller, "set_display", { values: { enable_ranker: true } });
    const sidebarMenu = async page => {
      await page.goto(`${ORIGIN}/settings/sidebar`);
      await page.getByText("Default view", { exact: true }).first().click();
      await page.getByText("Follow-up: Needs you", { exact: true }).last().click();
      await openHome(page);
      const view = page.getByTestId("plugin-sidebar-view");
      await view.getByRole("button", { name: /^Display: / }).first().click();
      await page.getByRole("menuitem", { name: /^Sort/ }).first().click();
      await page.getByRole("menuitem", { name: /Re-rank now/ }).first().waitFor({ timeout: 60000 });
      return view;
    };
    const footer = async (scope, text) => { await scope.getByText(text).first().waitFor({ timeout: 30000 }); log(`sortfoot: footer reads "${await scope.getByText(text).first().textContent()}"`); };
    await shoot("sortfoot-never-ran-dark", SIDEBAR, "dark", async page => { await footer(await sidebarMenu(page), "Not ranked yet"); });
    await actPlanned(call, caller, "set_priorities", { priorities: [{ workspace: seeded.workspaces.find(w => w.key === "billing").workspaceId, score: 90, reason: "Declines are piling up" }, { workspace: seeded.workspaces.find(w => w.key === "csv").workspaceId, score: 70, reason: "Waiting on one answer" }], replace: true });
    await shoot("sortfoot-sidebar-light", SIDEBAR, "light", async page => { await footer(await sidebarMenu(page), /^Ranked /); });
    await shoot("sortfoot-home-dark", SIDEBAR, "dark", async page => {
      await openHome(page);
      // Home's own sort button, not the sidebar view's beside it.
      for (const b of await page.getByRole("button", { name: /^Display: / }).all()) if (!await b.evaluate(e => !!e.closest('[data-testid="plugin-sidebar-view"]'))) { await b.click(); break; }
      await page.getByRole("menuitem", { name: /^Sort/ }).first().click();
      await page.getByRole("menuitem", { name: /Re-rank now/ }).first().waitFor({ timeout: 30000 });
      await footer(page, /^Ranked /);
    });
    await actPlanned(call, caller, "set_display", { values: { enable_ranker: false } });
    await fs.rm(rankerFile, { force: true });
  }
  // Sidebar parity (--parity-review, Paseo 0.17 with pins: HARNESS_PASEO=0.16 runs the ~/.local CLI): the sidebar view
  // as Paseo's sidebar plus Follow-up's line (invariant sidebar-view-is-paseo-s-sidebar-plus-follow-up-s-line). Two
  // workspaces pinned from Follow-up's own row menu (Paseo's pin), then: the view dark and light, the Display menu,
  // Grouping › Project, Home on a phone and on a desktop after Running became Working.
  if (argv.includes("--parity-review")) {
    const caller = seeded.workspaces.find(w => w.key === "audit").agentId;
    const parityView = async page => {
      await page.goto(`${ORIGIN}/settings/sidebar`);
      await page.getByText("Default view", { exact: true }).first().click();
      await page.getByText("Follow-up: Needs you", { exact: true }).last().click();
      await openHome(page);
      await page.setViewportSize(SIDEBAR);
      const view = page.getByTestId("plugin-sidebar-view");
      await view.getByRole("button", { name: /^Billing retries/ }).first().waitFor({ timeout: 60000 });
      return view;
    };
    const pin = async (page, view, title) => {
      await view.getByRole("button", { name: new RegExp(`^${title}`) }).first().click({ button: "right", position: { x: 60, y: 12 } });
      await page.getByRole("menu", { name: `Actions for ${title}` }).getByRole("menuitem", { name: "Pin to top" }).click();
      await view.getByText("Pinned", { exact: true }).first().waitFor({ timeout: 30000 });
    };
    const pinnedFirst = async view => { const t = await view.innerText(); if (t.indexOf("Pinned") < 0 || t.indexOf("Pinned") > t.indexOf("Webhook signing")) throw new Error("Pinned is not on top"); };
    await shoot("parity-sidebar-dark", SIDEBAR, "dark", async page => {
      const view = await parityView(page);
      await pin(page, view, "Billing retries");
      await pin(page, view, "Webhook signing");
      await pinnedFirst(view);
      if (await view.getByText("Running", { exact: true }).count()) throw new Error("the Running group is still named Running");
    });
    await shoot("parity-sidebar-light", SIDEBAR, "light", async page => { await pinnedFirst(await parityView(page)); });
    await shoot("parity-menu-dark", SIDEBAR, "dark", async page => {
      const view = await parityView(page);
      await view.getByRole("button", { name: /^Display: / }).first().click();
      await page.getByRole("menuitem", { name: /^Background/ }).first().waitFor();
    });
    await shoot("parity-grouping-menu-dark", SIDEBAR, "dark", async page => {
      const view = await parityView(page);
      await view.getByRole("button", { name: /^Display: / }).first().click();
      await page.getByRole("menuitem", { name: /^Group by/ }).first().click();
      await page.getByRole("menuitem", { name: /^Project/ }).first().waitFor();
    });
    await shoot("parity-grouping-project-dark", SIDEBAR, "dark", async page => {
      const view = await parityView(page);
      await view.getByRole("button", { name: /^Display: / }).first().click();
      await page.getByRole("menuitem", { name: /^Group by/ }).first().click();
      await page.getByRole("menuitem", { name: /^Project/ }).first().click();
      await view.getByRole("button", { name: /^Display: grouping Project/ }).first().waitFor({ timeout: 15000 });
    });
    // Grouped by project, each project head draws Paseo's icon for it (invariant 480): Home, the sidebar view and phones.
    const projectHead = async page => { await page.getByRole("button", { name: /^app, \d+\. Collapse/ }).first().waitFor({ timeout: 30000 }); };
    for (const scheme of ["light", "dark"]) {
      await shoot(`parity-project-icons-home-${scheme}`, DESKTOP, scheme, async page => { await openHome(page); await projectHead(page); });
      await shoot(`parity-project-icons-sidebar-${scheme}`, SIDEBAR, scheme, async page => { await parityView(page); await projectHead(page); });
      await shoot(`parity-project-icons-phone-${scheme}`, PHONE, scheme, async page => { await openHome(page); await page.setViewportSize(PHONE); await projectHead(page); });
    }
    await actPlanned(call, caller, "set_display", { values: { home_view: { grouping: "status" } } });
    await shoot("parity-phone-dark", PHONE, "dark", async page => {
      await openHome(page);
      await page.setViewportSize(PHONE);
      await page.getByText("Pinned", { exact: true }).first().waitFor({ timeout: 30000 });
    });
    for (const scheme of ["dark", "light"]) await shoot(`parity-home-${scheme}`, DESKTOP, scheme, async page => {
      await openHome(page);
      await page.getByText("Needs you", { exact: true }).first().waitFor({ timeout: 30000 });
      log(`parity: Home shows Working ${await page.getByText("Working", { exact: true }).count()}, Running ${await page.getByText("Running", { exact: true }).count()}`);
    });
  }
  // Display filters (--filter-review; pins need Paseo 0.17+, HARNESS_PASEO=0.19): the Project filter off and on, the Display menu, the row
  // menu, a peek, Paseo's sidebar badge, Catch up's end and the phone, light and dark. Invented projects app and web.
  if (argv.includes("--filter-review")) {
    const caller = seeded.workspaces.find(w => w.key === "audit").agentId;
    const rest = async page => { await page.mouse.move(1100, 880); await page.waitForTimeout(300); };
    const setFocus = async projects => { await actPlanned(call, caller, "set_display", { values: { home_view: { projects, labels: [] } } }); };
    const homeButton = async page => { for (const b of await page.getByRole("button", { name: /^Display: / }).all()) if (!await b.evaluate(e => !!e.closest('[data-testid="plugin-sidebar-view"]'))) return b; throw new Error("no Display button on Home"); };
    const pin = async (page, view, title) => {
      await view.getByRole("button", { name: new RegExp(`^${title}`) }).first().click({ button: "right", position: { x: 60, y: 12 } });
      await page.getByRole("menu", { name: `Actions for ${title}` }).getByRole("menuitem", { name: "Pin to top" }).click();
      await view.getByText("Pinned", { exact: true }).first().waitFor({ timeout: 30000 });
    };
    const trust = () => { try { localStorage.setItem("@paseo:plugin-execution-approval-bypass", "true"); } catch { /* none */ } };
    const fshoot = (name, vp, theme, drive, opts = {}) => shoot(name, vp, theme, drive, { init: trust, ...opts });
    for (const scheme of ["light", "dark"]) {
      await fshoot(`filter-badge-off-${scheme}`, DESKTOP, scheme, async page => { await openHome(page); await page.getByText("Needs you", { exact: true }).first().waitFor({ timeout: 60000 }); await rest(page); return { x: 0, y: 0, width: 400, height: 420 }; }, { scale: 2 });
    }
    await setFocus(["app"]);
    for (const scheme of ["light", "dark"]) {
      await fshoot(`filter-badge-on-${scheme}`, DESKTOP, scheme, async page => { await openHome(page); await page.getByTestId("follow-up-filter-line").first().waitFor({ timeout: 60000 }); await rest(page); return { x: 0, y: 0, width: 400, height: 420 }; }, { scale: 2 });
    }
    await setFocus([]);
    const focusView = async page => {
      await page.goto(`${ORIGIN}/settings/sidebar`);
      await page.getByRole("button", { name: "Allow", exact: true }).first().click({ timeout: 4000 }).catch(() => {});
      await page.getByText("Default view", { exact: true }).first().click();
      await page.getByText("Follow-up: Needs you", { exact: true }).last().click();
      await openHome(page);
      const view = page.getByTestId("plugin-sidebar-view");
      await view.getByRole("button", { name: /^Billing retries/ }).first().waitFor({ timeout: 60000 });
      return view;
    };
    await fshoot("filter-pin-setup-dark", DESKTOP, "dark", async page => {
      const view = await focusView(page);
      await pin(page, view, "Billing retries");
      // A web pin that needs you: Show only app must hide it from Pinned too.
      await pin(page, view, "Search filters");
    });
    for (const scheme of ["light", "dark"]) {
      await fshoot(`filter-off-home-${scheme}`, DESKTOP, scheme, async page => { await focusView(page); await rest(page); });
      await fshoot(`filter-menu-root-${scheme}`, DESKTOP, scheme, async page => {
        await focusView(page);
        await (await homeButton(page)).click();
        await page.getByRole("menuitem", { name: /^Project/ }).first().waitFor();
      });
      await fshoot(`filter-menu-page-${scheme}`, DESKTOP, scheme, async page => {
        await focusView(page);
        await (await homeButton(page)).click();
        await page.getByRole("menuitem", { name: /^Project/ }).first().click();
        await page.getByRole("menuitem", { name: /^Off/ }).first().waitFor();
      });
      await fshoot(`filter-row-menu-${scheme}`, DESKTOP, scheme, async page => {
        const view = await focusView(page);
        await view.getByRole("button", { name: /^Webhook signing/ }).first().click({ button: "right", position: { x: 60, y: 12 } });
        await page.getByRole("menuitem", { name: "Show only app" }).first().waitFor();
      });
    }
    await setFocus(["app"]);
    for (const scheme of ["light", "dark"]) {
      await fshoot(`filter-on-home-${scheme}`, DESKTOP, scheme, async page => {
        const view = await focusView(page);
        await view.getByTestId("follow-up-filter-line").waitFor({ timeout: 30000 });
        if (await view.getByRole("button", { name: /^Search filters/ }).count()) throw new Error("a pinned web workspace still shows under Project: app");
        await rest(page);
      });
      await fshoot(`filter-peek-${scheme}`, DESKTOP, scheme, async page => {
        const view = await focusView(page);
        await view.getByRole("button", { name: /you elsewhere\. Show everything here$/ }).first().click();
        await view.getByText("Showing everything", { exact: true }).waitFor();
        await rest(page);
      });
      await fshoot(`filter-log-${scheme}`, DESKTOP, scheme, async page => {
        await openHome(page);
        await page.goto(`${homeUrl(ORIGIN, SERVER_ID)}?param.view=log&param.n=${Date.now()}`);
        await page.getByText("Done while you were away", { exact: true }).first().waitFor({ timeout: 30000 });
        await rest(page);
      });
      await fshoot(`filter-catchup-${scheme}`, DESKTOP, scheme, async page => {
        await openHome(page);
        await page.getByRole("button", { name: /^Catch up/ }).first().click();
        await page.waitForTimeout(1500);
        await rest(page);
      });
      // Catch up's end: skip each workspace until the last screen names the filter and what waits elsewhere.
      await fshoot(`filter-catchup-end-${scheme}`, DESKTOP, scheme, async page => {
        await openHome(page);
        await page.getByRole("button", { name: /^Catch up/ }).first().click();
        await page.waitForTimeout(1500);
        const end = page.getByText(/^Project: app\./).first();
        for (let i = 0; i < 12 && !await end.isVisible().catch(() => false); i++) { await page.getByRole("button", { name: /^Skip/ }).last().click().catch(() => {}); await page.waitForTimeout(500); }
        await end.waitFor({ timeout: 10000 });
        await rest(page);
      });
      await fshoot(`filter-on-phone-${scheme}`, PHONE, scheme, async page => {
        await openHome(page);
        await page.setViewportSize(PHONE);
        await page.getByTestId("follow-up-filter-line").first().waitFor({ timeout: 30000 });
      });
      await fshoot(`filter-peek-phone-${scheme}`, PHONE, scheme, async page => {
        await openHome(page);
        await page.setViewportSize(PHONE);
        await page.getByRole("button", { name: /you elsewhere\. Show everything here$/ }).first().click();
        await page.getByText("Showing everything", { exact: true }).first().waitFor();
      });
    }
    // Display → Active (invariant 294) joins the filter line as its second part: one line, one elsewhere count, End.
    await actPlanned(call, caller, "set_display", { values: { home_active: "7", sidebar_active: "7" } });
    for (const scheme of ["light", "dark"]) {
      await fshoot(`filter-active-${scheme}`, DESKTOP, scheme, async page => {
        const view = await focusView(page);
        await view.getByText(/^Project: app · Active in the last week/).first().waitFor({ timeout: 30000 });
        await rest(page);
      });
      await fshoot(`filter-active-phone-${scheme}`, PHONE, scheme, async page => {
        await openHome(page);
        await page.setViewportSize(PHONE);
        await page.getByText(/^Project: app · Active in the last week/).first().waitFor({ timeout: 30000 });
      });
    }
    await setFocus([]);
    await fshoot("filter-active-only-dark", DESKTOP, "dark", async page => {
      const view = await focusView(page);
      await view.getByText(/^Active in the last week/).first().waitFor({ timeout: 30000 });
      await rest(page);
    });
    await actPlanned(call, caller, "set_display", { values: { home_active: "any", sidebar_active: "any" } });
  }
  // Section search (--secsearch-review, Paseo 0.16): the panel's Pull requests, Tasks and Activity searched in place, on
  // Billing retries with five more tasks (three done, so the "done" fold holds them). Each section light and dark (the
  // other cards show the icon at rest), a no-match, and the phone (the larger view at 390) in light.
  if (argv.includes("--secsearch-review")) {
    const ws = seeded.workspaces.find(w => w.key === "billing");
    const tasks = [
      ["Backfill retry_count for open invoices", "pending", ""],
      ["Watch the dunning email bounce rate for a week", "waiting", ""],
      ["Cap retries at four attempts", "done", "Retries stop after the fourth charge attempt, and the dunning email goes out after it."],
      ["Log each retry with the invoice id", "done", "Every retry writes the invoice id and the attempt number to the billing log."],
      ["Skip retries for hard declines", "done", "stolen_card and lost_card go straight to the dunning email; only soft declines retry."],
    ];
    for (const [title, status, evidence] of tasks) await call("follow.obligation", { agentId: ws.agentId, title, status, ...(evidence ? { evidence } : {}) });
    const panel = async page => {
      await openChat(page, billing.title, billing.prompt);
      await page.getByRole("button", { name: "Follow-up", exact: true }).last().click();
      await page.getByRole("button", { name: /^Pull request 142: / }).first().waitFor({ timeout: 60000 });
    };
    /** Opens a section's search, types the query, and brings that card to the top of the panel. */
    const searchIn = (placeholder, query, wait) => async page => {
      await page.getByRole("button", { name: placeholder, exact: true }).last().click();
      const field = page.getByPlaceholder(placeholder).last();
      await field.fill(query);
      await wait(page);
      await field.evaluate(el => el.scrollIntoView({ block: "center" }));
      await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    };
    const tasksDunning = searchIn("Search tasks", "dunning", page => page.getByText(/^Evidence · /).last().waitFor());
    const shots = [
      ["secsearch-tasks", "light", async page => { await panel(page); await tasksDunning(page); }],
      ["secsearch-tasks", "dark", async page => { await panel(page); await tasksDunning(page); }],
      // A merged PR from the "more merged" fold, found by its title.
      ["secsearch-prs", "light", async page => { await panel(page); await searchIn("Search pull requests", "schedule", p => p.getByText("1 of 3").last().waitFor())(page); }],
      // A failing check's name: line 2 becomes "Check · test".
      ["secsearch-prs", "dark", async page => { await panel(page); await searchIn("Search pull requests", "test", p => p.getByText(/^Check · /).last().waitFor())(page); }],
      ["secsearch-activity", "light", async page => { await panel(page); await searchIn("Search activity", "declined", p => p.getByRole("tab", { name: /^Questions, 1/ }).last().waitFor())(page); }],
      ["secsearch-activity-questions", "dark", async page => {
        await panel(page);
        await searchIn("Search activity", "declined", p => p.getByRole("tab", { name: /^Questions, 1/ }).last().waitFor())(page);
        await page.getByRole("tab", { name: /^Questions, 1/ }).last().click();
        await page.getByRole("button", { name: questionRowName("Q1") }).last().waitFor();
      }],
      ["secsearch-nomatch", "dark", async page => { await panel(page); await searchIn("Search tasks", "zebra", p => p.getByText("No tasks match ‘zebra’").last().waitFor())(page); }],
    ];
    for (const [name, scheme, drive] of shots) await shoot(`${name}-${scheme}`, DESKTOP, scheme, drive);
    await shoot("secsearch-phone-light", PHONE, "light", async page => {
      await panel(page);
      await page.getByRole("button", { name: "Search tasks", exact: true }).last().waitFor({ timeout: 60000 });
      await page.setViewportSize(PHONE);
      await tasksDunning(page);
      if (await page.evaluate(() => document.documentElement.scrollWidth) > PHONE.width) throw new Error("secsearch-phone scrolls sideways");
    });
  }
  // GitHub limit low (--github-wait-review): the account's GraphQL budget under Follow-up's 20 % reserve, so its PR
  // reads wait for the reset and the panel's Pull requests card says until when (Workspace.githubWait). Billing retries'
  // panel, desktop light and dark, and the larger view at 390 light and dark.
  if (argv.includes("--github-wait-review")) {
    const fixture = join(home, "gh-fixture.json");
    const clock = JSON.parse(await fs.readFile(clockFile, "utf8"));
    const resetAt = new Date(Math.max(clock.fake + (Date.now() - clock.real) * clock.rate, BASE + VIEW) + 25 * 60_000).toISOString();
    const d = JSON.parse(await fs.readFile(fixture, "utf8"));
    await fs.writeFile(fixture, JSON.stringify({ ...d, _rate: { cost: 1, remaining: 640, limit: 5000, resetAt } }));
    const panel = async page => {
      await openChat(page, billing.title, billing.prompt);
      await page.getByRole("button", { name: "Follow-up", exact: true }).last().click();
      await page.getByText(/^GitHub limit low · updates again at /).last().waitFor({ timeout: 90000 });
    };
    for (const scheme of ["light", "dark"]) await shoot(`github-wait-${scheme}`, DESKTOP, scheme, async page => {
      await panel(page);
      await page.getByText(/^GitHub limit low/).last().evaluate(el => el.scrollIntoView({ block: "center" }));
    });
    for (const scheme of ["light", "dark"]) await shoot(`github-wait-phone-${scheme}`, PHONE, scheme, async page => {
      await panel(page);
      await page.setViewportSize(PHONE);
      const line = page.getByText(/^GitHub limit low/).last();
      await line.waitFor({ timeout: 60000 });
      await line.evaluate(el => el.scrollIntoView({ block: "center" }));
      if (await page.evaluate(() => document.documentElement.scrollWidth) > PHONE.width) throw new Error("github-wait-phone scrolls sideways");
    });
    await fs.writeFile(fixture, JSON.stringify(d));
  }
  // The filter's ranking (--rank-review, Paseo 0.16): two workspaces renamed so "staging" is in their titles, while it
  // stays in other rows' second lines (Search filters' permission, SSO login's next step). Inside each group the title
  // matches come first, in the list's order; the second-line matches follow. Renames are undone after.
  if (argv.includes("--rank-review")) {
    const renamed = [["webhooks", "Webhook signing on staging"], ["email", "Staging onboarding email"]]
      .map(([key, title]) => ({ id: seeded.workspaces.find(w => w.key === key).workspaceId, title }));
    for (const r of renamed) await call("follow.rename-workspace", { workspaceId: r.id, title: r.title });
    for (const scheme of ["light", "dark"]) {
      await shoot(`rank-filter-${scheme}`, SIDEBAR, scheme, async page => {
        await page.goto(`${ORIGIN}/settings/sidebar`);
        await page.getByText("Default view", { exact: true }).first().click();
        await page.getByText("Follow-up: Needs you", { exact: true }).last().click();
        await openHome(page);
        const view = page.getByTestId("plugin-sidebar-view");
        await view.getByRole("button", { name: /^Staging onboarding email/ }).first().waitFor({ timeout: 60000 });
        await view.getByPlaceholder("Filter workspaces").fill("staging");
        await view.getByRole("button", { name: /^SSO login/ }).first().waitFor();
        const order = await view.getByRole("button", { name: /^(Webhook signing on staging|Staging onboarding email|Search filters|SSO login)/ }).evaluateAll(els => els.map(e => (e.getAttribute("aria-label") ?? "").split(".")[0]));
        log(`rank: filter "staging" draws ${order.join(" · ")}`);
      });
    }
    for (const r of renamed) await call("follow.rename-workspace", { workspaceId: r.id, undo: true }).catch(error => log(`undo after rank review: ${error.message}`));
  }
  // The sidebar filter is Home's search (--only sidebar-search, Paseo 0.16+: sidebar-filter-uses-home-search). One
  // workspace in Waiting on others is renamed so "staging" is its title, while it stays in Needs-you rows' second lines
  // (Search filters' permission). Desktop: the sidebar view filtered and Home's search for the same query in one frame;
  // phone: the sidebar drawer filtered. Checks that both draw the same rows in the same order. The rename is undone after.
  if (only.includes("sidebar-search")) {
    const renamed = [{ id: seeded.workspaces.find(w => w.key === "invites").workspaceId, title: "Staging invite links" }];
    for (const r of renamed) await call("follow.rename-workspace", { workspaceId: r.id, title: r.title });
    const Q = "staging";
    // --before: the same frames on the old code, for comparison; the checks only log there.
    const check = (ok, message) => { if (ok) return; if (argv.includes("--before")) log(`sidebar-search (before): ${message}`); else throw new Error(message); };
    const names = /^(Staging invite links|Onboarding email|Search filters|SSO login|Billing retries|Webhook signing|Usage dashboard|Team invites|Push settings|Contact import|Invoice PDFs|Dark mode tokens|Audit log export)/;
    const orderIn = async loc => loc.getByRole("button", { name: names }).evaluateAll(els => els.map(e => (e.getAttribute("aria-label") ?? "").split(/[.,]/)[0]));
    const pickView = async page => {
      await page.goto(`${ORIGIN}/settings/sidebar`);
      await page.getByText("Default view", { exact: true }).first().click();
      await page.getByText("Follow-up: Needs you", { exact: true }).last().click();
      await openHome(page);
      const view = page.getByTestId("plugin-sidebar-view");
      await view.getByRole("button", { name: /^Staging invite links/ }).first().waitFor({ timeout: 60000 });
      return view;
    };
    for (const scheme of ["light", "dark"]) {
      await shoot(`sidebar-search-${scheme}`, DESKTOP, scheme, async page => {
        const view = await pickView(page);
        await view.getByPlaceholder("Filter workspaces").fill(Q);
        await view.getByRole("button", { name: /^SSO login/ }).first().waitFor();
        const home = page.getByPlaceholder(/^Search/).first();
        await home.fill(Q);
        await page.waitForTimeout(800);
        const side = await orderIn(view);
        const all = await orderIn(page.locator("body"));
        const homeRows = all.slice(side.length);
        log(`sidebar-search: sidebar "${Q}" draws ${side.join(" · ")}; Home draws ${homeRows.join(" · ")}`);
        check(!(side[0] !== "Staging invite links"), `the best match isn't first in the sidebar: ${side.join(" · ")}`);
        check(!(side.join("|") !== homeRows.join("|")), `sidebar and Home differ: ${side.join(" · ")} / ${homeRows.join(" · ")}`);
        check(!(await view.getByText(/^(NEEDS YOU|Needs you|WAITING|Waiting on others)$/).count()), "group headers drawn while filtering");
        await page.locator("input:focus").blur().catch(() => {});
      });
      await shoot(`sidebar-search-phone-${scheme}`, DESKTOP, scheme, async page => {
        const view = await pickView(page);
        await page.setViewportSize(PHONE);
        const back = page.getByRole("button", { name: /^(back|go back|open (menu|sidebar|navigation)|menu)$/i }).first();
        if (await back.count()) await back.click(); else await page.mouse.click(34, 36);
        await page.waitForTimeout(500);
        await page.mouse.click(34, 36);
        await view.getByPlaceholder(/^Filter/).fill(Q);
        await view.getByRole("button", { name: /^SSO login/ }).first().waitFor();
        log(`sidebar-search: phone sidebar draws ${(await orderIn(view)).join(" · ")}`);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        check(!(overflow > 0), `horizontal overflow ${overflow}px at phone width`);
      });
      // Enter in the filter opens the top match (its chat or its Follow-up view, per the Open workspace setting).
      if (scheme === "dark" && !argv.includes("--before")) await shoot("sidebar-search-enter-dark", DESKTOP, scheme, async page => {
        const view = await pickView(page);
        await view.getByPlaceholder("Filter workspaces").fill(Q);
        await view.getByRole("button", { name: /^SSO login/ }).first().waitFor();
        await page.keyboard.press("Enter");
        await page.getByText("APP-171 Team invite links", { exact: false }).first().waitFor({ timeout: 15000 });
        log("sidebar-search: Enter opened the top match");
      });
    }
    // The query about the Overseer (its row first, the first stop) and a query nothing matches, on the new code only.
    if (!argv.includes("--before")) {
      await shoot("sidebar-search-overseer-light", DESKTOP, "light", async page => {
        const view = await pickView(page);
        await view.getByPlaceholder("Filter workspaces").fill("overseer");
        await view.getByRole("button", { name: /^Assistant\./ }).first().waitFor({ timeout: 15000 });
        log(`sidebar-search: "overseer" draws ${(await view.getByRole("button", { name: /^(Assistant|Staging|Search|SSO)/ }).evaluateAll(els => els.map(e => (e.getAttribute("aria-label") ?? "").split(/[.,]/)[0]))).join(" · ")}`);
      });
      await shoot("sidebar-search-none-dark", DESKTOP, "dark", async page => {
        const view = await pickView(page);
        await page.setViewportSize(PHONE);
        const back = page.getByRole("button", { name: /^(back|go back|open (menu|sidebar|navigation)|menu)$/i }).first();
        if (await back.count()) await back.click(); else await page.mouse.click(34, 36);
        await page.waitForTimeout(500);
        await page.mouse.click(34, 36);
        await view.getByPlaceholder(/^Filter/).fill("qqzx");
        await view.getByText("No workspace, branch or PR matches.").first().waitFor({ timeout: 15000 });
      });
    }
    for (const r of renamed) await call("follow.rename-workspace", { workspaceId: r.id, undo: true }).catch(error => log(`undo after sidebar search review: ${error.message}`));
  }
  // The search key tries the sidebar filter first (--only sidebar-filter-key, Paseo 0.16+:
  // the-search-key-tries-the-sidebar-filter-first). Home with Follow-up's sidebar view: the filter's chip names the key
  // (idle); Ctrl+Shift+K puts the caret in the filter and the "again" line shows (a query typed); Ctrl+Shift+K again
  // lands in Home's search with that query. Light and dark at 1440; writes sidebar-filter-key.json.
  if (only.includes("sidebar-filter-key")) {
    const results = [];
    const check = (ok, message) => { results.push({ ok: !!ok, message }); if (!ok) throw new Error(message); };
    const Q = "billing";
    const pickView = async page => {
      await page.goto(`${ORIGIN}/settings/sidebar`);
      await page.getByText("Default view", { exact: true }).first().click();
      await page.getByText("Follow-up: Needs you", { exact: true }).last().click();
      await openHome(page);
      const view = page.getByTestId("plugin-sidebar-view");
      await view.getByPlaceholder("Filter workspaces").waitFor({ timeout: 60000 });
      await page.getByPlaceholder(/^Search/).first().waitFor({ timeout: 60000 });
      return view;
    };
    const focusedIs = (page, where) => page.evaluate(w => {
      const el = document.activeElement;
      const inView = !!el?.closest?.('[data-testid="plugin-sidebar-view"]');
      return el?.tagName === "INPUT" && (w === "filter" ? inView : !inView && /^Search/.test(el.getAttribute("placeholder") ?? ""));
    }, where);
    for (const scheme of ["light", "dark"]) {
      await shoot(`sidebar-filter-key-idle-${scheme}`, DESKTOP, scheme, async page => {
        const view = await pickView(page);
        await page.locator("input:focus").blur().catch(() => {});
        await page.mouse.click(900, 600);
        check(await view.getByText("Ctrl+Shift+K", { exact: true }).count() > 0, `${scheme}: the filter's chip names Ctrl+Shift+K`);
        check(!(await view.getByText(/⌘K|Ctrl\+K(?!\w)/).count()), `${scheme}: the filter never names Paseo's ⌘K`);
      });
      await shoot(`sidebar-filter-key-filter-${scheme}`, DESKTOP, scheme, async page => {
        const view = await pickView(page);
        await page.mouse.click(900, 600);
        await page.keyboard.press("Control+Shift+K");
        await page.waitForTimeout(300);
        check(await focusedIs(page, "filter"), `${scheme}: the first press lands in the sidebar filter`);
        await page.keyboard.type(Q);
        // The key is its own chip (Paseo 0.20: Paseo's badge), then the words, so the line is matched by its words.
        await view.getByText(/^(Ctrl\+Shift\+K )?again: search all of Home$/).first().waitFor({ timeout: 5000 });
        check(true, `${scheme}: the again line shows while the filter is focused`);
        page.keepFocus = true;
      });
      await shoot(`sidebar-filter-key-home-${scheme}`, DESKTOP, scheme, async page => {
        const view = await pickView(page);
        await page.mouse.click(900, 600);
        await page.keyboard.press("Control+Shift+K");
        await page.waitForTimeout(300);
        await page.keyboard.type(Q);
        await page.keyboard.press("Control+Shift+K");
        await page.waitForTimeout(800);
        check(await focusedIs(page, "home"), `${scheme}: the second press lands in Home's search`);
        const value = await page.getByPlaceholder(/^Search/).first().inputValue();
        check(value === Q, `${scheme}: Home's search carries "${Q}" (got "${value}")`);
        check(!(await view.getByText(/again: search all of Home/).count()), `${scheme}: the again line goes with the caret`);
        page.keepFocus = true;
      });
    }
    await fs.writeFile(join(out, "sidebar-filter-key.json"), JSON.stringify(results, null, 2));
  }
  // Review evidence for the sidebar view's row menu (Paseo 0.16+, HARNESS_PASEO=0.16): Follow-up's view picked in
  // Settings → Sidebar, then a row's menu from a right-click and from Shift+F10; dark and light. On a host without
  // sidebar views this fails at "Follow-up: Needs you" (the option doesn't exist).
  if (argv.includes("--sidebar-review")) {
    const sidebarRow = async page => {
      await page.goto(`${ORIGIN}/settings/sidebar`);
      await page.getByText("Default view", { exact: true }).first().click();
      await page.getByText("Follow-up: Needs you", { exact: true }).last().click();
      await openHome(page);
      const view = page.getByTestId("plugin-sidebar-view");
      const row = view.getByRole("button", { name: /^Billing retries/ }).first();
      await row.waitFor();
      return { view, row };
    };
    const menuOpen = page => page.getByRole("menu", { name: "Actions for Billing retries" }).getByRole("menuitem", { name: "Rename title with AI…" }).waitFor();
    // --rename-only also picks among these (sidebar-menu-click-dark, sidebar-menu-key-light, …).
    const pick = arg("--rename-only")?.split(",").map(x => x.trim());
    const pickShot = (name, ...rest) => !pick || pick.includes(name) ? shoot(name, ...rest) : undefined;
    for (const scheme of ["dark", "light"]) {
      await pickShot(`sidebar-menu-click-${scheme}`, DESKTOP, scheme, async page => {
        const { row } = await sidebarRow(page);
        await row.click({ button: "right", position: { x: 60, y: 12 } });
        await menuOpen(page);
        // Ask the Overseer needs Home's omnibox, so it isn't in this menu at all.
        if (await page.getByRole("menuitem", { name: /Ask the Assistant/ }).count()) throw new Error("Ask the Assistant shown in the sidebar view");
      });
      await pickShot(`sidebar-menu-key-${scheme}`, DESKTOP, scheme, async page => {
        const { row } = await sidebarRow(page);
        await row.focus();
        await page.keyboard.press("Shift+F10");
        await menuOpen(page);
      });
    }
  }
  // Each surface keeps its own sort (--only own-sort, Paseo 0.16+: HARNESS_PASEO=0.16): the sidebar view's Sort set to
  // Recent from its own Display menu while Home stays on Priority, one desktop frame with both, dark and light. Checks
  // both menus' labels, that Home's order didn't move, and that a reload keeps both (they are host settings).
  if (only.includes("own-sort")) {
    const label = async loc => (await loc.getByRole("button", { name: /^Display: / }).first().getAttribute("aria-label")) ?? "";
    let set = false;
    for (const scheme of ["dark", "light"]) await shoot(`own-sort-${scheme}`, DESKTOP, scheme, async page => {
      await page.goto(`${ORIGIN}/settings/sidebar`);
      await page.getByText("Default view", { exact: true }).first().click();
      await page.getByText("Follow-up: Needs you", { exact: true }).last().click();
      await openHome(page);
      const view = page.getByTestId("plugin-sidebar-view");
      await view.getByRole("button", { name: /^Billing retries/ }).first().waitFor({ timeout: 60000 });
      const homeOrder = async () => { for (const b of await page.getByRole("button", { name: /^Display: / }).all()) if (!await b.evaluate(e => !!e.closest('[data-testid="plugin-sidebar-view"]'))) return (await b.getAttribute("aria-label")) ?? ""; return ""; };
      if (!set) {
        const before = await homeOrder();
        await view.getByRole("button", { name: /^Display: / }).first().click();
        await page.getByRole("menuitem", { name: /^Sort/ }).first().click();
        await page.getByRole("menuitem", { name: /^Recent/ }).first().click();
        await page.keyboard.press("Escape").catch(() => {});
        await view.getByRole("button", { name: /^Display: .*sort Recent/ }).first().waitFor({ timeout: 15000 });
        if (await homeOrder() !== before) throw new Error(`Home's order moved with the sidebar's: ${before} -> ${await homeOrder()}`);
        set = true;
        await page.reload();
        await view.getByRole("button", { name: /^Display: .*sort Recent/ }).first().waitFor({ timeout: 60000 });
      }
      const side = await label(view), home = await homeOrder();
      log(`own-sort: sidebar "${side}", Home "${home}"`);
      if (!/sort Recent/.test(side) || !/sort Priority/.test(home)) throw new Error(`expected the sidebar on Recent and Home on Priority: "${side}" / "${home}"`);
    });
  }
  // Show on wide rows (--only show-wide, invariant 368): Display › Show › Branch and Project on, Grouping Status. Wide
  // Home at 1440 and 2560 and a phone, dark and light: every row with a project draws it under its first line. Fails
  // when no wide row draws its detail line.
  if (only.includes("show-wide")) {
    const caller = seeded.workspaces.find(w => w.key === "audit").agentId;
    await actPlanned(call, caller, "set_display", { values: { home_view: { grouping: "status", show: { branch: true, project: true, pr: true, labels: true, time: true } } } });
    for (const theme of ["dark", "light"]) for (const [device, viewport] of [["1440", DESKTOP], ["2560", { width: 2560, height: 1440 }], ["phone", PHONE]]) await shoot(`show-wide-${device}-${theme}`, viewport, theme, async page => {
      await openHome(page);
      await page.setViewportSize(viewport);
      await page.getByText("Needs you", { exact: true }).first().waitFor({ timeout: 60000 });
      await page.waitForTimeout(800);
      const lines = await page.getByTestId("follow-up-row-detail").count();
      log(`show-wide ${device}-${theme}: ${lines} detail lines`);
      if (!lines) throw new Error(`show-wide ${device}-${theme}: no row draws its detail line`);
    });
    await actPlanned(call, caller, "set_display", { values: { home_view: { show: { branch: false, project: false, pr: true, labels: true, time: true } } } });
  }
  // Important leads Needs you (--only important, invariant 319): Home's Needs you before and after the developer marks
  // its last row's workspace important from the row menu, desktop and 390x844, dark and light. Checks the marked row
  // moved up under any blocking asks, wears the star, and that a reload keeps it (the mark is the worker's).
  if (only.includes("important")) {
    // Home's Needs-you rows in order: each row's label, from the group's header to the next header.
    const needsRows = page => page.evaluate(() => {
      const heads = /^(Needs you|Updates|Sending|Working|Waiting|Waiting on others|Later|Older|Quiet|Pinned)(, \d+)?\. (Collapse|Expand)/;
      const out = []; let inNeeds = false;
      for (const el of document.querySelectorAll('[aria-label]')) {
        const label = el.getAttribute("aria-label") ?? "";
        if (heads.test(label) && !el.id) { inNeeds = label.startsWith("Needs you"); continue; }
        if (inNeeds && el.id?.startsWith("follow-up-row-")) out.push(label);
      }
      return out;
    });
    let target = null;
    const frame = (tag) => async (theme, [device, viewport]) => shoot(`important-${tag}-${device}-${theme}`, viewport, theme, async page => {
      await openHome(page);
      await page.setViewportSize(viewport);
      await page.getByText("Needs you", { exact: true }).first().waitFor({ timeout: 60000 });
      await page.waitForTimeout(800);
      const rows = await needsRows(page);
      log(`important ${tag} ${device}-${theme}: ${rows.map(r => r.split(". ")[0]).join(" | ")}`);
      if (tag === "after" && target && !rows.some(r => r.startsWith(target) && /\. Important\./.test(r))) throw new Error(`${target} isn't marked Important in Needs you: ${rows.join(" | ")}`);
      // A phone shows only the first rows: bring the moved row (or, before, the last Needs-you row) into the frame.
      const focus = target ?? rows.at(-1)?.split(" › ")[0].split(". ")[0];
      if (device === "phone" && focus) { await page.locator(`[id^="follow-up-row-"][aria-label^="${focus.replace(/"/g, '\\"')}"]`).first().scrollIntoViewIfNeeded(); await page.waitForTimeout(400); }
    });
    const shots = [["desktop", DESKTOP], ["phone", PHONE]];
    for (const theme of ["dark", "light"]) for (const d of shots) await frame("before")(theme, d);
    // Mark the last Needs-you row's workspace important, as the developer does: right-click, Mark important.
    await shoot("important-menu-desktop-dark", DESKTOP, "dark", async page => {
      await openHome(page);
      await page.getByText("Needs you", { exact: true }).first().waitFor({ timeout: 60000 });
      await page.waitForTimeout(800);
      const before = await needsRows(page);
      if (before.length < 3) throw new Error(`need at least 3 Needs-you rows to show a move, found ${before.length}`);
      target = before.at(-1).split(" › ")[0].split(". ")[0];
      await page.locator(`[id^="follow-up-row-"][aria-label^="${target.replace(/"/g, '\\"')}"]`).first().click({ button: "right", position: { x: 60, y: 12 } });
      await page.getByRole("menuitem", { name: "Mark important" }).first().waitFor({ timeout: 15000 });
    });
    await call("follow.control", { workspaceId: (await call("follow.list", {})).workspaces.find(w => w.title === target)?.id ?? fail(`no workspace titled ${target}`), important: true });
    for (const theme of ["dark", "light"]) for (const d of shots) await frame("after")(theme, d);
    const esc = target.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    // The sidebar view is Home's list (Paseo 0.16+, HARNESS_PASEO=0.16): its row wears the same star after the title.
    if (paseoAtLeast(paseoVersion, 0, 16)) for (const theme of ["dark", "light"]) await shoot(`important-sidebar-${theme}`, SIDEBAR, theme, async page => {
      await page.goto(`${ORIGIN}/settings/sidebar`);
      await page.getByText("Default view", { exact: true }).first().click();
      await page.getByText("Follow-up: Needs you", { exact: true }).last().click();
      await openHome(page);
      await page.setViewportSize(SIDEBAR);
      const row = page.getByTestId("plugin-sidebar-view").getByRole("button", { name: new RegExp(`^${esc}`) }).first();
      await row.waitFor({ timeout: 60000 });
      if (!await row.getByTestId("follow-up-important").count()) throw new Error(`the sidebar view's ${target} row has no star`);
      await page.waitForTimeout(600);
    });
    else log("important: the sidebar view needs Paseo 0.16+ (HARNESS_PASEO=0.16); its shots are skipped");
    // Catch up deals the marked workspace's card in Home's order; its meta line says Important.
    for (const [device, viewport, theme] of [["desktop", DESKTOP, "light"], ["phone", PHONE, "dark"]]) await shoot(`important-catch-up-${device}-${theme}`, viewport, theme, async page => {
      await openHome(page); if (device === "phone") await page.setViewportSize(PHONE);
      await openCatchUp(page);
      const card = page.locator("[data-catch-up-card]");
      // Catch up's own pattern (dictation): the title anywhere in a visible card, not an exact node.
      const shown = async () => {
        // The title is the card's header, above its body ([data-catch-up-card] holds the body only).
        const on = await page.getByRole("heading").filter({ hasText: target }).filter({ visible: true }).first().isVisible().catch(() => false);
        if (!on) log(`important catch-up: skipping ${JSON.stringify((await card.allInnerTexts().catch(() => [])).map(x => x.slice(0, 60)))}`);
        return on;
      };
      for (let i = 0; !(await shown()); i++) {
        if (i > 30) throw new Error(`important: no Catch up card for ${target}`);
        await page.getByRole("button", { name: /^Skip this (?!workspace)/ }).filter({ visible: true }).first().click();
        await page.waitForTimeout(250);
      }
      await page.getByTestId("follow-up-important").filter({ visible: true }).first().waitFor({ timeout: 10000 });
      await page.waitForTimeout(400);
    });
  }
  // The sidebar view's status badges (--only badges, Paseo 0.17+ for pins: HARNESS_PASEO=0.16 runs the ~/.local CLI):
  // the row under the filter bar, above Pinned, at Paseo's narrowest and widest sidebar (its resize handle dragged to
  // each end), light and dark, then with Working filtered. Two workspaces are pinned so Pinned sits under the row.
  // Each count is checked against the rows the filter lists. On a build without the badges (`--before`) only the
  // unfiltered shots are taken.
  if (only.includes("badges")) {
    const before = argv.includes("--before");
    let pinned = false;
    const badgesView = async (page, width) => {
      await page.goto(`${ORIGIN}/settings/sidebar`);
      await page.getByText("Default view", { exact: true }).first().click();
      await page.getByText("Follow-up: Needs you", { exact: true }).last().click();
      await openHome(page);
      await page.setViewportSize(SIDEBAR);
      const view = page.getByTestId("plugin-sidebar-view");
      await view.getByRole("button", { name: /^Billing retries/ }).first().waitFor({ timeout: 60000 });
      if (!pinned) {
        for (const title of ["Billing retries", "Webhook signing"]) {
          await view.getByRole("button", { name: new RegExp(`^${title}`) }).first().click({ button: "right", position: { x: 60, y: 12 } });
          await page.getByRole("menu", { name: `Actions for ${title}` }).getByRole("menuitem", { name: "Pin to top" }).click();
          await view.getByText("Pinned", { exact: true }).first().waitFor({ timeout: 30000 });
        }
        pinned = true;
      }
      if (!width) { await page.waitForTimeout(400); return view; }
      // Paseo's own resize handle, dragged past either end: it clamps to its min or max.
      const handle = page.getByTestId("left-sidebar-resize-handle").first();
      const h = await handle.boundingBox();
      if (!h) throw new Error("no sidebar resize handle");
      await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2);
      await page.mouse.down();
      await page.mouse.move(width === "narrow" ? 40 : 900, h.y + h.height / 2, { steps: 8 });
      await page.mouse.up();
      await page.waitForTimeout(400);
      const box = await view.boundingBox();
      log(`badges: sidebar ${width} is ${Math.round(box.width)} px`);
      return view;
    };
    const clipOf = async view => { const b = await view.boundingBox(); return { x: Math.max(0, b.x - 1), y: Math.max(0, b.y - 1), width: b.width + 24, height: Math.min(560, b.height) }; };
    const checkCounts = async (page, view) => {
      for (const badge of await view.getByTestId(/^follow-up-status-badge-/).all()) {
        // Quiet lists its rows under folded projects (each fold says its count); every other group draws its rows.
        if ((await badge.getAttribute("data-testid")) === "follow-up-status-badge-quiet") continue;
        const label = await badge.getAttribute("aria-label");
        const n = Number(/^(\d+)/.exec(label ?? "")?.[1]);
        await badge.click();
        await page.waitForTimeout(300);
        const rows = await view.locator('[id^="follow-up-row-"]').count();
        await badge.click();
        await page.waitForTimeout(200);
        log(`badges: ${label?.split(".")[0]} lists ${rows} rows`);
        if (rows !== n) throw new Error(`${label}: the list shows ${rows} rows`);
      }
    };
    // 2.6.0's notes image (`--shot '^notes-sidebar'`): the sidebar view at Paseo's default width, its status row, the
    // filter, Pinned and the top of Needs you; CHANGELOG.md pins it to a commit, never main.
    if (!before) await shoot("notes-sidebar", SIDEBAR, "dark", async page => {
      const view = await badgesView(page, null);
      await view.getByTestId("follow-up-status-badges").waitFor();
      // Pinning leaves the list scrolled to the pinned row: back to the top, so Pinned and the Overseer show.
      await view.evaluate(el => { for (const n of [el, ...el.querySelectorAll("*")]) if (n.scrollHeight > n.clientHeight + 1) n.scrollTop = 0; });
      await view.getByText("Pinned", { exact: true }).first().hover();
      await page.mouse.wheel(0, -4000); await page.waitForTimeout(400);
      if (!(await view.getByText("Pinned", { exact: true }).first().isVisible())) throw new Error("the Pinned header is off screen");
      const b = await view.boundingBox();
      // Down to the first Needs you row: a taller crop filled the whole first screen of What's new (the 2.6.0 critique).
      return { x: Math.max(0, b.x - 1), y: Math.max(0, b.y - 1), width: b.width + 2, height: Math.min(380, b.height) };
    }, { scale: 2 });
    for (const width of ["narrow", "wide"]) for (const scheme of ["dark", "light"]) {
      await shoot(`badges-${before ? "before" : "after"}-${width}-${scheme}`, SIDEBAR, scheme, async page => {
        const view = await badgesView(page, width);
        if (!before) {
          await view.getByTestId("follow-up-status-badges").waitFor();
          if (width === "narrow" && scheme === "dark") {
            await checkCounts(page, view);
            // The row is the at-a-glance count: it stays on screen while the list scrolls (it sits above the list, not in it).
            const bar = view.getByTestId("follow-up-status-badges");
            const y0 = (await bar.boundingBox()).y;
            await view.hover(); await page.mouse.wheel(0, 2000); await page.waitForTimeout(400);
            const y1 = (await bar.boundingBox())?.y;
            if (y1 !== y0 || !await bar.isVisible()) throw new Error(`the status row moved on scroll (${y0} -> ${y1})`);
            await page.mouse.wheel(0, -4000); await page.waitForTimeout(300);
          }
        }
        return clipOf(view);
      }, { scale: 2 });
      if (!before) await shoot(`badges-after-${width}-${scheme}-filtered`, SIDEBAR, scheme, async page => {
        const view = await badgesView(page, width);
        await view.getByTestId("follow-up-status-badge-running").click();
        await view.getByRole("button", { name: /Working\. Showing only these/ }).waitFor();
        return clipOf(view);
      }, { scale: 2 });
    }
  }
  // The sidebar view on a phone (--only phone-sidebar, Paseo 0.16+; 2.7.0 polish, the status badges one row): Follow-up as
  // Paseo's default sidebar view, the drawer opened on a 390x844 phone, light and dark; then the badges scrolled to their
  // end (dark), and the desktop sidebar beside Home to show it unchanged. Measures the bar's height, how far down the
  // first workspace row starts and how many rows the badges take; writes phone-sidebar-<before|after>.json. Run with
  // `--before` on a checkout of the old code (this script copied in) for the before frames.
  if (only.includes("phone-sidebar")) {
    const tag = argv.includes("--before") ? "before" : "after";
    const report = {};
    // capture opens every frame at desktop width; a phone frame sets Follow-up as the sidebar view there, then narrows.
    const drawer = async (page, vp) => {
      await page.goto(`${ORIGIN}/settings/sidebar`);
      await page.getByText("Default view", { exact: true }).first().click();
      await page.getByText("Follow-up: Needs you", { exact: true }).last().click();
      await openHome(page);
      await page.setViewportSize(vp);
      await page.waitForTimeout(400);
      if (vp.width < 768) {
        // Paseo's phone header: Home's leading button is Back, to Paseo's root, whose leading button (a menu glyph) opens
        // the sidebar drawer. Press the top-left button until the sidebar view shows.
        const view = page.getByTestId("plugin-sidebar-view").filter({ visible: true }).first();
        for (let i = 0; i < 3 && !await view.isVisible().catch(() => false); i++) {
          const lead = await page.evaluate(() => [...document.querySelectorAll('[role="button"], button')].map(b => ({ b, r: b.getBoundingClientRect() })).filter(({ r }) => r.width && r.top < 100 && r.left < 120)
            .map(({ b, r }) => ({ label: b.getAttribute("aria-label") || "?", x: r.left + r.width / 2, y: r.top + r.height / 2 }))[0] ?? null);
          log(`phone-sidebar: pressing ${JSON.stringify(lead)}`);
          if (!lead) break;
          await page.mouse.click(lead.x, lead.y);
          await page.waitForTimeout(1200);
        }
      }
      const view = page.getByTestId("plugin-sidebar-view").filter({ visible: true }).first();
      await view.getByTestId("follow-up-status-badges").waitFor({ timeout: 30000 });
      await view.locator('[id^="follow-up-row-"]').first().waitFor({ timeout: 60000 });
      await page.waitForTimeout(500);
      return view;
    };
    const measure = (view) => view.evaluate(el => {
      const top = el.getBoundingClientRect().top;
      const bar = el.querySelector('[data-testid="follow-up-status-badges"]');
      const field = el.querySelector("input");
      const badges = [...el.querySelectorAll('[data-testid^="follow-up-status-badge-"]')].filter(b => /^follow-up-status-badge-[a-z]+$/.test(b.dataset.testid));
      const rowsOf = new Set(badges.map(b => Math.round(b.getBoundingClientRect().top)));
      const first = [...el.querySelectorAll('[id^="follow-up-row-"], [role="button"]')].find(r => r.getBoundingClientRect().top > (bar?.getBoundingClientRect().bottom ?? 0) && !r.closest('[data-testid="follow-up-status-badges"]'));
      const vw = document.documentElement.clientWidth;
      return { badges: badges.map(b => b.getAttribute("aria-label")?.split(".")[0]), badgeRows: rowsOf.size,
        barTop: Math.round((bar?.getBoundingClientRect().top ?? 0) - top), barBottom: Math.round((bar?.getBoundingClientRect().bottom ?? 0) - top),
        fieldHeight: Math.round(field?.closest("div")?.parentElement?.getBoundingClientRect().height ?? 0),
        firstRowTop: Math.round((first?.getBoundingClientRect().top ?? 0) - top),
        badgeBoxes: badges.map(b => { const r = b.getBoundingClientRect(); return { h: Math.round(r.height), right: Math.round(r.right) }; }),
        fades: [...el.querySelectorAll('[data-testid^="follow-up-status-badges-fade-"]')].map(f => f.dataset.testid.replace("follow-up-status-badges-fade-", "")),
        overflowX: document.documentElement.scrollWidth > vw };
    });
    for (const scheme of ["light", "dark"]) {
      await shoot(`phone-sidebar-${tag}-${scheme}`, PHONE, scheme, async page => {
        const view = await drawer(page, PHONE);
        report[scheme] = await measure(view);
        log(`phone-sidebar ${tag} ${scheme}: ${JSON.stringify(report[scheme])}`);
      }, { scale: 2 });
    }
    if (tag === "after") {
      await shoot("phone-sidebar-after-end-dark", PHONE, "dark", async page => {
        const view = await drawer(page, PHONE);
        // Scroll the badges' row to its end, as a swipe would.
        await view.getByTestId("follow-up-status-badges").evaluate(bar => { for (const n of bar.querySelectorAll("*")) if (n.scrollWidth > n.clientWidth + 1) n.scrollLeft = n.scrollWidth; });
        await page.waitForTimeout(400);
        report.end = await measure(view);
        log(`phone-sidebar end: ${JSON.stringify(report.end)}`);
      }, { scale: 2 });
      for (const scheme of ["light", "dark"]) await shoot(`phone-sidebar-desktop-after-${scheme}`, SIDEBAR, scheme, async page => {
        const view = await drawer(page, SIDEBAR);
        report[`desktop-${scheme}`] = await measure(view);
        const b = await view.boundingBox();
        return { x: Math.max(0, b.x - 1), y: Math.max(0, b.y - 1), width: b.width + 24, height: Math.min(560, b.height) };
      }, { scale: 2 });
    }
    await fs.writeFile(join(out, `phone-sidebar-${tag}.json`), JSON.stringify(report, null, 2));
  }
  // The sidebar view's last row ends above Paseo's sidebar footer (--only sidebar-overlap, invariant 413
  // the-sidebar-list-ends-above-the-footer, Paseo 0.16+): Follow-up as the default sidebar view on a 390x844 phone (the
  // drawer) and in the 960 panel, light and dark. Each frame is opened, then the view is made 40 px high for a moment at
  // the window's full height (a frame under FRAME_MIN, as the phone app's drawer gives on its first layout) and
  // restored; the list is scrolled to its end. The last row's bottom must sit above whatever Paseo draws at the
  // sidebar's bottom (its footer, `sidebar-footer`, or 0.21's floating controls), and the list may not end past the
  // view. "Last row" is the list's last item (a row, a group header, the footer). `--before` names the shots for the old
  // code and records without failing. Writes sidebar-overlap-<tag>.json.
  if (only.includes("sidebar-overlap")) {
    const tag = argv.includes("--before") ? "before" : "after";
    const report = {};
    const open = async (page, vp) => {
      await page.goto(`${ORIGIN}/settings/sidebar`);
      await page.getByText("Default view", { exact: true }).first().click();
      await page.getByText("Follow-up: Needs you", { exact: true }).last().click();
      await openHome(page);
      await page.setViewportSize(vp);
      await page.waitForTimeout(400);
      const view = () => page.getByTestId("plugin-sidebar-view").filter({ visible: true }).first();
      if (vp.width < 768) for (let i = 0; i < 3 && !await view().isVisible().catch(() => false); i++) {
        const lead = await page.evaluate(() => [...document.querySelectorAll('[role="button"], button')].map(b => ({ r: b.getBoundingClientRect() })).filter(({ r }) => r.width && r.top < 100 && r.left < 120)
          .map(({ r }) => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 }))[0] ?? null);
        if (!lead) break;
        await page.mouse.click(lead.x, lead.y);
        await page.waitForTimeout(1200);
      }
      await view().locator('[id^="follow-up-row-"]').first().waitFor({ timeout: 60000 });
      // A transient short frame at the window's full height (the phone app's drawer on its first layout), then the real one.
      await view().evaluate(el => { el.dataset.was = el.getAttribute("style") ?? ""; el.style.flex = "0 0 40px"; el.style.height = "40px"; });
      await page.waitForTimeout(800);
      await view().evaluate(el => { el.setAttribute("style", el.dataset.was); delete el.dataset.was; });
      await page.waitForTimeout(1200);
      // Scroll every scroller in the view to its end, as swipes to the bottom would: again while the list grows under the
      // scroll (rows it draws as they come into view), until nothing moves.
      for (let i = 0; i < 6; i++) {
        const moved = await view().evaluate(el => { let m = false; for (const n of el.querySelectorAll("*")) if (n.scrollHeight > n.clientHeight + 1 && getComputedStyle(n).overflowY !== "visible" && n.scrollTop < n.scrollHeight - n.clientHeight - 1) { n.scrollTop = n.scrollHeight; m = true; } return m; });
        await page.waitForTimeout(600);
        if (!moved) break;
      }
      return view();
    };
    const measure = view => view.evaluate(el => {
      const vh = window.innerHeight;
      const box = el.getBoundingClientRect();
      // Paseo's bottom chrome: the footer (0.16-0.20) or the phone's floating controls' buttons (0.21+), whichever is on screen.
      const chrome = [...document.querySelectorAll('[data-testid="sidebar-footer"], [data-testid="sidebar-floating-controls"] [role="button"], [data-testid="sidebar-floating-controls"] button')]
        .map(n => n.getBoundingClientRect()).filter(r => r.width > 0 && r.height > 0 && r.top < vh && r.left < box.right && r.right > box.left);
      const chromeTop = chrome.length ? Math.round(Math.min(...chrome.map(r => r.top))) : null;
      const rows = [...el.querySelectorAll('[id^="follow-up-row-"]')].map(r => r.getBoundingClientRect()).filter(r => r.height > 0);
      // The list's last item (a row, a group header, the footer line): the end of its scroll content, less the room it keeps.
      const scroller = [...el.querySelectorAll('[data-testid="follow-up-frame-list"] *')].filter(n => n.scrollHeight > n.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(n).overflowY)).sort((a, b) => b.clientHeight - a.clientHeight)[0];
      const content = scroller?.firstElementChild;
      const lastRowBottom = content ? Math.round(content.getBoundingClientRect().bottom - parseFloat(getComputedStyle(content).paddingBottom || "0"))
        : rows.length ? Math.round(Math.max(...rows.map(r => r.bottom))) : null;
      const list = el.querySelector('[data-testid="follow-up-frame-list"]')?.getBoundingClientRect();
      const frame = el.querySelector('[data-testid="follow-up-frame"]')?.getBoundingClientRect();
      return { window: vh, viewBottom: Math.round(box.bottom), frameBottom: frame ? Math.round(frame.bottom) : null, listBottom: list ? Math.round(list.bottom) : null,
        lastRowBottom, chromeTop, rows: rows.length, scrolls: !!scroller, overflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth };
    });
    const violations = m => [
      m.chromeTop != null && m.lastRowBottom != null && m.lastRowBottom > m.chromeTop + 1 ? `last row ends at ${m.lastRowBottom}, under Paseo's footer at ${m.chromeTop}` : null,
      m.listBottom != null && m.frameBottom != null && m.listBottom > m.frameBottom + 1 ? `the list ends at ${m.listBottom}, past its frame's ${m.frameBottom}` : null,
      m.overflowX ? "horizontal overflow" : null,
    ].filter(Boolean);
    for (const [surface, vp] of [["phone", PHONE], ["panel", SIDEBAR]]) for (const scheme of ["light", "dark"]) {
      const name = `sidebar-overlap-${tag}-${surface}-${scheme}`;
      await shoot(name, vp, scheme, async page => {
        const view = await open(page, vp);
        const m = await measure(view);
        report[`${surface}-${scheme}`] = { ...m, violations: violations(m) };
        log(`${name}: ${JSON.stringify(report[`${surface}-${scheme}`])}`);
        if (surface === "panel") { const b = await view.boundingBox(); return { x: 0, y: 0, width: Math.min(vp.width, b.x + b.width + 24), height: vp.height }; }
      }, { scale: 2 });
    }
    await fs.writeFile(join(out, `sidebar-overlap-${tag}.json`), JSON.stringify(report, null, 2));
    const bad = Object.entries(report).filter(([, r]) => r.violations.length);
    if (tag === "after" && bad.length) { failures.push("sidebar-overlap"); console.error(`[shots] sidebar-overlap: ${bad.map(([k, r]) => `${k}: ${r.violations.join("; ")}`).join(" | ")}`); }
  }
  // Spinners turn in step (--only spinner-phase, invariant 207 spinners-turn-in-step, Paseo 0.17+ for the status
  // badges: HARNESS_PASEO=0.16 runs the ~/.local CLI). Home at 1440 with the sidebar view beside it: Home's Working rows
  // mount first; about half a turn later the sidebar's Working rows are filtered away and back, so they mount later, as
  // a row that turns Working later does. Every Follow-up spinner on the page (the sidebar view's and Home's rows) must
  // then show the same angle (within 4°), and a spinner's centre must hold still at two points of its turn (no wobble,
  // 0.5 px). Then Home on a 390×844 phone. Light and dark. Each shot also saves two live frames 250 ms apart
  // (`spinner-phase-<tag>-<surface>-<scheme>-t0/t1.png`, animations running) of the sidebar's Working rows, or the
  // phone's list. `--before` records without failing. Writes spinner-phase-<before|after>.json.
  if (only.includes("spinner-phase")) {
    const before = argv.includes("--before");
    const tag = before ? "before" : "after";
    const report = {};
    const SPINNERS = '[data-testid="plugin-sidebar-view"] [role="progressbar"], [id^="follow-up-row-"] [role="progressbar"]';
    const angles = page => page.evaluate(sel => [...new Set(document.querySelectorAll(sel))].filter(p => p.getClientRects().length).map(p => {
      let spin = null;
      for (const el of [p, ...p.querySelectorAll("*")]) if (el.getAnimations?.().length) { spin = el; break; }
      if (!spin) return null;
      // The angle from the animation's own clock (its time into the turn), read in one frame for every spinner.
      const a = spin.getAnimations()[0];
      const period = Number(a.effect?.getTiming?.().duration) || 750;
      const r = spin.getBoundingClientRect();
      return { where: p.closest('[data-testid="plugin-sidebar-view"]') ? "sidebar" : "home", angle: ((Number(a.currentTime) % period) + period) % period / period * 360, x: r.left + r.width / 2, y: r.top + r.height / 2 };
    }).filter(Boolean), SPINNERS);
    // The smallest arc holding every angle (angles wrap at 360).
    const spread = list => { const v = list.map(s => s.angle).sort((x, y) => x - y); if (v.length < 2) return 0; let gap = 360 - v[v.length - 1] + v[0]; for (let i = 1; i < v.length; i++) gap = Math.max(gap, v[i] - v[i - 1]); return 360 - gap; };
    const judge = async (name, page, minimum) => {
      const a = await angles(page);
      await page.waitForTimeout(250);
      const b = await angles(page);
      const wobble = Math.max(0, ...a.map((s, i) => b[i] ? Math.hypot(s.x - b[i].x, s.y - b[i].y) : 0));
      const r = { spinners: a.length, where: a.map(s => s.where), spreadDeg: +spread(a).toFixed(1), spreadLaterDeg: +spread(b).toFixed(1), wobblePx: +wobble.toFixed(2), angles: a.map(s => +s.angle.toFixed(1)) };
      report[name] = r;
      log(`spinner-phase ${name}: ${r.spinners} spinners (${[...new Set(r.where)].join("+")}), spread ${r.spreadDeg}° then ${r.spreadLaterDeg}°, wobble ${r.wobblePx} px`);
      const problems = [];
      if (a.length < minimum) problems.push(`only ${a.length} spinner(s) on the page`);
      if (Math.max(r.spreadDeg, r.spreadLaterDeg) > 4) problems.push(`spinners are ${Math.max(r.spreadDeg, r.spreadLaterDeg)}° apart`);
      if (wobble > 0.5) problems.push(`a spinner's centre moves ${r.wobblePx} px as it turns`);
      r.problems = problems;
      if (problems.length && !before) throw new Error(problems.join("; "));
    };
    const frames = async (page, name, clip) => {
      for (const t of ["t0", "t1"]) {
        if (t === "t1") await page.waitForTimeout(250);
        await fs.writeFile(join(out, `spinner-phase-${tag}-${name}-${t}.png`), await page.screenshot({ ...(clip ? { clip } : {}), caret: "hide" }));
      }
    };
    for (const scheme of ["dark", "light"]) {
      await shoot(`spinner-phase-${tag}-desktop-${scheme}`, DESKTOP, scheme, async page => {
        await page.goto(`${ORIGIN}/settings/sidebar`);
        await page.getByText("Default view", { exact: true }).first().click();
        await page.getByText("Follow-up: Needs you", { exact: true }).last().click();
        await openHome(page);
        const view = page.getByTestId("plugin-sidebar-view");
        await page.locator('[id^="follow-up-row-"] [role="progressbar"]').first().waitFor({ timeout: 60000 });
        // The sidebar view lists Needs you first and draws its rows in a windowed list, so its Working rows sit below
        // the fold and aren't mounted. Its Working badge mounts them, about half a turn (RNW's spin is 750 ms) into
        // Home's spinners' turn, so on a build where each spin starts at its mount they are far apart.
        const into = (await angles(page)).find(s => s.where === "home")?.angle ?? 0;
        await page.waitForTimeout(Math.round(((180 - into + 360) % 360) / 360 * 750));
        const working = view.getByTestId("follow-up-status-badge-running");
        await working.click();
        await view.locator('[role="progressbar"]').first().waitFor();
        await page.waitForTimeout(300);
        await judge(`desktop-${scheme}`, page, 6);
        // The frames: the sidebar's Working rows.
        const first = view.locator('[role="progressbar"]').first();
        await first.scrollIntoViewIfNeeded();
        const b = await view.boundingBox(), r = await first.boundingBox();
        await frames(page, `sidebar-${scheme}`, { x: b.x, y: Math.max(0, r.y - 40), width: Math.min(300, b.width), height: 240 });
        await working.click(); // the filter is a saved view choice: off again for the shots after this one
      }, { motion: "no-preference" });
      await shoot(`spinner-phase-${tag}-phone-${scheme}`, PHONE, scheme, async page => {
        await openHome(page);
        await page.setViewportSize(PHONE);
        // Home lists Needs you first in a windowed list: on a phone its Working rows are below the fold and not mounted.
        // Home's status strip (StatusStrip: "Working, 6. Show only these"), not the sidebar view's badge ("6 Working").
        const working = page.getByRole("button", { name: /^Working, \d+\./ }).filter({ visible: true }).first();
        await working.click();
        await page.locator('[id^="follow-up-row-"] [role="progressbar"]').first().waitFor({ timeout: 60000 });
        await page.locator('[id^="follow-up-row-"] [role="progressbar"]').first().scrollIntoViewIfNeeded();
        await page.waitForTimeout(300);
        await judge(`phone-${scheme}`, page, 3);
        await frames(page, `phone-${scheme}`, null);
        await working.click();
      }, { motion: "no-preference" });
    }
    await fs.writeFile(join(out, `spinner-phase-${tag}.json`), JSON.stringify(report, null, 2) + "\n");
  }
  // Review evidence for the Overseer row in the sidebar view (Paseo 0.16+, HARNESS_PASEO=0.16): real states, set up
  // the way a developer gets them. Start is the fixture's own (on, never started); asks is the started Overseer asking a
  // decision (its fixture script calls needs_you); error is a restart that failed (overseer.json's error, as
  // server/overseer.ts saves it). Dense desktop, touch, and a filter that keeps the row and marks its match.
  // The keyboard walk (--keys-review, Paseo 0.16): real key presses. Home's selection follows ↑/↓ with the focus ring on
  // it; in the sidebar view the ring moves alone and Enter opens the chat, which then wears the selected row.
  if (argv.includes("--keys-review")) {
    const keysView = async page => {
      await page.goto(`${ORIGIN}/settings/sidebar`);
      await page.getByText("Default view", { exact: true }).first().click();
      await page.getByText("Follow-up: Needs you", { exact: true }).last().click();
      await openHome(page);
      const view = page.getByTestId("plugin-sidebar-view");
      await view.getByRole("button", { name: /^Contact import/ }).first().waitFor({ timeout: 60000 });
      page.keepFocus = true;
      return view;
    };
    // The focused row, by name and surface (Home and the sidebar view draw the same rows side by side).
    const ringOn = async (page, name, where) => page.waitForFunction(([n, w]) => { const a = document.activeElement; return !!a && a.matches(":focus-visible") && (a.getAttribute("aria-label") ?? "").startsWith(n)
      && !!a.closest('[data-testid="plugin-sidebar-view"]') === (w === "sidebar"); }, [name, where], { timeout: 15000 });
    for (const scheme of ["light", "dark"]) {
      // Home, nothing focused: ↓ three times walks brief → Overseer → Search filters → Contact import; its detail follows.
      await shoot(`keys-home-${scheme}`, SIDEBAR, scheme, async page => {
        await keysView(page);
        await page.evaluate(() => (document.activeElement)?.blur?.());
        for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowDown");
        await ringOn(page, "Contact import", "home");
      });
      // The sidebar view: ↓ from the filter enters the list, Enter opens Contact import's chat, then j moves the ring on.
      await shoot(`keys-sidebar-${scheme}`, SIDEBAR, scheme, async page => {
        const view = await keysView(page);
        await view.getByPlaceholder("Filter workspaces").click();
        for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowDown");
        await ringOn(page, "Contact import", "sidebar");
        await page.keyboard.press("Enter");
        await page.getByText("WEB-38: import contacts", { exact: false }).first().waitFor();
        await page.waitForTimeout(2500);
        // Where Paseo leaves focus after opening a chat from a plugin sidebar row (the PR text reports this line).
        const after = await page.evaluate(() => { const a = document.activeElement; return !a || a === document.body ? "body" : `${a.tagName.toLowerCase()} ${a.getAttribute("aria-label") ?? a.getAttribute("placeholder") ?? ""}${a.closest('[data-testid="plugin-sidebar-view"]') ? " (sidebar view)" : ""}`; });
        log(`keys: focus after Enter opened the chat: ${after}`);
        // On the row: j walks on. Elsewhere (the composer keeps it): ↓ from the filter re-enters the list at its top.
        if (after.endsWith("(sidebar view)")) await page.keyboard.press("j");
        else { await view.getByPlaceholder("Filter workspaces").click(); for (const key of ["ArrowDown", "j", "j", "j"]) await page.keyboard.press(key); }
        await ringOn(page, "Billing retries", "sidebar");
      });
    }
    // With the filter on, the list is Home's search results: Enter in the field opens the top match.
    await shoot("keys-sidebar-filter-dark", SIDEBAR, "dark", async page => {
      const view = await keysView(page);
      await view.getByPlaceholder("Filter workspaces").fill("retries");
      await view.getByRole("button", { name: /^Billing retries/ }).first().waitFor();
      await page.keyboard.press("Enter");
      await page.getByText("APP-142 Retry failed charges", { exact: false }).first().waitFor({ timeout: 15000 });
    });
  }
  if (argv.includes("--overseer-review")) {
    const sidebarView = async (page, line, touch) => {
      await page.goto(`${ORIGIN}/settings/sidebar`);
      await page.getByText("Default view", { exact: true }).first().click();
      await page.getByText("Follow-up: Needs you", { exact: true }).last().click();
      await openHome(page);
      if (touch) {
        await page.setViewportSize(PHONE);
        // Paseo's phone layout: back to its start screen, whose menu button (same corner) opens the sidebar drawer.
        const back = page.getByRole("button", { name: /^(back|go back|open (menu|sidebar|navigation)|menu)$/i }).first();
        if (await back.count()) await back.click(); else await page.mouse.click(34, 36);
        await page.waitForTimeout(500);
        await page.mouse.click(34, 36);
      }
      const view = page.getByTestId("plugin-sidebar-view");
      await view.getByRole("button", { name: new RegExp(`^Assistant\\. ${line}`) }).first().waitFor({ timeout: 60000 });
      return view;
    };
    await shoot("sidebar-overseer-start-light", SIDEBAR, "light", async page => { await sidebarView(page, "Ask about any workspace or agent", false); });
    const started = await call("follow.overseer-start", {});
    const scripts = JSON.parse(await fs.readFile(join(home, "fixture-scripts.json"), "utf8"));
    const ask = "Ship the billing retries before the invoice PDFs?";
    scripts[`agent:${started.agentId}`] = [{ rpc: "follow.needs-you", input: { kind: "decision", ask,
      decisions: [{ question: ask, options: [{ label: "Billing retries first" }, { label: "Invoice PDFs first" }], recommend: 0 }] } }];
    await fs.writeFile(join(home, "fixture-scripts.json"), JSON.stringify(scripts));
    await call("follow.overseer-ask", { text: "Which ships first, billing retries or the invoice PDFs?" });
    // The ask lands in the Overseer's inbox entry when its turn ends. Then step the crawling clock past the inbox list's
    // freshness window (LIST_FRESH_MS, 3 s), so the list re-reads Paseo's agents and carries the new Overseer agent.
    const inboxFile = join(home, "plugin-data", "follow-up", "inbox.json");
    for (let i = 0; !(await fs.readFile(inboxFile, "utf8").catch(() => "")).includes(ask); i++) { if (i > 120) throw new Error("the Assistant's ask never reached the inbox"); await new Promise(r => setTimeout(r, 250)); }
    await setDaemonClock(BASE + VIEW + 10_000);
    for (const scheme of ["light", "dark"]) await shoot(`sidebar-overseer-asks-${scheme}`, SIDEBAR, scheme, async page => { await sidebarView(page, "Asks you", false); });
    await shoot("sidebar-overseer-asks-touch-light", DESKTOP, "light", async page => { await sidebarView(page, "Asks you", true); });
    // "billing" is in the Overseer's ask: the row stays, its match marked like Billing retries' title.
    await shoot("sidebar-overseer-filter-kept-dark", SIDEBAR, "dark", async page => {
      const view = await sidebarView(page, "Asks you", false);
      await view.getByPlaceholder("Filter workspaces").fill("billing");
      await view.getByRole("button", { name: /^Billing retries/ }).first().waitFor();
      await view.getByRole("button", { name: /^Assistant\. / }).first().waitFor();
    });
    const file = join(home, "plugin-data", "follow-up", "overseer.json");
    await fs.writeFile(file, JSON.stringify({ ...JSON.parse(await fs.readFile(file, "utf8")), error: "the agent was archived" }));
    await shoot("sidebar-overseer-error-dark", SIDEBAR, "dark", async page => { await sidebarView(page, "Couldn't bring it back", false); });
  }
  // The scenes in scripts/shots/, one file each, by file name (loadScenes).
  for (const scene of SCENES) if (scene.names.some(n => only.includes(n))) await scene.run({ shoot, seeded, plugin, home, cli, call, billing, out });
  for (const name of [...SHOTS, "local-titles"]) {
    if (!only.includes(name) || name === "setup") continue;
    if (name === "home") await shoot("home", DESKTOP, "dark", async page => {
      await openHome(page);
      await openHomeRow(page, "Billing retries");
      await page.getByText("Only network failures").first().waitFor();
    });
    // Paseo 0.16's sidebar with Follow-up in it (each workspace's status and subline, the Needs-you badge), cropped
    // to the sidebar plus the edge of Home. 0.15 has no workspace rows to decorate; Follow-up feature-detects 0.16.
    if (name === "sidebar") await shoot("sidebar", SIDEBAR, "dark", async page => {
      await openHome(page);
      await homeRow(page, "Billing retries");
      // Settings → Sidebar → View → Follow-up's, as a developer picks it.
      await page.getByRole("button", { name: /^Settings$/i }).last().click();
      await page.getByText("Sidebar", { exact: true }).first().click();
      await page.getByText("Default view", { exact: true }).first().click();
      await page.getByText("Follow-up: Needs you", { exact: true }).last().click();
      // Escape closes the picker and then Settings; Back is there only if Settings is still open.
      await page.keyboard.press("Escape").catch(() => {});
      const back = page.getByText("Back", { exact: true }).first();
      if (await back.isVisible().catch(() => false)) await back.click();
      const view = page.getByTestId("plugin-sidebar-view");
      await view.getByText("Billing retries").first().waitFor();
      // Tall enough for every group down to Quiet, so nothing reads as cut off. A row opens its workspace's chat beside
      // it: the context, and a near-square frame that still reads when a chat app scales it down.
      await page.setViewportSize(SIDEBAR);
      await view.getByText("Billing retries").first().click();
      await page.getByText("Only network failures").first().waitFor();
      return null;
    }, { scale: 2 });
    if (name === "panel") await shoot("panel", DESKTOP, "dark", async page => {
      await openChat(page, "Billing retries", billing.prompt);
      await page.getByRole("button", { name: "Follow-up", exact: true }).last().click();
      await page.getByRole("button", { name: /^Pull request 142: / }).first().waitFor();
      await checkNeedDot(page);
    });
    // Repairs (Q49, Q141): Onboarding email's PR #160 has a conflict and review threads. With Auto on, the strip
    // says who gets the next message, when and why; the crawling clock keeps it inside the settle, so nothing sends.
    if (name === "tasks" || name === "tasks-sheet" || name === "tasks-phone") {
      const email = seeded.workspaces.find(w => w.key === "email");
      await call("follow.control", { workspaceId: email.workspaceId, enable_auto_sends: true });
      const spec = WORKSPACES.find(w => w.key === "email");
      const open = async page => {
        await openChat(page, spec.title, spec.prompt);
        await page.getByRole("button", { name: "Follow-up", exact: true }).last().click();
        const strip = page.getByText(/^Next message to /).first();
        await strip.waitFor({ timeout: 60000 });
        await strip.scrollIntoViewIfNeeded();
      };
      if (name === "tasks") await shoot("tasks", DESKTOP, "dark", open);
      if (name === "tasks-sheet") await shoot("tasks-sheet", DESKTOP, "dark", async page => {
        await open(page);
        await page.getByRole("button", { name: /^Repair: Resolve merge conflicts/ }).first().click();
        await page.getByText("Next message", { exact: true }).last().waitFor();
      });
      // Phones see a workspace's Tasks in the larger view (a Paseo screen; Home's phone focus view has no Tasks):
      // open it from the panel at desktop size, then narrow to the phone.
      if (name === "tasks-phone") await shoot("tasks-phone", PHONE, "light", async page => {
        await open(page);
        await page.getByText(/^Next message to /).last().waitFor({ timeout: 60000 });
        await page.setViewportSize(PHONE);
        const strip = page.getByText(/^Next message to /).last();
        await strip.waitFor({ timeout: 60000 });
        await strip.evaluate(el => el.scrollIntoView({ block: "center" }));
        if (await page.evaluate(() => document.documentElement.scrollWidth) > PHONE.width) throw new Error("tasks-phone scrolls sideways");
      });
    }
    if (name === "questions") await shoot("questions", DESKTOP, "dark", async page => {
      await openChat(page, "Billing retries", billing.prompt);
      await page.getByRole("button", { name: "Follow-up", exact: true }).last().click();
      await openQuestion(page, "Q1", page.getByText("Retry card_declined once after 24 hours"));
      // A pick opens its note field at once (one question block, invariant 206): no "Add a note" step.
      await page.getByText("Retry card_declined once after 24 hours").last().click();
      await cardNote(page).fill("Only for soft declines. Hard declines still go straight to dunning.");
      await page.getByText("Should charges that fail with card_declined retry").last().waitFor();
    });
    if (name === "pill") await shoot("pill", DESKTOP, "dark", async page => {
      await openChat(page, "Billing retries", billing.prompt);
      await page.getByRole("button", { name: /^Follow-up · / }).last().click();
      await page.getByText("fail with card_declined retry").last().waitFor();
    });
    if (name === "pr-sheet") await shoot("pr-sheet", DESKTOP, "dark", async page => {
      await openChat(page, "Billing retries", billing.prompt);
      await page.getByRole("button", { name: "Follow-up", exact: true }).last().click();
      await page.getByRole("button", { name: /^Pull request #?142: / }).first().click();
      await page.getByText("Pull request #142").first().waitFor();
      await page.getByText(/check.*failed.*test/i).first().waitFor();
    });
    if (name === "phone") await shoot.side("phone", "light", [
      { viewport: PHONE, drive: async page => { await openHome(page); await page.setViewportSize(PHONE); await homeRow(page, "Billing retries"); } },
      // 2.7.0 lists Q1 as a compact row on a phone; its title opens it with every option. The dock's button is
      // whichever of Sign off / Send to agent shows (clearDock scrolls the card clear of it).
      { viewport: PHONE, drive: async page => {
        await openHome(page); await page.setViewportSize(PHONE); await openHomeRow(page, "Billing retries");
        // The compact row's chip carries option A's label too, so only the question's own text says the card is open.
        const question = page.getByText(/^Should charges that fail with card_declined retry, or only network failures\?$/).filter({ visible: true });
        if (!(await question.count())) await page.getByText(/^Fail with card_declined retry/).filter({ visible: true }).last().click();
        await question.first().waitFor();
        for (const dock of [MOVES.signOff, "Send to agent"]) if (await page.getByRole("button", { name: dock }).filter({ visible: true }).count()) { await clearDock(page, "Only network failures", dock); break; }
      } },
    ]);
    if (name === "linked-items") await shoot("linked-items", DESKTOP, "dark", async page => {
      await openHome(page);
      await openHomeRow(page, "Billing retries");
      await page.getByRole("button", { name: /^Linked: / }).first().click();
      const sheet = page.getByRole("dialog").last();
      await sheet.getByText("Retry failed charges with exponential backoff").first().waitFor();
      await sheet.getByText("#billing: which declines are soft?").first().waitFor();
      await sheet.getByText("Added by you").first().waitFor();
      // Desktop focuses the filter field once the sheet opens; wait for it, so capture's blur clears the focus ring.
      await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Filter, or paste a link or key");
    });
    if (name === "local-titles") {
      await shoot("local-titles-spec", DESKTOP, "dark", async page => {
        await openHome(page);
        await openHomeRow(page, "Billing retries");
        await page.getByRole("link", { name: "Open the spec: Charge retry spec" }).first().waitFor();
      });
      await shoot("local-titles-linked", DESKTOP, "dark", async page => {
        await openHome(page);
        await openHomeRow(page, "Billing retries");
        await page.getByRole("button", { name: /^Linked: / }).first().click();
        const sheet = page.getByRole("dialog").last();
        await sheet.getByText("Retry rollout checklist", { exact: true }).waitFor();
        await sheet.getByText("Claude artifact", { exact: true }).waitFor();
        await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Filter, or paste a link or key");
      });
    }
    // The 2.0.0 notes' two images (What's new and the GitHub page): the same scenes as home and panel, cropped to what
    // a ~500px sheet can show legibly. Home without Paseo's own sidebar; the panel at its real width (320), its head (tab,
    // status line, stack bar, Auto-send) and the question card under it. Shoot notes-panel with --scale 3: the sheet and
    // the GitHub page draw it at most 320 wide (#WxH), so it stays sharp and never larger than the UI.
    // The rectangles are CSS pixels of the 1440x900 DESKTOP viewport. CHANGELOG.md pins them to a commit, never main.
    if (name === "notes-home") await shoot("notes-home", DESKTOP, "dark", async page => {
      await openHome(page);
      await openHomeRow(page, "Billing retries");
      await page.getByText("Only network failures").first().waitFor();
      return { x: 320, y: 0, width: 1120, height: 680 };
    }, { scale: 2 });
    if (name === "notes-panel") await shoot("notes-panel", DESKTOP, "dark", async page => {
      await openChat(page, "Billing retries", billing.prompt);
      await page.getByRole("button", { name: "Follow-up", exact: true }).last().click();
      await page.getByRole("button", { name: /^Pull request 142: / }).first().waitFor();
      // A taller window shows more of the panel; it stays 320 CSS px wide (its real width at 1440), shot at 3x.
      await page.setViewportSize({ width: DESKTOP.width, height: 1400 });
      await page.getByRole("button", { name: /^Pull request 142: / }).first().waitFor();
      return { x: 1120, y: 0, width: 320, height: Number(process.env.NOTES_PANEL_HEIGHT ?? 910) };
    }, { scale: 3 });
    if (name === "whats-new") {
      // The packed copy Paseo runs: the path its plugin list reports (the unpacked folder for a directory install).
      const installed = (await cli("plugin", "ls")).find(row => row.id === "follow-up")?.path ?? plugin;
      const pkgPath = join(installed, "package.json");
      const pkg = JSON.parse(await fs.readFile(pkgPath, "utf8"));
      const changelog = await whatsNewChangelog();
      const stables = whatsNewStables(changelog);
      // The update case: the newest stable over the one before it. The sheet lists every stable, so OLDER is a version
      // a scroll down (the scrolled shots) and PENDING a made-up next minor the updater offers (the Installed pill
      // sits under it). Synthetic: the notes say nothing about any real release.
      [WHATS_NEW_TO, WHATS_NEW_FROM] = stables;
      const older = stables[Math.min(3, stables.length - 1)];
      await fs.writeFile(pkgPath, JSON.stringify({ ...pkg, version: WHATS_NEW_TO }, null, 2));
      await fs.writeFile(join(installed, "CHANGELOG.md"), changelog);
      await fs.writeFile(join(home, "plugin-data/follow-up/versions.json"), JSON.stringify({ running: WHATS_NEW_FROM, previous: null, startedAt: null, hostSeen: WHATS_NEW_FROM }));
      await cli("plugin", "reload", "follow-up");
      let seenVersion = null;
      await until(() => `the ${WHATS_NEW_TO} worker (it reports ${seenVersion})`, async () => (seenVersion = (await call("follow.release-notes", {}).catch(e => ({ version: `error: ${e.message.split("\n")[0]}` }))).version) === WHATS_NEW_TO, { tries: 120, every: 500 });
      const header = version => page => page.getByRole("heading", { name: new RegExp(`^${version.replace(/\./g, "\\.")}(,|$)`) }).last();
      const sheet = phone => async page => {
        await openHome(page, { keepDialogs: true });
        if (phone) await page.setViewportSize(PHONE);
        await page.getByText("What's new in Follow-up", { exact: true }).last().waitFor();
        await header(WHATS_NEW_TO)(page).waitFor();
        // It opens at the newest version, with the Installed pill on it.
        if (!/, installed,/.test(await header(WHATS_NEW_TO)(page).getAttribute("aria-label") ?? "")) throw new Error(`${WHATS_NEW_TO} is not marked installed`);
        // The notes' screenshots load by URL: wait until each has loaded or failed (a failed one is left out).
        await page.waitForFunction(() => [...document.images].every(i => i.complete), null, { timeout: 30000 });
      };
      /** The same sheet scrolled so `version`'s header row is at the top: an older version, a scroll away. */
      const sheetAt = (phone, version) => async page => {
        await sheet(phone)(page);
        // Scroll only the notes' own body (scrollIntoView would move the phone's sheet too), leaving a little air above.
        await header(version)(page).evaluate(el => {
          const scroller = el.closest("[data-follow-up-notes-scroll]");
          if (!scroller) throw new Error("the version header is outside the notes' scroll body");
          scroller.scrollTop += el.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 16;
        });
        await page.waitForFunction(() => [...document.images].every(i => i.complete), null, { timeout: 30000 });
      };
      /**
       * Settings → General's Release notes with an update out: the updater's pending notes (a demo override, read when
       * Settings loads the updates view) sit above the installed version, which keeps the Installed pill.
       */
      const PENDING = (() => { const [major, minor] = WHATS_NEW_TO.split(".").map(Number); return `${major}.${minor + 1}.0`; })();
      const pendingAt = phone => async page => {
        // Settings → Plugins → Follow-up → General → Release notes, See all (as --notes-review's releaseNotesAt).
        if (phone) await page.setViewportSize(PHONE);
        await page.goto(`${ORIGIN}/settings/hosts/${SERVER_ID}/plugins/follow-up/projects`);
        // The phone lists Follow-up's settings tabs first: open General, whose card holds Release notes.
        const seeAll = page.getByRole("button", { name: "See all" }).filter({ visible: true }).first();
        const general = page.getByText("General", { exact: true }).filter({ visible: true }).last();
        await seeAll.or(general).first().waitFor({ state: "visible" });
        if (phone && !(await seeAll.isVisible())) await general.click();
        await seeAll.click();
        await header(PENDING)(page).waitFor();
        if (/installed/.test(await header(PENDING)(page).getAttribute("aria-label") ?? "")) throw new Error(`${PENDING} is pending, not installed`);
        if (!/, installed,/.test(await header(WHATS_NEW_TO)(page).getAttribute("aria-label") ?? "")) throw new Error(`${WHATS_NEW_TO} lost its Installed pill`);
        await page.waitForFunction(() => [...document.images].every(i => i.complete), null, { timeout: 30000 });
      };
      /** The same sheet scrolled to its end: the last section and the credits. */
      const sheetEnd = phone => async page => {
        await sheet(phone)(page);
        // The phone's bottom sheet has no dialog role: wheel over the middle of the screen, where the sheet's body is.
        const box = await page.getByRole("dialog").last().boundingBox({ timeout: 3000 }).catch(() => null);
        const vp = page.viewportSize();
        await page.mouse.move(box ? box.x + box.width / 2 : vp.width / 2, box ? box.y + box.height / 2 : vp.height * 0.6);
        for (let i = 0; i < 8; i++) await page.mouse.wheel(0, 1200);
        await page.waitForFunction(() => [...document.images].every(i => i.complete), null, { timeout: 30000 });
      };
      await shoot("whats-new", DESKTOP, "dark", sheet(false), { seen: WHATS_NEW_FROM });
      // Review evidence for "See all N changes" (rc.5): the newest version's curated notes end in the button (folded),
      // and a press opens the full list in place, by area, one page at a time (opened). Panel width (860), phone, 1440.
      if (argv.includes("--whats-new-full")) {
        const seeAll = page => page.getByRole("button", { name: /^See all \d+ changes?$/ }).filter({ visible: true }).first();
        const toEl = async (locator, offset) => locator.evaluate((el, off) => {
          const scroller = el.closest("[data-follow-up-notes-scroll]");
          if (!scroller) { el.scrollIntoView({ block: "center" }); return; }
          scroller.scrollTop += el.getBoundingClientRect().top - scroller.getBoundingClientRect().top - off;
        }, offset);
        /** The phone's way in: Settings → General → Release notes, See all (as pendingAt, with no update out). */
        const phoneNotes = async page => {
          await page.setViewportSize(PHONE);
          await page.goto(`${ORIGIN}/settings/hosts/${SERVER_ID}/plugins/follow-up/projects`);
          const more = page.getByRole("button", { name: "See all" }).filter({ visible: true }).first();
          const general = page.getByText("General", { exact: true }).filter({ visible: true }).last();
          await more.or(general).first().waitFor({ state: "visible" });
          if (!(await more.isVisible())) await general.click();
          await more.click();
          await header(WHATS_NEW_TO)(page).waitFor();
          await page.waitForFunction(() => [...document.images].every(i => i.complete), null, { timeout: 30000 });
        };
        const full = (phone, open, size) => async page => {
          await (phone ? phoneNotes(page) : sheet(false)(page));
          // openHome lays Home out at the desktop size and What's new opens there; the panel's width and the phone's are set after
          // (at 390 wide on Paseo 0.21 the sheet no longer opens by itself, as --whats-new-all's whats-new-phone shows).
          if (size) { await page.setViewportSize(size); await page.waitForTimeout(500); }
          const button = seeAll(page);
          await button.waitFor({ state: "attached", timeout: 15000 });
          // Folded: the button with the curated notes above it. Opened: the same spot, now the list's first rows.
          await toEl(button, open ? 140 : 260);
          if (open) {
            await button.click();
            await page.getByText(/^1–\d+ of \d+$/).first().waitFor({ state: "attached", timeout: 15000 });
          }
          await page.waitForTimeout(300);
        };
        const PANEL_W = { width: 860, height: 900 };
        for (const [scheme, sfx] of [["dark", ""], ["light", "-light"]]) {
          for (const [open, st] of [[false, "folded"], [true, "open"]]) {
            await shoot(`whats-new-full-${st}-1440${sfx}`, DESKTOP, scheme, full(false, open), { seen: WHATS_NEW_FROM });
            await shoot(`whats-new-full-${st}-panel${sfx}`, PANEL_W, scheme, full(false, open, PANEL_W), { seen: WHATS_NEW_FROM });
            await shoot(`whats-new-full-${st}-phone${sfx}`, DESKTOP, scheme, full(true, open), { seen: WHATS_NEW_FROM });
          }
        }
      }
      // Review evidence for the sheet itself (not README images): light and dark, desktop and the phone's bottom sheet;
      // the update case, an older version a scroll down, the end, and the Installed pill under an update that's out.
      if (argv.includes("--whats-new-all")) {
        await shoot("whats-new-light", DESKTOP, "light", sheet(false), { seen: WHATS_NEW_FROM });
        await shoot("whats-new-phone", PHONE, "light", sheet(true), { seen: WHATS_NEW_FROM });
        await shoot("whats-new-phone-dark", PHONE, "dark", sheet(true), { seen: WHATS_NEW_FROM });
        for (const [scheme, sfx] of [["dark", ""], ["light", "-light"]]) {
          await shoot(`whats-new-older${sfx}`, DESKTOP, scheme, sheetAt(false, older), { seen: WHATS_NEW_FROM });
          await shoot(`whats-new-phone-older${sfx}`, PHONE, scheme, sheetAt(true, older), { seen: WHATS_NEW_FROM });
        }
        await shoot("whats-new-end", DESKTOP, "dark", sheetEnd(false), { seen: WHATS_NEW_FROM });
        await shoot("whats-new-phone-end", PHONE, "light", sheetEnd(true), { seen: WHATS_NEW_FROM });
        await fs.writeFile(join(home, "plugin-data/follow-up/updates-demo.json"), JSON.stringify({ pendingNotes: [{ version: PENDING, date: "2026-11-30", items: [
          "**A made-up next release:** stands in for an update that is out but not installed.",
          "**The Installed pill stays on yours:** the versions above it are what the update brings.",
        ] }] }));
        for (const [scheme, sfx] of [["dark", ""], ["light", "-light"]]) {
          await shoot(`whats-new-pending${sfx}`, DESKTOP, scheme, pendingAt(false), { seen: WHATS_NEW_TO });
          await shoot(`whats-new-phone-pending${sfx}`, PHONE, scheme, pendingAt(true), { seen: WHATS_NEW_TO });
        }
        await fs.rm(join(home, "plugin-data/follow-up/updates-demo.json"), { force: true });
      }
      // Review evidence for the wider dialog (2026-11-30, "widen the release notes popup a bit"): What's new with the
      // newest notes at 1440x900, 1280x800, 1000x800 and the phone, light and dark; the dialog never past the window.
      if (argv.includes("--popup-review")) {
        for (const vp of [DESKTOP, { width: 1280, height: 800 }, { width: 1000, height: 800 }, PHONE]) for (const scheme of ["light", "dark"]) {
          await shoot(`popup-${vp.width}x${vp.height}-${scheme}`, vp, scheme, async page => {
            await sheet(vp.width < 768)(page);
            if (vp.width >= 768) {
              await page.setViewportSize(vp);
              const box = await page.getByRole("dialog").last().boundingBox();
              if (!box || box.x < 0 || box.x + box.width > vp.width || box.width > 768 + 1) throw new Error(`the notes dialog is ${JSON.stringify(box)} in ${vp.width}x${vp.height}`);
              log(`popup ${vp.width}x${vp.height}: dialog ${Math.round(box.width)} px wide`);
            }
            const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
            if (over > 0) throw new Error(`the page scrolls sideways by ${over}px`);
            await page.waitForFunction(() => [...document.images].every(i => i.complete), null, { timeout: 30000 });
          }, { seen: WHATS_NEW_FROM });
        }
      }
      // Review evidence for the notes dialog (one reading column at every window size) and the image viewer, both entry points.
      if (argv.includes("--notes-review")) {
        const BIG = { width: 2560, height: 1440 }; const NARROW = { width: 1180, height: 800 };
        // The screenshots in the newest stable's section (the notes on top), by their alt text: the first is opened on
        // desktop, the second (or the first again) on the phone. Fixed alts broke once 2.0.0's images were no longer
        // on top (2.6.0's notes carry their own), so they're read from the changelog the shots run on.
        const section = changelog.slice(changelog.search(new RegExp(`^## ${WHATS_NEW_TO.replace(/\./g, "\\.")}\\b`, "m")));
        const next = section.slice(3).search(/^## /m);
        const alts = [...(next < 0 ? section : section.slice(0, next + 3)).matchAll(/^!\[([^\]]+)\]\(/gm)].map(m => m[1]);
        if (!alts.length) throw new Error(`--notes-review needs a screenshot in ${WHATS_NEW_TO}'s section`);
        const altRe = alt => new RegExp(`^${alt.slice(0, 40).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`);
        const HOME_ALT = altRe(alts[0]); const PANEL_ALT = altRe(alts[1] ?? alts[0]);
        const images = page => page.waitForFunction(() => [...document.images].every(i => i.complete), null, { timeout: 30000 });
        const whatsNewAt = vp => async page => {
          await openHome(page, { keepDialogs: true });
          await page.setViewportSize(vp);
          await page.getByText("What's new in Follow-up", { exact: true }).last().waitFor();
          await images(page);
        };
        /** Settings → Plugins → Follow-up → General → Release notes, See all. */
        const releaseNotesAt = vp => async page => {
          await page.setViewportSize(vp);
          await page.goto(`${ORIGIN}/settings/hosts/${SERVER_ID}/plugins/follow-up/projects`);
          await page.getByRole("button", { name: "See all" }).first().click();
          await page.getByText("What's new in Follow-up", { exact: true }).last().waitFor();
          await images(page);
        };
        const viewer = (base, alt) => async page => {
          await base(page);
          await page.getByRole("button", { name: alt }).first().click();
          await page.getByRole("button", { name: "Close image" }).waitFor();
          await images(page);
          // The viewer covers the window, not the dialog: its X sits in the window's top-right corner.
          const x = await page.getByRole("button", { name: "Close image" }).boundingBox(); const vp = page.viewportSize();
          if (!x || x.x + x.width < vp.width - 24 || x.y > 24) throw new Error(`the viewer is boxed in: its X is at ${JSON.stringify(x)} in ${vp.width}x${vp.height}`);
        };
        /** The notes' scroll container carries the scoped scrollbar style and shows a bar at rest (it takes width). */
        const scrollbar = async page => {
          const r = await page.evaluate(() => { const el = document.querySelector("[data-follow-up-notes-scroll]"); if (!el) return null; const s = getComputedStyle(el); return { gutter: el.offsetWidth - el.clientWidth, overflows: el.scrollHeight > el.clientHeight, styled: !!document.getElementById("follow-up-notes-scrollbar")?.textContent?.includes("::-webkit-scrollbar"), overflowY: s.overflowY }; });
          if (!r || !r.styled || !r.overflows || r.gutter < 8) throw new Error(`the notes' scrollbar is not showing at rest: ${JSON.stringify(r)}`);
        };
        /** Esc closes the viewer, then the notes; a click on the viewer closes it. Throws (a failed shot) if not. */
        const escOrder = base => async page => {
          await viewer(base, HOME_ALT)(page);
          await page.keyboard.press("Escape");
          await page.getByRole("button", { name: "Close image" }).waitFor({ state: "detached", timeout: 3000 });
          if (!(await page.getByRole("button", { name: HOME_ALT }).first().isVisible())) throw new Error("Esc closed the notes along with the viewer");
          const focused = await page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? "");
          if (!HOME_ALT.test(focused)) throw new Error(`focus did not return to the screenshot (it is on "${focused}")`);
          await page.getByRole("button", { name: HOME_ALT }).first().click();
          await page.getByRole("button", { name: "Close image" }).waitFor();
          await page.mouse.click(20, 20);
          await page.getByRole("button", { name: "Close image" }).waitFor({ state: "detached", timeout: 3000 });
          await page.keyboard.press("Escape");
          await page.getByRole("button", { name: HOME_ALT }).first().waitFor({ state: "detached", timeout: 3000 });
        };
        const viewerOnly = argv.includes("--viewer-only");
        if (argv.includes("--scrollbar-only")) {
          for (const scheme of ["dark", "light"]) {
            const sfx = scheme === "light" ? "-light" : "";
            await shoot(`notes-1440${sfx}`, DESKTOP, scheme, async page => { await whatsNewAt(DESKTOP)(page); await scrollbar(page); }, { seen: WHATS_NEW_FROM });
            await shoot(`release-notes-1440${sfx}`, DESKTOP, scheme, async page => { await releaseNotesAt(DESKTOP)(page); await scrollbar(page); }, { seen: WHATS_NEW_TO });
          }
          await shoot("notes-1180", NARROW, "dark", async page => { await whatsNewAt(NARROW)(page); await scrollbar(page); }, { seen: WHATS_NEW_FROM });
          return;
        }
        for (const scheme of viewerOnly ? [] : ["dark", "light"]) {
          const sfx = scheme === "light" ? "-light" : "";
          await shoot(`notes-2560${sfx}`, BIG, scheme, whatsNewAt(BIG), { seen: WHATS_NEW_FROM });
          await shoot(`notes-1440${sfx}`, DESKTOP, scheme, async page => { await whatsNewAt(DESKTOP)(page); await scrollbar(page); }, { seen: WHATS_NEW_FROM });
          await shoot(`release-notes-2560${sfx}`, BIG, scheme, releaseNotesAt(BIG), { seen: WHATS_NEW_TO });
          await shoot(`release-notes-1440${sfx}`, DESKTOP, scheme, async page => { await releaseNotesAt(DESKTOP)(page); await scrollbar(page); }, { seen: WHATS_NEW_TO });
          await shoot(`notes-phone${sfx}`, PHONE, scheme, sheet(true), { seen: WHATS_NEW_FROM });
          await shoot(`viewer-2560${sfx}`, BIG, scheme, viewer(whatsNewAt(BIG), HOME_ALT), { seen: WHATS_NEW_FROM });
          await shoot(`viewer-phone${sfx}`, PHONE, scheme, viewer(sheet(true), PANEL_ALT), { seen: WHATS_NEW_FROM });
        }
        if (viewerOnly) for (const scheme of ["dark", "light"]) {
          const sfx = scheme === "light" ? "-light" : "";
          await shoot(`viewer-2560${sfx}`, BIG, scheme, viewer(whatsNewAt(BIG), HOME_ALT), { seen: WHATS_NEW_FROM });
          await shoot(`viewer-phone${sfx}`, PHONE, scheme, viewer(sheet(true), PANEL_ALT), { seen: WHATS_NEW_FROM });
        }
        await shoot("viewer-1440-panel", DESKTOP, "dark", viewer(whatsNewAt(DESKTOP), PANEL_ALT), { seen: WHATS_NEW_FROM });
        await shoot("viewer-release-notes-1440", DESKTOP, "dark", viewer(releaseNotesAt(DESKTOP), HOME_ALT), { seen: WHATS_NEW_TO });
        // A narrower window: the same dialog, with the viewer inside its focus scope.
        if (!viewerOnly) await shoot("notes-1180", NARROW, "dark", whatsNewAt(NARROW), { seen: WHATS_NEW_FROM });
        await shoot("viewer-1180", NARROW, "dark", viewer(whatsNewAt(NARROW), HOME_ALT), { seen: WHATS_NEW_FROM });
        await shoot("esc-order-1440", DESKTOP, "dark", escOrder(whatsNewAt(DESKTOP)), { seen: WHATS_NEW_FROM });
        await shoot("esc-order-1180", NARROW, "dark", escOrder(whatsNewAt(NARROW)), { seen: WHATS_NEW_FROM });
      }
    }
  }
  if (only.includes("sidebar-rows") || only.includes("sidebar-rows-empty")) await sidebarRowsShots({ shoot, call, seeded, empty: only.includes("sidebar-rows-empty") });
  if (only.includes("search-focus")) await searchFocusChecks({ shoot, seeded, call, out, billing });
  if (only.includes("task-ask")) await taskAskShots({ shoot, seeded, call, home, whileDown: async edit => {
    // A daemon restart closes every agent (Paseo reads them unloaded), so a workspace past its active window rests.
    daemon.kill("SIGTERM");
    for (let i = 0; i < 100 && daemon.exitCode === null; i++) await new Promise(r => setTimeout(r, 100));
    if (daemon.exitCode === null) daemon.kill("SIGKILL");
    await edit();
    await respawnDaemon();
  } });
  if (only.includes("needs-you-states")) {
    // One Needs you block per surface: each state on the panel (desktop) and Home's detail pane (desktop and phone),
    // light and dark. Tall panel frames so the block, Tasks and their neighbours all fit.
    const states = [
      { state: "brief-same-q", title: "Billing retries", prompt: billing.prompt, wait: "fail with card_declined retry" },
      { state: "brief-other-q", ...pick("ny-other"), wait: "Approve the staging export bucket" },
      { state: "two-qs", ...pick("ny-two"), wait: "Limit scope" },
      { state: "q-no-brief", ...pick("ny-lone"), wait: "Missing keys" },
      { state: "just-answered", ...pick("ny-answered"), wait: null },
      { state: "tasks", ...pick("ny-tasks"), wait: "Agent's tasks", homeToo: false },
      { state: "person", ...pick("ny-person"), wait: "#262 waits on its reviewer" },
      { state: "task-action", ...pick("ny-action"), wait: "A task waits on this. The agent works on the rest" },
    ];
    const stepClock = async ms => { const c = JSON.parse(await fs.readFile(clockFile, "utf8")); await setDaemonClock(Math.round(c.fake + (Date.now() - c.real) * c.rate) + ms); };
  const runningNotFinished = async label => {
    await stepClock(5_000);
    let row = null;
    await until(`${label}: Webhook signatures working, not finished`, async () => {
      row = (await call("follow.inbox-list", {})).rows.find(r => r.agentId === w.agentId);
      return row?.status === "running" && !row.needs?.reasons.some(r => r.reason === "finished");
    }, { tries: 120, every: 500 }).catch(error => { throw new Error(`${error.message}: ${JSON.stringify({ status: row?.status, turnStartedAt: row?.turnStartedAt, needs: row?.needs, brief: row?.brief && { kind: row.brief.kind, source: row.brief.source, state: row.brief.state } })}`); });
  };

  const TALL = { width: DESKTOP.width, height: 1300 };
    for (const s of states) for (const theme of ["light", "dark"]) {
      const settleOn = async page => { if (s.wait) await page.getByText(s.wait).filter({ visible: true }).first().waitFor(); else await page.waitForTimeout(1500); };
      await shoot(`ny-${s.state}-panel-${theme}`, TALL, theme, async page => {
        await page.setViewportSize(TALL);
        await openChat(page, s.title, s.prompt);
        await page.getByRole("button", { name: "Follow-up", exact: true }).last().click();
        await settleOn(page);
      });
      // due-by-fact: phones read a workspace's Tasks in the larger view (as tasks-phone): what moves each task.
      if (s.state === "tasks") await shoot(`ny-tasks-phone-${theme}`, PHONE, theme, async page => {
        await openChat(page, s.title, s.prompt);
        await page.getByRole("button", { name: "Follow-up", exact: true }).last().click();
        { const f = page.getByRole("button", { name: /^Agent's tasks, / }).last(); await f.waitFor({ timeout: 60000 }); if (await f.getAttribute("aria-expanded") !== "true") await f.click(); }
        const due = page.getByText(/^Due since /).last();
        await due.waitFor({ timeout: 60000 });
        await page.setViewportSize(PHONE);
        await due.evaluate(el => el.scrollIntoView({ block: "center" }));
        if (await page.evaluate(() => document.documentElement.scrollWidth) > PHONE.width) throw new Error("ny-tasks-phone scrolls sideways");
      });
      if (s.homeToo === false) continue;
      await shoot(`ny-${s.state}-home-${theme}`, DESKTOP, theme, async page => { await openHome(page); await openHomeRow(page, s.title); await settleOn(page); });
      await shoot(`ny-${s.state}-home-phone-${theme}`, PHONE, theme, async page => { await openHome(page); await page.setViewportSize(PHONE); await openHomeRow(page, s.title); await settleOn(page); });
    }
  }
  if (only.includes("older-briefs")) {
    // briefs-from-closed-agents: four days on, after a daemon restart closed every agent (Paseo reads unloaded agents as
    // closed). A closed agent's flag that asks nothing leaves Needs you; its real ask folds into Older, out of the
    // count; one whose workspace still has a live item (an open question) stays. Home desktop and phone, light and
    // dark, Older folded and opened.
    daemon.kill("SIGTERM");
    for (let i = 0; i < 100 && daemon.exitCode === null; i++) await new Promise(r => setTimeout(r, 100));
    if (daemon.exitCode === null) daemon.kill("SIGKILL");
    await respawnDaemon();
    for (let i = 0; ; i++) { try { await call("follow.inbox-list", {}); break; } catch { if (i > 240) throw new Error("the worker did not come back"); await new Promise(r => setTimeout(r, 250)); } }
    const LATER = BASE + VIEW + 4 * 24 * 3600_000;
    await setDaemonClock(LATER);
    // Home's model runs in the page, on the page's clock: four days on there too.
    const home = async page => { await page.clock.setFixedTime(LATER); await openHome(page); };
    const older = page => page.getByRole("button", { name: /^Older, \d+\. (Expand|Collapse)$/ }).first();
    for (const theme of ["light", "dark"]) {
      await shoot(`older-briefs-home-${theme}`, DESKTOP, theme, async page => { await home(page); await older(page).waitFor({ timeout: 60_000 }); });
      await shoot(`older-briefs-home-open-${theme}`, DESKTOP, theme, async page => { await home(page); await older(page).click(); await page.getByRole("button", { name: /^Older, \d+\. Collapse$/ }).first().waitFor(); });
      await shoot(`older-briefs-home-phone-${theme}`, PHONE, theme, async page => { await home(page); await page.setViewportSize(PHONE); await older(page).waitFor(); await page.waitForTimeout(500); await older(page).click(); await page.getByText("Closed agents with nothing new").first().scrollIntoViewIfNeeded(); });
    }
  }
  if (only.includes("tasks-view")) {
    // tasks-are-the-agent-s: Agent's tasks folded to one line ("6 open · 2 due · 1 stale", stale alone amber), then
    // open (stale and due first, each with the agent's note; a row says what moves it), a row opened in place, the
    // phone's larger view, and the action card (ask first; Tasks says "In Needs you", Activity "Action · …").
    // Stale needs two nudges the agent didn't answer: the hook's receipt says so, and the worker reads it at start.
    const usage = seeded.workspaces.find(w => w.key === "ny-tasks");
    const { workspace } = await call("follow.get", { workspaceId: usage.workspaceId });
    const billing = workspace.obligations.find(o => o.title === "Confirm the usage export with billing");
    const nudged = { key: `recheck:${billing.recheckAt}`, revision: billing.revision, count: 2, at: new Date(BASE).toISOString() };
    await fs.mkdir(join(home, "plugin-data", "follow-up", "hook-state"), { recursive: true });
    await fs.writeFile(join(home, "plugin-data", "follow-up", "hook-state", `task-nudges-${usage.workspaceId}.json`), JSON.stringify({ [billing.id]: nudged }));
    daemon.kill("SIGTERM");
    for (let i = 0; i < 100 && daemon.exitCode === null; i++) await new Promise(r => setTimeout(r, 100));
    if (daemon.exitCode === null) daemon.kill("SIGKILL");
    await respawnDaemon();
    for (let i = 0; ; i++) { try { await call("follow.inbox-list", {}); break; } catch { if (i > 240) throw new Error("the worker did not come back"); await new Promise(r => setTimeout(r, 250)); } }
    for (let i = 0; ; i++) {
      const read = await call("follow.get", { workspaceId: usage.workspaceId }).catch(() => null);
      if (read?.workspace?.obligations.find(o => o.id === billing.id)?.nudged?.count === 2) break;
      if (i > 240) throw new Error("the worker didn't read the nudge receipt"); await new Promise(r => setTimeout(r, 250));
    }
    const spec = NEEDS_YOU_STATES.find(w => w.key === "ny-tasks");
    const action = NEEDS_YOU_STATES.find(w => w.key === "ny-action");
    const stepClock = async ms => { const c = JSON.parse(await fs.readFile(clockFile, "utf8")); await setDaemonClock(Math.round(c.fake + (Date.now() - c.real) * c.rate) + ms); };
  const runningNotFinished = async label => {
    await stepClock(5_000);
    let row = null;
    await until(`${label}: Webhook signatures working, not finished`, async () => {
      row = (await call("follow.inbox-list", {})).rows.find(r => r.agentId === w.agentId);
      return row?.status === "running" && !row.needs?.reasons.some(r => r.reason === "finished");
    }, { tries: 120, every: 500 }).catch(error => { throw new Error(`${error.message}: ${JSON.stringify({ status: row?.status, turnStartedAt: row?.turnStartedAt, needs: row?.needs, brief: row?.brief && { kind: row.brief.kind, source: row.brief.source, state: row.brief.state } })}`); });
  };

  const TALL = { width: DESKTOP.width, height: 1300 };
    const fold = page => page.getByRole("button", { name: /^Agent's tasks, / }).filter({ visible: true }).last();
    const panel = async page => {
      await page.setViewportSize(TALL);
      await openChat(page, spec.title, spec.prompt);
      await page.getByRole("button", { name: "Follow-up", exact: true }).last().click();
      await fold(page).waitFor({ timeout: 60_000 });
    };
    // Each shot sets the fold it shows instead of toggling it, so no shot depends on the one before (folded is the default).
    const setFold = async (page, open) => { const f = fold(page); if ((await f.getAttribute("aria-expanded")) !== String(open)) await f.click(); await page.waitForFunction(([want]) => [...document.querySelectorAll('[aria-expanded]')].some(el => /^Agent's tasks, /.test(el.getAttribute("aria-label") ?? "") && el.getAttribute("aria-expanded") === want), [String(open)]); };
    const expand = async page => { await setFold(page, true); await page.getByText(/^Stale/).filter({ visible: true }).first().waitFor({ timeout: 30_000 }); };
    for (const theme of ["light", "dark"]) {
      await shoot(`tv-panel-${theme}`, TALL, theme, async page => { await panel(page); await setFold(page, false); });
      await shoot(`tv-panel-open-${theme}`, TALL, theme, async page => { await panel(page); await expand(page); });
      await shoot(`tv-row-open-${theme}`, TALL, theme, async page => {
        await panel(page); await expand(page);
        await page.getByRole("button", { name: /^Task: Backfill alert history/ }).first().click();
        await page.getByText("Send on a schedule…").filter({ visible: true }).first().waitFor();
      });
      await shoot(`tv-phone-${theme}`, PHONE, theme, async page => {
        await openChat(page, spec.title, spec.prompt);
        await page.getByRole("button", { name: "Follow-up", exact: true }).last().click();
        await fold(page).waitFor({ timeout: 60_000 });
        await page.setViewportSize(PHONE);
        await setFold(page, true);
        const stale = page.getByText(/^Stale/).filter({ visible: true }).last();
        await stale.waitFor({ timeout: 30_000 });
        await fold(page).evaluate(el => el.scrollIntoView({ block: "start" }));
        if (await page.evaluate(() => document.documentElement.scrollWidth) > PHONE.width) throw new Error("tv-phone scrolls sideways");
      });
      await shoot(`tv-action-panel-${theme}`, TALL, theme, async page => {
        await page.setViewportSize(TALL);
        await openChat(page, action.title, action.prompt);
        await page.getByRole("button", { name: "Follow-up", exact: true }).last().click();
        await page.getByText("A task waits on this. The agent works on the rest").filter({ visible: true }).first().waitFor({ timeout: 60_000 });
        // Folded, as the developer first sees it: "1 open · in Needs you" (the row is the Needs you card above).
        await setFold(page, false);
        await page.getByText("1 open · in Needs you").filter({ visible: true }).first().waitFor();
      });
    }
  }
  if (only.includes("not-needed")) {
    // a-developer-can-retire-one-task (#633): a task row's Not needed… (beside Send on a schedule…), its sheet with a
    // reason, then Activity's "Not needed · <task>" with the reason, the other tasks still open. Light and dark, desktop
    // and phone.
    const usage = seeded.workspaces.find(w => w.key === "ny-tasks");
    const spec = NEEDS_YOU_STATES.find(w => w.key === "ny-tasks");
    const TALL = { width: DESKTOP.width, height: 1300 };
    const TASK = "Watch the next nightly usage roll-up";
    const REASON = "The roll-up job moved to the reporting service.";
    const fold = page => page.getByRole("button", { name: /^Agent's tasks, / }).filter({ visible: true }).last();
    const panel = async (page, size = TALL) => {
      await page.setViewportSize(TALL);
      await openChat(page, spec.title, spec.prompt);
      await page.getByRole("button", { name: "Follow-up", exact: true }).last().click();
      await fold(page).waitFor({ timeout: 60_000 });
      if (size !== TALL) await page.setViewportSize(size);
      const f = fold(page); if ((await f.getAttribute("aria-expanded")) !== "true") await f.click();
    };
    const openRow = async page => {
      const row = page.getByRole("button", { name: new RegExp(`^Task: ${TASK}`) }).filter({ visible: true }).first();
      await row.waitFor({ timeout: 30_000 }); await row.click();
      const link = page.getByText("Not needed…").filter({ visible: true }).first();
      await link.waitFor(); await link.scrollIntoViewIfNeeded();
      return link;
    };
    const sheet = async page => {
      await (await openRow(page)).click();
      const field = page.getByLabel(`Why ${TASK} isn't needed`).filter({ visible: true }).last();
      await field.waitFor(); await field.fill(REASON);
    };
    for (const theme of ["light", "dark"]) {
      await shoot(`not-needed-row-${theme}`, TALL, theme, async page => { await panel(page); await openRow(page); });
      await shoot(`not-needed-sheet-${theme}`, TALL, theme, async page => { await panel(page); await sheet(page); });
      await shoot(`not-needed-sheet-phone-${theme}`, PHONE, theme, async page => {
        await panel(page, PHONE); await sheet(page);
        if (await page.evaluate(() => document.documentElement.scrollWidth) > PHONE.width) throw new Error("not-needed sheet scrolls sideways");
      });
    }
    // #649 review: a task that waits in Needs you (its row opens the card) keeps Not needed under the row.
    const ASKED = "Pick who gets usage alerts";
    const needsLink = async page => {
      const link = page.getByRole("button", { name: `Mark ${ASKED} not needed` }).filter({ visible: true }).first();
      await link.waitFor({ timeout: 30_000 }); await link.scrollIntoViewIfNeeded();
    };
    for (const theme of ["light", "dark"]) {
      await shoot(`not-needed-needs-row-${theme}`, TALL, theme, async page => { await panel(page); await needsLink(page); });
      await shoot(`not-needed-needs-row-phone-${theme}`, PHONE, theme, async page => {
        await panel(page, PHONE); await needsLink(page);
        if (await page.evaluate(() => document.documentElement.scrollWidth) > PHONE.width) throw new Error("not-needed needs row scrolls sideways");
      });
    }
    // And in the new view (beta): an open task's reader has the same Not needed, opening the same sheet.
    await actPlanned(call, usage.agentId, "set_display", { values: { enable_workspace_view_beta: true } });
    const reader = async (page, size) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await openChat(page, spec.title, spec.prompt);
      await page.getByRole("button", { name: "Follow-up", exact: true }).last().click();
      if (size) {
        // A phone draws tiles, not the index: open at desktop width, narrow, then Tasks, then the task.
        await page.locator('[data-testid="follow-up-index"]').filter({ visible: true }).first().waitFor({ timeout: 60_000 });
        await page.setViewportSize(size);
        await page.getByRole("button", { name: /^Tasks/ }).filter({ visible: true }).first().click({ timeout: 60_000 });
        await page.getByRole("button", { name: new RegExp(TASK) }).filter({ visible: true }).first().click({ timeout: 30_000 });
      } else {
        const index = page.locator('[data-testid="follow-up-index"]').filter({ visible: true }).first();
        await index.waitFor({ timeout: 60_000 });
        const taskRow = index.getByRole("button", { name: new RegExp(TASK) }).filter({ visible: true }).first();
        // The index keeps Tasks folded (a device setting): unfold it first.
        const tasksHead = index.locator('[aria-expanded]').filter({ visible: true }).filter({ hasText: /^Tasks/i }).first();
        if ((await tasksHead.getAttribute("aria-expanded")) !== "true") await tasksHead.click();
        await taskRow.click();
      }
      const button = page.getByRole("button", { name: `Mark ${TASK} not needed` }).filter({ visible: true }).first();
      await button.waitFor({ timeout: 30_000 }); await button.scrollIntoViewIfNeeded();
      return button;
    };
    const bypass = { init: () => { try { localStorage.setItem("@paseo:plugin-execution-approval-bypass", "true"); } catch { /* none */ } } };
    try {
      for (const theme of ["light", "dark"]) {
        await shoot(`not-needed-reader-${theme}`, { width: 1440, height: 900 }, theme, async page => { await reader(page); }, bypass);
        await shoot(`not-needed-reader-sheet-${theme}`, { width: 1440, height: 900 }, theme, async page => {
          await (await reader(page)).click();
          const field = page.getByLabel(`Why ${TASK} isn't needed`).filter({ visible: true }).last();
          await field.waitFor(); await field.fill(REASON);
        }, bypass);
        await shoot(`not-needed-reader-phone-${theme}`, PHONE, theme, async page => {
          await reader(page, PHONE);
          if (await page.evaluate(() => document.documentElement.scrollWidth) > PHONE.width) throw new Error("not-needed reader scrolls sideways");
        }, bypass);
      }
    } finally { await actPlanned(call, usage.agentId, "set_display", { values: { enable_workspace_view_beta: false } }); }
    const { workspace } = await call("follow.get", { workspaceId: usage.workspaceId });
    const o = workspace.obligations.find(x => x.title === TASK);
    await call("follow.waive-task", { workspaceId: usage.workspaceId, obligationId: o.id, expectedRevision: o.revision, reason: REASON });
    const after = (await call("follow.get", { workspaceId: usage.workspaceId })).workspace;
    if (after.obligations.find(x => x.id === o.id)?.status !== "waived") throw new Error("Not needed didn't waive the task");
    if (after.obligations.filter(x => x.id !== o.id).some(x => x.status !== workspace.obligations.find(y => y.id === x.id)?.status)) throw new Error("Not needed changed another task");
    const activity = async (page, size = TALL) => {
      await panel(page, size);
      await page.getByRole("link", { name: /Show finished tasks in Activity/ }).filter({ visible: true }).last().click();
      const line = page.getByText(`Not needed · ${TASK}`).filter({ visible: true }).first();
      await line.waitFor({ timeout: 30_000 }); await line.scrollIntoViewIfNeeded();
      await page.getByText(REASON).filter({ visible: true }).first().waitFor();
    };
    for (const theme of ["light", "dark"]) {
      await shoot(`not-needed-activity-${theme}`, TALL, theme, activity);
      await shoot(`not-needed-activity-phone-${theme}`, PHONE, theme, async page => {
        await activity(page, PHONE);
        if (await page.evaluate(() => document.documentElement.scrollWidth) > PHONE.width) throw new Error("not-needed activity scrolls sideways");
      });
    }
  }
  if (only.includes("agent-card")) await agentCardShots({ shoot, call, seeded, restart: async () => {
    // A daemon restart closes every agent: each card then reads its agent asleep, from what was saved.
    daemon.kill("SIGTERM");
    for (let i = 0; i < 100 && daemon.exitCode === null; i++) await new Promise(r => setTimeout(r, 100));
    if (daemon.exitCode === null) daemon.kill("SIGKILL");
    await respawnDaemon();
    for (let i = 0; ; i++) { try { await call("follow.inbox-list", {}); break; } catch { if (i > 240) throw new Error("the worker did not come back"); await new Promise(r => setTimeout(r, 250)); } }
  } });
  if (only.includes("slash-commands")) await slashCommandShots({ shoot, seeded, home, restart: async () => {
    // A daemon restart closes every agent (Paseo reads them as unloaded), so the list can't be asked for.
    daemon.kill("SIGTERM");
    for (let i = 0; i < 100 && daemon.exitCode === null; i++) await new Promise(r => setTimeout(r, 100));
    if (daemon.exitCode === null) daemon.kill("SIGKILL");
    await respawnDaemon();
    for (let i = 0; ; i++) { try { await call("follow.inbox-list", {}); break; } catch { if (i > 240) throw new Error("the worker did not come back"); await new Promise(r => setTimeout(r, 250)); } }
  } });
  if (only.includes("done-check")) {
    // The workspace's Done check waits on the developer; then every agent closes (a daemon restart, as Paseo's idle
    // cleanup leaves it) and discovery records the main agent closed.
    const dc = seeded.workspaces.find(w => w.key === "dc-finished");
    await call("follow.control", { workspaceId: dc.workspaceId, enable_auto_sends: true });
    const get = async () => (await call("follow.get", { workspaceId: dc.workspaceId }))?.workspace;
    await until("acme-loyalty-giftcards' Done check", async () => { await call("follow.refresh", { workspaceId: dc.workspaceId }); return !!(await get())?.batches.some(b => b.state === "pending" && b.tasks.every(t => t.kind === "completion")); }, { tries: 120, every: 500 });
    daemon.kill("SIGTERM");
    for (let i = 0; i < 100 && daemon.exitCode === null; i++) await new Promise(r => setTimeout(r, 100));
    if (daemon.exitCode === null) daemon.kill("SIGKILL");
    await respawnDaemon();
    for (let i = 0; ; i++) { try { await call("follow.inbox-list", {}); break; } catch { if (i > 240) throw new Error("the worker did not come back"); await new Promise(r => setTimeout(r, 250)); } }
    await until("acme-loyalty-giftcards' main agent read closed", async () => { await call("follow.refresh", { workspaceId: dc.workspaceId }).catch(() => null); return !!(await get())?.mainClosedSince; }, { tries: 240, every: 500 });
    await doneCheckShots({ shoot, call, dc });
  }
  if (only.includes("overseer-panel") || only.includes("overseer-panel-rows")) await overseerPanelShots({ shoot, call, home, rowsOnly: !only.includes("overseer-panel") });
  if (only.includes("pane-width")) await overseerPanelShots({ shoot, call, home, paneWidth: { out } });
  if (only.includes("pick-notes")) {
    // Decision cards with a note (a-pick-note-reaches-the-agent): one decision and two; the note link closed, then
    // open with text.
    const NOTE = "Keep the BOM off; the finance team's parser chokes on it.";
    const TALL = { width: DESKTOP.width, height: 1100 };
    const write = async (page, decision) => {
      await page.getByRole("button", { name: decision ? `Add note to decision ${decision}` : "Add note", exact: true }).filter({ visible: true }).first().click();
      const field = page.getByLabel(decision ? `Note for the agent on decision ${decision}, optional` : "Note for the agent, optional").filter({ visible: true }).first();
      await field.fill(NOTE);
      return field;
    };
    // The note survives an inbox tick (the card refetches and re-renders) with the caret still in it.
    const survives = async (page, field, name) => {
      await page.waitForTimeout(17_000);
      const ok = await field.evaluate((el, text) => document.activeElement === el && el.value === text, NOTE).catch(() => false);
      if (!ok) failures.push(`${name}: the note or its focus didn't survive a refresh`); else log(`${name}: note and focus kept across a refresh`);
    };
    const pickAll = async page => { for (const name of ["A: UTF-8 (recommended)", "A: The reports bucket (recommended)"]) await page.getByRole("radio", { name, exact: true }).filter({ visible: true }).first().click(); };
    // needs_you decisions are tracked as questions: a one-decision card in the chat is the question block (a pick opens
    // its note, scripts/ui-question-card.mjs); a card with several decisions keeps "Add note to decision N". The
    // question line is agent Markdown, so "2. Where…" draws as a list item: wait for its words. Desktop and phone, light and dark.
    for (const s of [{ state: "one", ...pick("pn-one"), wait: "Which encoding should the export use?" }, { state: "two", ...pick("pn-two"), wait: "Where should the export land?" }]) {
      for (const theme of ["light", "dark"]) for (const [size, frame] of [["", TALL], ["-phone", PHONE]]) {
        const open = async page => { await page.setViewportSize(TALL); await openChat(page, s.title, s.prompt); if (frame === PHONE) await page.setViewportSize(PHONE); await page.getByText(s.wait).filter({ visible: true }).first().waitFor(); };
        await shoot(`pn-${s.state}-chat${size}-${theme}`, frame, theme, open);
        await shoot(`pn-${s.state}-chat${size}-note-${theme}`, frame, theme, async page => {
          await open(page); if (s.state === "two") await pickAll(page);
          const f = s.state === "two" ? await write(page, 1) : await noteCard(page, "A", NOTE);
          if (theme === "light" && !size) await survives(page, f, `pn-${s.state}-chat`);
        });
      }
    }
  }
  if (only.includes("done-brief")) {
    // A done brief on a row flagged by a merged PR: the panel and Home's detail pane, desktop light and phone dark (the
    // reported view). Needs you shows the merge, or nothing; never "Nothing needed" counted as 1.
    const w = DONE_BRIEF[0]; const TALL = { width: DESKTOP.width, height: 1100 };
    const settle = async page => { await page.getByText("#240").filter({ visible: true }).first().waitFor(); await page.waitForTimeout(1500); };
    for (const [theme, size, frame] of [["light", "", TALL], ["dark", "-phone", PHONE]]) {
      await shoot(`db-panel${size}-${theme}`, frame, theme, async page => {
        await page.setViewportSize(TALL); await openChat(page, w.title, w.prompt);
        // On a phone the tab strip is off screen: shoot the flag pill's sheet, which carries the same Needs-you list.
        if (frame === PHONE) { await page.setViewportSize(PHONE); await page.getByRole("button", { name: /^Follow-up · / }).last().click(); }
        else await page.getByRole("button", { name: "Follow-up", exact: true }).last().click();
        await settle(page);
      });
      await shoot(`db-home${size}-${theme}`, frame, theme, async page => { await openHome(page); if (frame === PHONE) await page.setViewportSize(PHONE); await openHomeRow(page, w.title); await settle(page); });
    }
    // The chat after a done turn and the developer's next message: both cards are the muted Nothing needed line.
    const n = DONE_BRIEF[1];
    for (const theme of ["light", "dark"]) await shoot(`db-next-chat-${theme}`, DESKTOP, theme, async page => {
      await openChat(page, n.title, n.prompt);
      await page.getByText("the footer opens the help center", { exact: false }).filter({ visible: true }).first().waitFor();
      await page.waitForTimeout(1500);
      if (await page.getByText("You replied").filter({ visible: true }).count()) console.log("db-next-chat: a done card reads You replied");
    });
  }
  if (only.includes("replied-open")) {
    // The chat card after an unrelated message (still open, options there) and after record_answer (answered with the
    // choice), light and dark. The question card is the first agent card in each chat.
    for (const [spec, wait] of [[RO_STATES[0], "Renaming the staging banner"], [RO_STATES[1], "Recorded: the export goes"]])
      for (const theme of ["light", "dark"]) await shoot(`${spec.key}-chat-${theme}`, { width: DESKTOP.width, height: 1100 }, theme, async page => {
        await openChat(page, spec.title, spec.prompt);
        await page.getByText(wait, { exact: false }).filter({ visible: true }).first().waitFor();
        await page.waitForTimeout(1500);
        const card = page.getByText("Which bucket gets the nightly ledger export?", { exact: false }).filter({ visible: true }).first();
        if (await card.count()) await card.evaluate(el => el.scrollIntoView({ block: "center" }));
        await page.mouse.move(1200, 1050); await page.waitForTimeout(600);
        if (spec === RO_STATES[0] && await page.getByText("You replied").filter({ visible: true }).count()) console.log("ro-open-chat: the card reads You replied while Q1 is open");
      });
    // The Action card: open after the unrelated message (chat, side panel, phone), its Reply open with words, and after
    // the Reply is sent ("You replied").
    const ra = RO_STATES[2]; const TALL = { width: DESKTOP.width, height: 1100 };
    const raCard = page => page.getByText("Paste the new staging signing key", { exact: false }).filter({ visible: true }).first();
    const raOpen = async page => { await openChat(page, ra.title, ra.prompt); await page.getByText("Fixing the footer typo", { exact: false }).filter({ visible: true }).first().waitFor(); await page.waitForTimeout(1500); await raCard(page).evaluate(el => el.scrollIntoView({ block: "center" })); await page.mouse.move(1200, 1050); await page.waitForTimeout(500); };
    for (const theme of ["light", "dark"]) {
      await shoot(`ra-open-chat-${theme}`, TALL, theme, raOpen);
      await shoot(`ra-open-panel-${theme}`, TALL, theme, async page => { await raOpen(page); await page.getByRole("button", { name: "Follow-up", exact: true }).last().click(); await page.waitForTimeout(2000); await page.mouse.move(1200, 1050); });
      await shoot(`ra-open-phone-${theme}`, PHONE, theme, async page => { await page.setViewportSize(TALL); await raOpen(page); await page.setViewportSize(PHONE); await page.waitForTimeout(800); await raCard(page).evaluate(el => el.scrollIntoView({ block: "center" })); await page.waitForTimeout(400); });
      // Home while the agent works on the unrelated message: the row stays in Needs you with its running mark.
      await shoot(`ra-home-${theme}`, TALL, theme, async page => { await raOpen(page); await openHome(page); await homeRow(page, ra.title); await page.waitForTimeout(2500); await page.mouse.move(1200, 1050); });
      // RO_BEFORE=1: the same seed on main, for before/after (main has no Reply to open).
      if (!process.env.RO_BEFORE) await shoot(`ra-reply-chat-${theme}`, TALL, theme, async page => { await raOpen(page); await page.getByRole("button", { name: "Reply to this card" }).filter({ visible: true }).first().click(); await page.keyboard.type("Done, but keep the old key valid until Friday"); await page.waitForTimeout(400); });
    }
    // Last: sending the Reply settles the card for good (one seed).
    if (!process.env.RO_BEFORE) await shoot("ra-replied-chat-light", TALL, "light", async page => { await raOpen(page); await page.getByRole("button", { name: "Reply to this card" }).filter({ visible: true }).first().click(); await page.keyboard.type("Done, but keep the old key valid until Friday"); await page.getByRole("button", { name: /Send reply/ }).filter({ visible: true }).first().click(); await page.getByText("You replied", { exact: false }).filter({ visible: true }).first().waitFor({ timeout: 30_000 }); await page.waitForTimeout(1200); await page.mouse.move(1200, 1050); });
    if (!process.env.RO_BEFORE) await shoot("ra-replied-chat-dark", TALL, "dark", async page => { await openChat(page, ra.title, ra.prompt); await page.getByText("You replied", { exact: false }).filter({ visible: true }).first().waitFor({ timeout: 30_000 }); await page.waitForTimeout(1200); await page.mouse.move(1200, 1050); });
  }

}
/**
 * pr-stats-settings only: stats.json before the daemon starts, one repository in each state Settings words differently.
 * Every repository that's on synced "tomorrow" on the shots' clock, so none is due and no sync touches the fixture.
 */
async function seedPrStatsSettings(dir) {
  const s = ms => Math.floor(ms / 1000), day = 86_400_000, later = s(BASE + day);
  const status = o => ({ records: 0, coveredTo: null, backfillDone: true, lastSyncAt: later, lastCost: 1, waiting: null, error: null, cappedTo: null, ...o });
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(join(dir, "stats.json"), JSON.stringify({ repos: {
    "example/app": { enable_stats: true, windowDays: 90, team: { kind: "people", logins: ["dana", "ravi", "mei", "tomas"] }, ignore: ["deploy-robot", "release-*"], enabledAt: s(BASE - 20 * day), estimate: { prs: 3250, points: 143, at: s(BASE - 20 * day) },
      status: status({ records: 3250, coveredTo: s(BASE - 90 * day) }) },
    "example/web": { enable_stats: true, windowDays: 180, team: { kind: "everyone" }, ignore: [], enabledAt: s(BASE - day), estimate: { prs: 4100, points: 181, at: s(BASE - day) },
      status: status({ records: 1240, coveredTo: s(BASE - 40 * day), backfillDone: false, waiting: { reason: "budget", until: s(BASE + 3600_000) } }) },
    "example/api": { enable_stats: false, windowDays: 90, team: { kind: "everyone" }, ignore: [], enabledAt: s(BASE - 60 * day), estimate: null,
      status: status({ records: 812, coveredTo: s(BASE - 90 * day), lastSyncAt: s(BASE - 12 * day) }) },
    "example/docs": { enable_stats: true, windowDays: 30, team: { kind: "github", team: "example/writers" }, ignore: [], enabledAt: s(BASE - 3 * day), estimate: { prs: 96, points: 5, at: s(BASE - 3 * day) },
      status: status({ records: 96, coveredTo: s(BASE - 30 * day), error: { message: "not found or no access", status: 404, at: s(BASE - 3600_000) }, teamMembers: { team: "example/writers", logins: null, error: "not visible to this token", at: s(BASE - 3600_000) } }) },
  }, slice: 0.05, clock: "calendar", enable_stack_aware: true, // A Friday–Saturday-weekend zone, no saved schedule: the Clock row says Sun–Thu.
    timeZone: "Africa/Cairo", hours: null, weekStart: null }));
}
/**
 * pr-stats only: four fictional repositories' records and stats.json in a Friday–Saturday-weekend zone (Africa/Cairo),
 * so This week starts on Sunday. example/app: 8 people over 90 days; example/web: its first read, two days in, waiting
 * on GitHub's limit; example/docs: GitHub refused it and nothing happened this week; example/solo: one person. Every
 * repository synced two minutes before the browser's time, so nothing is due while the shots run.
 */
async function seedPrStats(dir) {
  const s = ms => Math.floor(ms / 1000), H = 3600, D = 86_400, now = s(BASE + VIEW), synced = now - 120;
  const PEOPLE = ["alice", "bob", "carol", "dan", "erin", "frank", "grace", "heidi"];
  const WEIGHT = [7, 5, 4, 3, 2, 2, 1, 1];
  const WAIT_H = [2.5, 9, 20, 1.5, 6, 14, 4, 3];
  const TITLES = ["Add audit events for role changes", "Split the roles migration", "Rename the permissions table", "Add a role column to members", "Move invoice exports to the background queue",
    "Cache the plan lookup", "Fix the empty state on invoices", "Retry webhook deliveries once", "Show the billing contact in settings", "Drop the old export endpoint", "Batch the usage writes", "Tidy the onboarding copy"];
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const pick = () => { let r = rnd() * WEIGHT.reduce((a, b) => a + b, 0); for (let i = 0; i < WEIGHT.length; i++) { r -= WEIGHT[i]; if (r < 0) return i; } return 0; };
  const make = ({ count, from, to, first, people = PEOPLE.length, reviews = true }) => {
    const out = [];
    for (let k = 0; k < count; k++) {
      const ai = Math.min(pick(), people - 1), a = PEOPLE[ai];
      const c = Math.round(to - (k + rnd() * 0.6) * (to - from) / count);
      const ask = c + 600;
      const ri = reviews ? (ai + 1 + Math.floor(rnd() * (PEOPLE.length - 1))) % PEOPLE.length : -1;
      const wait = Math.round(WAIT_H[ai] * H * (0.4 + rnd() * 1.3));
      const reviewed = reviews && ask + wait < now - 300;
      const at = reviewed ? ask + wait : null;
      const merged = at && at + 4 * H < now && rnd() < 0.85 ? at + Math.round((2 + rnd() * 20) * H) : null;
      const m = merged && merged < now ? merged : null;
      const n = first + count - k;
      const stacked = k > 0 && k % 9 === 0;
      const rv = at ? [[PEOPLE[ri], "A", at]] : [];
      const fc = [];
      out.push({ n, a, t: TITLES[n % TITLES.length], c, u: Math.min(now - 60, Math.max(c, at ?? c, m ?? c)), r: c, k: ask, m, x: m, s: m ? "M" : "O", d: false,
        add: Math.round(20 + rnd() * 400), del: Math.round(rnd() * 120), f: 1 + Math.floor(rnd() * 9), b: stacked ? `${a}/change-${n + 1}` : "main", h: `${a}/change-${n}`,
        rq: ri >= 0 ? [[PEOPLE[ri], ask]] : [], rv, fc });
    }
    return out;
  };
  const meta = (repo, o = {}) => ({ repo, defaultBranch: "main", highWater: synced, incremental: null, backfill: { after: null, done: true, coveredTo: now - 90 * D }, page: 25, windowDays: 90, pendingReviews: [],
    lastSyncAt: synced, lastCost: 1, lastPages: 1, waiting: null, error: null, cappedTo: null, ...o });
  const repos = {
    "example/app": { records: make({ count: 720, from: now - 90 * D, to: now - 1800, first: 1000 }), meta: meta("example/app") },
    "example/web": { records: make({ count: 40, from: now - 2 * D, to: now - 3600, first: 4000 }), meta: meta("example/web", { backfill: { after: "cursor-70", done: false, coveredTo: now - 2 * D }, waiting: { reason: "budget", until: now + 40 * 60 } }) },
    "example/docs": { records: make({ count: 14, from: now - 60 * D, to: now - 40 * D, first: 200 }), meta: meta("example/docs", { error: { message: "not found or no access", status: 404, at: now - H } }) },
    "example/solo": { records: make({ count: 6, from: now - 3 * D, to: now - 2 * H, first: 30, people: 1, reviews: false }), meta: meta("example/solo") },
  };
  await fs.mkdir(join(dir, "stats", "example"), { recursive: true });
  for (const [repo, { records, meta: m }] of Object.entries(repos)) await fs.writeFile(join(dir, "stats", `${repo}.json`), JSON.stringify({ v: 1, meta: m, records }));
  const status = (repo, o = {}) => { const { records, meta: m } = repos[repo]; return { records: records.length, coveredTo: m.backfill.coveredTo, backfillDone: m.backfill.done, lastSyncAt: m.lastSyncAt, lastCost: 1, waiting: m.waiting, error: m.error, cappedTo: null, ...o }; };
  const on = (repo, o = {}) => ({ enable_stats: true, windowDays: 90, team: { kind: "everyone" }, ignore: [], enabledAt: now - 30 * D, estimate: null, status: status(repo), ...o });
  await fs.writeFile(join(dir, "stats.json"), JSON.stringify({ repos: {
    "example/app": on("example/app"), "example/web": on("example/web", { estimate: { prs: 280, points: 13, at: now - 2 * D } }),
    "example/docs": on("example/docs"), "example/solo": on("example/solo"),
  }, slice: 0.05, clock: "calendar", enable_stack_aware: true, timeZone: "Africa/Cairo", hours: null, weekStart: null }));
}
/** pr-stats only: the page from Home's icon (and ⌘K), its sort, a person, and each state, both sizes and themes. */
/**
 * Invariant 412 in a render: on the desktop stats table every column header spans its cell's bar and number in every
 * person row (within 1 px), and its label starts where the bar starts. Each column reads as one
 * (`a-stats-column-reads-as-one`): a number's text starts within the gap after its bar, and the space from its end to
 * the next column's bar is wider than that gap. Throws with each column that drifts.
 */
async function statsHeaderAligned(page, name) {
  const { heads, bad } = await page.evaluate(() => {
    const bad = []; let heads = 0;
    const box = el => { const r = el.getBoundingClientRect(); return r.width > 0 ? r : null; };
    for (const key of ["opened", "merged", "wait", "reviews", "turnaround"]) {
      const el = [...document.querySelectorAll(`[data-testid="pst-head-${key}"]`)].find(box);
      if (!el) continue;
      heads++;
      const head = box(el); const label = box(el.querySelector('[dir="auto"]') ?? el);
      const cells = [...document.querySelectorAll(`[data-testid="pst-cell-${key}"]`)].map(box).filter(Boolean);
      if (!cells.length) bad.push(`${key}: no cells`);
      const off = cells.find(r => Math.abs(r.left - head.left) > 1 || Math.abs(r.right - head.right) > 1);
      if (off) bad.push(`${key}: header ${Math.round(head.left)}-${Math.round(head.right)}, cell ${Math.round(off.left)}-${Math.round(off.right)}`);
      else if (Math.abs(label.left - head.left) > 1) bad.push(`${key}: label starts at ${Math.round(label.left)}, bar at ${Math.round(head.left)}`);
    }
    // One column reads as one: the number's glyphs sit right after its bar, and farther from the next column's bar.
    const KEYS = ["opened", "merged", "wait", "reviews", "turnaround"];
    const glyphs = el => { const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); let n, r = null;
      while ((n = w.nextNode())) if (n.textContent.trim()) { const g = document.createRange(); g.selectNodeContents(n); const b = g.getBoundingClientRect(); if (b.width > 0) r = r ? { left: Math.min(r.left, b.left), right: Math.max(r.right, b.right) } : { left: b.left, right: b.right }; }
      return r; };
    for (const [i, key] of KEYS.entries()) {
      const cells = [...document.querySelectorAll(`[data-testid="pst-cell-${key}"]`)].filter(el => el.getBoundingClientRect().width > 0);
      const next = KEYS[i + 1] ? [...document.querySelectorAll(`[data-testid="pst-cell-${KEYS[i + 1]}"]`)].filter(el => el.getBoundingClientRect().width > 0) : [];
      cells.forEach((cell, row) => {
        const bar = cell.firstElementChild?.getBoundingClientRect(); const num = glyphs(cell.lastElementChild ?? cell);
        if (!bar || !num) return;
        const inside = num.left - bar.right;
        if (inside > 12) bad.push(`${key} row ${row}: number ${Math.round(inside)} px after its bar`);
        const nb = next[row]?.getBoundingClientRect();
        if (nb && nb.left - num.right <= inside + 8) bad.push(`${key} row ${row}: ${Math.round(nb.left - num.right)} px to the next bar, ${Math.round(inside)} px to its own`);
      });
    }
    return { heads, bad };
  });
  // Too narrow for the columns, the table is the phone's list (no column headers to line up): fine, when that's what shows.
  if (heads === 0 && await page.getByRole("button", { name: /^Sorted by / }).filter({ visible: true }).count()) return;
  if (heads !== 5) throw new Error(`${name}: ${heads} of 5 stats headers on screen`);
  if (bad.length) throw new Error(`${name}: stats headers don't span their cells (invariant 412): ${bad.join("; ")}`);
}

/**
 * Row chips as CDP box models (DOM.getBoxModel, border box, CSS px), for rowChipShots and needsYouRowsShots.
 * rowsWithTime: one entry per Home row ([id^="follow-up-row-"]) with chips and a time column; otherwise one per chip
 * rail ([data-testid="follow-up-row-chips"]) on the page, wherever it is drawn (Home, the sidebar view). Each entry's
 * `cut` lists chips the rail's clip leaves partly drawn ([x1, x2, visible x1, visible x2]); a chip the rail can't show
 * whole is not drawn (opacity 0, a-row-never-clips-a-chip) and counts in "+N" (`more`, its box `moreBox`).
 * rowsWithTime also keeps rows with no chips, and each row's running mark ("· 2 running": the box around its
 * Spinner, `running`), so a check can see the "+N" or the mark drawn over the time (`overTime`).
 */
async function cdpRowChips(page, { rowsWithTime = false } = {}) {
  const cdp = await page.context().newCDPSession(page);
  try {
    const { root } = await cdp.send("DOM.getDocument", { depth: 0 });
    const box = async nodeId => {
      const m = await cdp.send("DOM.getBoxModel", { nodeId }).catch(() => null);
      if (!m) return null;
      const q = m.model.border; const xs = [q[0], q[2], q[4], q[6]], ys = [q[1], q[3], q[5], q[7]];
      return { x1: Math.min(...xs), y1: Math.min(...ys), x2: Math.max(...xs), y2: Math.max(...ys) };
    };
    const all = async (nodeId, selector) => (await cdp.send("DOM.querySelectorAll", { nodeId, selector })).nodeIds;
    const railChips = async (scope, rail) => {
      const chips = await all(scope, '[data-testid="follow-up-row-chip"]');
      const hidden = new Set(await all(scope, '[data-testid="follow-up-row-chip-hidden"] [data-testid="follow-up-row-chip"]'));
      const [more] = await all(scope, '[data-testid="follow-up-row-chips-more"]');
      const moreBox = more ? await box(more) : null;
      const clipNodes = rail ? await all(rail, "div") : [];
      // The rail's clipping box: its inner wrapping line (the first child that holds the chips).
      let clip = rail ? await box(rail) : null;
      for (const n of clipNodes) { const inner = await all(n, '[data-testid="follow-up-row-chip"]'); if (inner.length === chips.length) { const b = await box(n); if (b && clip && b.x2 - b.x1 <= clip.x2 - clip.x1) clip = b; } }
      const visible = [], cut = [];
      for (const chip of chips) {
        if (hidden.has(chip)) continue;
        const b = await box(chip); if (!b) continue;
        // What the rail's overflow clip leaves of the chip (no rail: the whole chip).
        const v = clip ? { x1: Math.max(b.x1, clip.x1), y1: Math.max(b.y1, clip.y1), x2: Math.min(b.x2, clip.x2), y2: Math.min(b.y2, clip.y2) } : b;
        if (v.x2 - v.x1 > 0.5 && v.y2 - v.y1 > 0.5) { visible.push(v); if ((b.x2 - b.x1) - (v.x2 - v.x1) > 1 || (b.y2 - b.y1) - (v.y2 - v.y1) > 1) cut.push([Math.round(b.x1), Math.round(b.x2), Math.round(v.x1), Math.round(v.x2)]); }
      }
      return { chips: visible, cut, more: !!more, moreBox, total: chips.length };
    };
    const rows = [];
    if (rowsWithTime) {
      for (const row of await all(root.nodeId, '[id^="follow-up-row-"]')) {
        const [time] = await all(row, '[data-testid="follow-up-row-time"]');
        if (!time) continue;
        const [rail] = await all(row, '[data-testid="follow-up-row-chips"]');
        // The running mark: the row of "·", the Spinner (aria-label "Working") and "N running".
        const [mark] = await all(row, 'div:has(> [aria-label="Working"])');
        const r = { row: await box(row), time: await box(time), running: mark ? await box(mark) : null, ...await railChips(row, rail) };
        const label = (await cdp.send("DOM.getAttributes", { nodeId: row }).catch(() => ({ attributes: [] }))).attributes;
        r.label = (label[label.indexOf("aria-label") + 1] ?? "").split(". ")[0].slice(0, 48);
        const hits = (a, b) => !!a && !!b && Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1) > 0.5 && Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1) > 0.5;
        r.overTime = [...r.chips.some(ch => hits(ch, r.time)) ? ["chip"] : [], ...hits(r.moreBox, r.time) ? ["+N"] : [], ...hits(r.running, r.time) ? ["running"] : [],
          ...hits(r.moreBox, r.running) ? ["+N over running"] : []];
        rows.push(r);
      }
    } else {
      for (const rail of await all(root.nodeId, '[data-testid="follow-up-row-chips"]')) {
        const r = await box(rail); if (!r || r.x2 - r.x1 < 0.5) continue;
        const got = await railChips(rail, rail);
        if (got.total) rows.push({ rail: [Math.round(r.x1), Math.round(r.y1), Math.round(r.x2)], ...got });
      }
    }
    return rows;
  } finally { await cdp.detach().catch(() => {}); }
}

/**
 * New (`--only new`, docs/dispatch.md#the-dialog): every state of the dialog, desktop and phone, light and dark, from
 * the fake Linear list (newIssues); the four ways in (Home's + New, ⌘K, the sidebar row, the key in a browser tab and
 * in the desktop app); the Display setting; Home's row with Undo. Dispatches run on this harness daemon only, into
 * Git projects of its own. Writes new.json with every check.
 */
/**
 * Setup as a stranger meets it (`--only onboarding --variant <v>`, ONBOARDING_VARIANTS): every step at desktop and
 * 390x844, light and dark, the top of the step and, when it scrolls, its end. Checks on every frame: the step's
 * title and a live Continue or Finish (nothing dead-ends), no horizontal overflow, and no text that reads as a bug.
 * Writes onboarding-<variant>.json.
 */
async function shootOnboarding({ shoot, call }) {
  const checks = [];
  const check = (name, okay, detail = {}) => { checks.push({ name, ok: !!okay, ...detail }); if (!okay) failures.push(`onboarding: ${name}`); log(`onboarding check ${okay ? "ok" : "FAILED"}: ${name} ${JSON.stringify(detail)}`); };
  // What the host looks like to setup, in the run's log and JSON: the evidence for each variant's frames.
  let host = await call("follow.onboarding-checks", { fresh: true });
  // The Codex hooks variants: let Paseo finish loading its providers first, as the step does (it checks again every few
  // seconds while one is pending), so the frames show what the developer sees once it settles.
  for (const until = Date.now() + 60_000; variant.codexTrust && Date.now() < until && host.checks.some(r => r.state === "pending" && r.id.startsWith("provider-"));) {
    await new Promise(resolve => setTimeout(resolve, 3000));
    host = await call("follow.onboarding-checks", { fresh: true });
  }
  log("onboarding host:", host.checks.map(r => `${r.id}=${r.state}`).join(" "));
  checks.push({ name: "host", ok: true, rows: host.checks.map(r => ({ id: r.id, state: r.state, detail: r.detail })) });
  // setup-pages-one-job-each (invariant 435): the welcome page, Connect and Choose on every host.
  const steps = ONBOARDING_STEPS;
  log("onboarding steps:", steps.join(" "));
  checks.push({ name: "steps", ok: true, steps });
  const BROKEN = /undefined|NaN|\[object|null\b|Error:|TypeError|Something went wrong|Couldn't read Paseo/;
  for (const [i, step] of steps.entries()) {
    if (onboardingSteps && !onboardingSteps.includes(step)) continue;
    for (const [device, vp] of [["desktop", DESKTOP], ["phone", PHONE]]) for (const theme of ["light", "dark"]) {
      const name = `onb-${variantName}-${i + 1}-${step}-${device}-${theme}`;
      let end = null;
      await shoot(name, vp, theme, async page => {
        await call("follow.set-onboarding", { action: "step", step });
        await openHome(page, { keepDialogs: true });
        if (vp.width < 768) await page.setViewportSize(vp);
        // Setup is one popup (setup-is-one-popup): the welcome page, then Connect (Step 1 of 2) and Choose (Step 2 of 2).
        if (i === 0) await page.getByText("Welcome to Follow-up").first().waitFor();
        else await page.getByRole("progressbar", { name: `Step ${i} of ${steps.length - 1}` }).first().waitFor();
        // The step reads the host's checks once; wait for its answers, never the "Checking…" placeholder.
        if (step === "connect") await page.getByText("Checking…").first().waitFor({ state: "hidden", timeout: 30000 }).catch(() => {});
        await page.waitForTimeout(600);
        const last = i === steps.length - 1;
        const move = i === 0 ? "Start" : last ? "Finish" : /^Continue( anyway)?$/;
        const go = page.getByRole("button", { name: move }).filter({ visible: true });
        check(`${name}: ${i === 0 ? "Start" : last ? "Finish" : "Continue"} is there and live`, await go.count() === 1 && await go.isEnabled());
        const text = await page.evaluate(() => document.body.innerText);
        const bad = text.match(BROKEN);
        check(`${name}: nothing reads as a bug`, !bad, bad ? { found: bad[0], near: text.slice(Math.max(0, bad.index - 80), bad.index + 80) } : {});
        const wide = await page.evaluate(() => [document.scrollingElement.scrollWidth, document.scrollingElement.clientWidth]);
        check(`${name}: no horizontal overflow`, wide[0] <= wide[1], { wide });
        // Does the step scroll? Its title's nearest scrolling ancestor.
        end = await page.evaluate(() => {
          const h = [...document.querySelectorAll('[role="heading"]')].find(e => e.getBoundingClientRect().height > 0 && getComputedStyle(e).fontSize === "20px");
          let el = h?.parentElement;
          while (el && !(el.scrollHeight > el.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(el).overflowY))) el = el.parentElement;
          return el ? el.scrollHeight - el.clientHeight : 0;
        });
      });
      if (end > 40) await shoot(`${name}-end`, vp, theme, async page => {
        await call("follow.set-onboarding", { action: "step", step });
        await openHome(page, { keepDialogs: true });
        if (vp.width < 768) await page.setViewportSize(vp);
        if (i === 0) await page.getByText("Welcome to Follow-up").first().waitFor();
        else await page.getByRole("progressbar", { name: `Step ${i} of ${steps.length - 1}` }).first().waitFor();
        if (step === "connect") await page.getByText("Checking…").first().waitFor({ state: "hidden", timeout: 30000 }).catch(() => {});
        await page.waitForTimeout(600);
        await page.evaluate(() => {
          const h = [...document.querySelectorAll('[role="heading"]')].find(e => e.getBoundingClientRect().height > 0 && getComputedStyle(e).fontSize === "20px");
          let el = h?.parentElement;
          while (el && !(el.scrollHeight > el.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(el).overflowY))) el = el.parentElement;
          // scrollTop: React Native Web's own scrollTo({ x, y }) reads scrollTo(0, y) as the top (see scrollStepToEnd).
          if (el) el.scrollTop = el.scrollHeight;
        });
        await page.waitForTimeout(300);
        await scrollStepToEnd(page);
      });
    }
  }
  // Finish from the last step: Home, with nothing that reads broken.
  await shoot(`onb-${variantName}-9-home-desktop-light`, DESKTOP, "light", async page => {
    await call("follow.set-onboarding", { action: "finish" });
    await openHome(page);
    await page.waitForTimeout(800);
    const text = await page.evaluate(() => document.body.innerText);
    const bad = text.match(BROKEN);
    check(`home after setup: nothing reads as a bug`, !bad, bad ? { found: bad[0] } : {});
  });
  await fs.writeFile(join(out, `onboarding-${variantName}.json`), JSON.stringify(checks, null, 2));
}

/**
 * search-focus (every-search-request-lands-in-the-visible-search): every way to ask for Home's search (the
 * search-from-anywhere key, ⌘K "Follow-up: Search", `/`) ends with the caret in the search field the developer can
 * see, whatever was mounted, loading or focused before: Home closed, Home in the back history, Home open with focus on
 * a row, a pane button or the Overseer's reply box, Home still loading, Home also the sidebar view, Catch up, PR stats,
 * the queue, the log or Settings open, a second press, on a desktop window and at 390×844. Writes search-focus.json;
 * any failed check fails the run.
 */
async function searchFocusChecks({ shoot, out, billing }) {
  const checks = [];
  const check = (name, okay, detail = {}) => { checks.push({ name, ok: !!okay, ...detail }); if (!okay) failures.push(`search-focus: ${name}`); log(`search-focus check ${okay ? "ok" : "FAILED"}: ${name} ${JSON.stringify(detail)}`); };
  // The search key as the platform sends it (Ctrl, or ⌘ in the Mac shots of section 12).
  let KEY = "Control+Shift+K";
  // The caret is in a Home search field that is on screen (hit-tested), not one kept mounted behind another screen.
  const state = page => page.evaluate(() => {
    const re = /^(Search, or ask the Assistant|Search or ask the Assistant|Search workspaces, branches, PRs)$/;
    const fields = [...document.querySelectorAll("input,textarea")].filter(e => re.test(e.getAttribute("aria-label") ?? e.getAttribute("placeholder") ?? ""));
    const shown = e => { const r = e.getBoundingClientRect(); if (!r.width || !r.height || r.bottom <= 0 || r.top >= innerHeight || r.right <= 0 || r.left >= innerWidth) return false; const hit = document.elementFromPoint(r.left + Math.min(8, r.width / 2), r.top + r.height / 2); return !!hit && (hit === e || e.contains(hit) || hit.contains(e) || e.parentElement?.contains(hit)); };
    const a = document.activeElement;
    return { fields: fields.length, shownFields: fields.filter(shown).length, focusedSearch: fields.includes(a), focusedShown: fields.includes(a) && shown(a), value: fields.includes(a) ? a.value : null, active: a ? `${a.tagName}[${(a.getAttribute("aria-label") ?? a.getAttribute("placeholder") ?? "").slice(0, 40)}]` : null, url: location.pathname + location.search };
  });
  const landed = async page => { for (let i = 0; i < 25; i++) { const s = await state(page); if (s.focusedShown) return s; await page.waitForTimeout(120); } return state(page); };
  let vp = DESKTOP;
  // Navigation happens at desktop width (a phone's sidebar is a drawer); each press happens at the device's size.
  const press = async (page, name, how = "key") => {
    if (vp !== DESKTOP) { await page.setViewportSize(vp); await page.waitForTimeout(400); }
    if (how === "key") await page.keyboard.press(KEY);
    else if (how === "slash") await page.keyboard.press("/");
    else { await page.keyboard.press("Control+k"); await page.keyboard.type("Follow-up: Search"); await page.getByText(/^Follow-up: Search/).first().waitFor(); await page.keyboard.press("Enter"); }
    const s = await landed(page);
    check(name, s.focusedShown, s);
    if (vp !== DESKTOP) { await page.setViewportSize(DESKTOP); await page.waitForTimeout(300); }
    return s;
  };
  // A chat opened inside the app (Paseo's stack keeps what was before it mounted), the caret in its composer.
  const composer = async (page, keep = false) => { await openChat(page, billing.title, billing.prompt); if (vp !== DESKTOP && !keep) { await page.setViewportSize(vp); await page.waitForTimeout(300); } const c = page.locator("textarea").filter({ visible: true }).last(); await c.click(); await c.fill("draft"); if (vp !== DESKTOP && !keep) await page.setViewportSize(DESKTOP); };
  // Home opened inside the app: the sidebar's Follow-up row, never a page load.
  const appHome = async page => { await page.getByText("Follow-up", { exact: true }).filter({ visible: true }).first().click(); await page.getByRole("toolbar", { name: "Status", exact: true }).filter({ visible: true }).first().waitFor(); };
  for (const [device, size] of [["desktop", DESKTOP], ["phone", PHONE]]) {
    await shoot(`search-focus-${device}`, size, "dark", async page => {
      vp = size;
      // 1. Home closed: a fresh app, the caret in a chat's composer.
      await page.goto(ORIGIN); await page.getByText("Follow-up", { exact: true }).first().waitFor();
      await composer(page);
      await press(page, `${device}: from a chat with Home never opened`);
      // The caret in Home's search after the key from a chat, at the device's size (focus kept for the frame).
      if (vp !== DESKTOP) { await page.setViewportSize(vp); await page.waitForTimeout(400); }
      await shoot.now(`search-focus-caret-${device}`, page, "dark");
      if (vp !== DESKTOP) { await page.setViewportSize(DESKTOP); await page.waitForTimeout(300); }
      // 2. A second press with the caret moved away.
      await page.evaluate(() => document.activeElement?.blur?.());
      await press(page, `${device}: a second press on Home`);
      // 3. Home in the back history: Home and a chat, both opened inside the app.
      await appHome(page); await composer(page);
      await press(page, `${device}: from a chat with Home in the history`);
      // 4. Home twice in the history.
      await appHome(page); await composer(page);
      await press(page, `${device}: from a chat after Home was opened twice`);
      // 5. Home open, a row selected.
      await appHome(page);
      const row = page.getByText(billing.title, { exact: true }).filter({ visible: true }).last();
      if (await row.count()) { await row.click().catch(() => undefined); await page.waitForTimeout(400); }
      await press(page, `${device}: on Home with a row selected`);
      // 6. A button focused.
      await page.getByRole("button", { name: /^(Sort|Open full|Sign off)/ }).filter({ visible: true }).first().focus().catch(() => undefined);
      await press(page, `${device}: on Home with a button focused`);
      // 7. Catch up, PR stats, the queue and the log: Home's route with another view, opened inside the app (⌘K).
      for (const [view, command] of [["catchup", true], ["log", null], ["stats", null], ["queue", null]]) {
        // The palette highlights matches in spans, so pick its first row with Enter.
        if (command) { await page.keyboard.press("Control+k"); await page.keyboard.type("Follow-up: Catch up"); await page.waitForTimeout(600); await page.keyboard.press("Enter"); }
        else await page.goto(`${homeUrl(ORIGIN, SERVER_ID)}?param.view=${view}&param.n=${Date.now()}`);
        await page.waitForTimeout(1500);
        await press(page, `${device}: from ${view}`);
      }
      // 8. Settings.
      await openSettingsAt(page, "display", DESKTOP);
      await press(page, `${device}: from Follow-up settings`);
      // 9. Home still loading: the key the moment the app starts drawing Home.
      await page.goto(homeUrl(ORIGIN, SERVER_ID));
      await page.getByText("Follow-up", { exact: true }).first().waitFor({ state: "attached" });
      await press(page, `${device}: while Home is loading`);
      // 10. ⌘K "Follow-up: Search" from a chat with Home in the history, then `/` on Home.
      await composer(page);
      await press(page, `${device}: ⌘K Follow-up: Search from a chat`, "cmdk");
      await page.evaluate(() => document.activeElement?.blur?.());
      await press(page, `${device}: / on Home`, "slash");
      return null;
    });
  }
  // 11. Home is also the sidebar view (Paseo 0.16+): the key from a chat, with and without Home in the history.
  if (paseo016) await shoot("search-focus-sidebar", DESKTOP, "dark", async page => {
    vp = DESKTOP;
    await page.goto(`${ORIGIN}/settings/sidebar`);
    await page.getByText("Default view", { exact: true }).first().click();
    await page.getByText("Follow-up: Needs you", { exact: true }).last().click();
    await page.goto(ORIGIN); await page.waitForTimeout(1500);
    await composer(page);
    await press(page, "sidebar view: from a chat");
    await composer(page);
    await press(page, "sidebar view: from a chat with Home in the history");
    return null;
  });
  // 12. The keys around the request (2026-11-26, 2.4.0-rc.0: "it goes to the follow up home but not focuses the search
  // box"), on a Mac (⌘, navigator.platform MacIntel) and elsewhere (Ctrl): the chord held past the key-repeat delay
  // (repeat keydowns, as a Mac sends while ⌘⇧K is held), a query typed the moment the key is pressed (it must end up in
  // the search), focus in a workspace's Follow-up panel, and Dispatch open on Home.
  for (const [os, mod] of [["mac", "Meta"], ["other", "Control"]]) await shoot(`search-focus-keys-${os}`, DESKTOP, "dark", async page => {
    vp = DESKTOP; KEY = `${mod}+Shift+K`;
    const hold = async () => {
      await page.keyboard.down(mod); await page.keyboard.down("Shift"); await page.keyboard.down("KeyK");
      for (let i = 0; i < 4; i++) { await page.waitForTimeout(35); await page.keyboard.down("KeyK"); }
      await page.keyboard.up("KeyK"); await page.keyboard.up("Shift"); await page.keyboard.up(mod);
    };
    const held = async name => { await hold(); const s = await landed(page); check(name, s.focusedShown, s); };
    await page.goto(ORIGIN); await page.getByText("Follow-up", { exact: true }).first().waitFor();
    await composer(page);
    await held(`${os}: the key held (auto-repeat) from a chat with Home never opened`);
    await shoot.now(`search-focus-caret-held-${os}`, page, "dark");
    await appHome(page); await composer(page);
    await held(`${os}: the key held from a chat with Home in the history`);
    // Type-ahead: the chord, then a query typed at once (before Home has drawn).
    for (const [where, before] of [["a chat with Home never opened", async () => { await page.goto(ORIGIN); await page.getByText("Follow-up", { exact: true }).first().waitFor(); await composer(page); }], ["a chat with Home in the history", async () => { await appHome(page); await composer(page); }]]) {
      await before();
      await page.keyboard.press(`${mod}+Shift+K`); await page.keyboard.type("acme");
      const s = await landed(page);
      check(`${os}: a query typed at once from ${where} lands in the search`, s.focusedShown && s.value === "acme", s);
      // The chat's draft kept its own words: nothing typed for the search went into it.
      await page.evaluate(() => document.activeElement?.blur?.());
    }
    // The developer's report (2026-11-26): a busy workspace's chat, its agent mid-turn, the caret in its composer.
    const busy = WORKSPACES.find(w => w.key === "audit");
    for (const [what, act] of [["held", hold], ["typed at once", async () => { await page.keyboard.press(`${mod}+Shift+K`); await page.keyboard.type("acme"); }]]) {
      await openChat(page, busy.title, busy.prompt);
      const c = page.locator("textarea").filter({ visible: true }).last(); await c.click(); await c.fill("draft");
      await act();
      const s = await landed(page);
      check(`${os}: the key ${what} from a running agent's chat composer`, s.focusedShown && (what === "held" || s.value === "acme"), s);
      if (what !== "held") await shoot.now(`search-focus-caret-typed-${os}`, page, "dark");
    }
    // A workspace's Follow-up panel, focus on a control inside it.
    await openChat(page, billing.title, billing.prompt);
    await page.getByRole("button", { name: "Follow-up", exact: true }).last().click();
    await page.waitForTimeout(1200);
    await page.evaluate(() => { const b = [...document.querySelectorAll('[role="button"],button')].filter(e => e.getBoundingClientRect().left > innerWidth / 2 && e.getBoundingClientRect().width > 0).pop(); b?.focus(); });
    await press(page, `${os}: from a workspace's Follow-up panel, a control in it focused`);
    // Dispatch open on Home: the request waits under the dialog, and lands when it closes.
    await appHome(page);
    await page.keyboard.press(`${mod}+Shift+O`);
    const dispatch = page.locator('[role="dialog"][aria-label="Dispatch"]').filter({ visible: true }).first();
    if (await dispatch.waitFor({ timeout: 5000 }).then(() => true, () => false)) {
      await page.keyboard.press(`${mod}+Shift+K`);
      await page.waitForTimeout(600);
      const under = await state(page);
      check(`${os}: with Dispatch open the caret stays in Dispatch`, !under.focusedSearch, under);
      await page.keyboard.press("Escape");
      await dispatch.waitFor({ state: "hidden", timeout: 5000 }).catch(() => undefined);
      await press(page, `${os}: the key after Dispatch closed`);
    } else check(`${os}: Dispatch opened`, false);
    return null;
  }, os === "mac" ? { init: "Object.defineProperty(Navigator.prototype, 'platform', { get() { return 'MacIntel'; } });" } : undefined);
  await fs.writeFile(join(out, "search-focus.json"), JSON.stringify(checks, null, 2));
  log(`search-focus: ${checks.filter(c => c.ok).length}/${checks.length} checks passed`);
}

/**
 * dictation-boxes (invariant 473, dictation-boxes-use-the-local-engine): every box whose words reach an agent or a
 * person, dictating through a fake paseo-dictation engine (`fakeDictationEngine`: socket version 2, live text from
 * `get`, `finish` failing for the failed shots) with Chromium's fake mic. Each box recording (the live bar with its
 * clock and words) and failed (Retry, Download), phone 390x844, 1440, 1920 and 2560 (and the side panel where the box
 * lives there), light and dark. A box rides on the set that seeds its surface: run `--only dictation-boxes,<set>` (the
 * sets below; only the db- shots render). Writes dictation-boxes.json (each shot's boxes to mark, in image pixels).
 */
const DB_SAID = "Retry twice, then email the customer about the new card";
const DB_ENGINE = { mode: "live", calls: [] };
const DB_FAIL = "The speech model stopped partway through.";
async function fakeDictationEngine(paseoHome) {
  const { createServer } = await import("node:net");
  const dir = join(paseoHome, "dictation"), path = join(dir, "engine.sock");
  await fs.mkdir(dir, { recursive: true }); await fs.rm(path, { force: true });
  const recordings = new Map();
  // A 0.1 s silent 16 kHz WAV, for Download.
  const wav = () => { const n = 1600, b = Buffer.alloc(44 + n * 2); b.write("RIFF", 0); b.writeUInt32LE(36 + n * 2, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(16000, 24); b.writeUInt32LE(32000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(n * 2, 40); return b.toString("base64"); };
  const view = r => ({ id: r.id, state: r.state, text: r.state === "recording" || r.state === "done" ? DB_SAID : r.text, pending: 0, ...(r.error ? { error: r.error } : {}) });
  const answer = req => {
    DB_ENGINE.calls.push(req.op);
    const r = recordings.get(req.recording);
    switch (req.op) {
      case "hello": return { version: 2 };
      case "warm": return { problem: null };
      case "start": { const rec = { id: req.recording, state: "recording", text: "" }; recordings.set(rec.id, rec); return view(rec); }
      case "chunk": return { seq: req.seq };
      case "finish": case "retry":
        if (!r) throw new Error("No such recording.");
        Object.assign(r, DB_ENGINE.mode === "failed" ? { state: "failed", text: "", error: DB_FAIL } : { state: "done", error: undefined });
        return view(r);
      case "get": case "inserted": return r ? view(r) : null;
      case "cancel": if (r) r.state = "cancelled"; return r ? view(r) : null;
      case "wav": return { wav: wav() };
      default: throw new Error(`Unknown op ${req.op}.`);
    }
  };
  const server = createServer(socket => {
    let buf = "";
    socket.on("data", data => {
      buf += data;
      for (let i; (i = buf.indexOf("\n")) >= 0;) {
        const line = buf.slice(0, i); buf = buf.slice(i + 1);
        let req; try { req = JSON.parse(line); } catch { continue; }
        try { socket.write(`${JSON.stringify({ id: req.id, ok: true, result: answer(req) })}\n`); }
        catch (error) { socket.write(`${JSON.stringify({ id: req.id, ok: false, error: error.message })}\n`); }
      }
    });
    socket.on("error", () => {});
  });
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(path, resolve); });
  server.unref();
  log(`dictation-boxes: fake dictation engine on ${path}`);
}

/** iPhone-like notch and home bar insets, css px. */
const DB_SAFE = { top: 47, bottom: 34, left: 0, right: 0 };
/** The phone with the on-screen keyboard up: the box opens at the phone's size, then the visible height drops to this. */
const DB_KEYBOARD = { tag: "phone-kbd", size: PHONE, keyboard: { width: 390, height: 500 } };
const DB_SIZES = [["phone", PHONE], ["1440", { width: 1440, height: 900 }], ["1920", { width: 1920, height: 1080 }], ["2560", { width: 2560, height: 1440 }]];
async function dictationBoxesShots({ shoot, call, seeded, home }) {
  const marks = {};
  const vis = l => l.filter({ visible: true }).first();
  /** The mic of the box holding `field`: the nearest [data-dictate] around it. */
  /** The box's mic: the visible mic nearest to its field (each box has its own; a page can draw several). */
  const micOf = async (page, field) => {
    await field.waitFor({ timeout: 30_000 }); await field.evaluate(el => el.scrollIntoView({ block: "center" }));
    // A pick's note shows its mic once it has the caret (a quiet line until then).
    await field.focus(); await page.waitForTimeout(300);
    const f = await field.boundingBox();
    const mics = page.locator("[data-dictate] [role=button]").filter({ visible: true });
    let best = 0, bestD = Infinity;
    for (let i = 0, n = await mics.count(); i < n; i++) {
      const b = await mics.nth(i).boundingBox(); if (!b || !f) continue;
      const dx = Math.max(f.x - (b.x + b.width), 0, b.x - (f.x + f.width)), dy = Math.max(f.y - (b.y + b.height), 0, b.y - (f.y + f.height));
      if (dx + dy < bestD) { bestD = dx + dy; best = i; }
    }
    if (bestD > 80) throw new Error(`no mic beside the box (nearest ${Math.round(bestD)} px away)`);
    return mics.nth(best);
  };
  const bar = page => page.locator('[aria-live="polite"]').filter({ hasText: /Retry twice|Couldn't transcribe/ }).filter({ visible: true }).last();
  /** Start the mic, wait for the live words and two seconds on the clock; for failed, press Done and wait for Retry. */
  const record = async (page, mic, state, real = false) => {
    DB_ENGINE.mode = state;
    await mic.scrollIntoViewIfNeeded();
    await mic.click();
    await bar(page).getByText(DB_SAID).waitFor({ timeout: 30_000 });
    await bar(page).getByText(/^0:0[2-9]$/).waitFor({ timeout: 30_000 });
    if (state === "failed") {
      await bar(page).getByRole("button", { name: "Done: stop and put the text in" }).click();
      await bar(page).getByText("Couldn't transcribe. Your recording is saved.").waitFor({ timeout: 30_000 });
    }
    // The box and its bar in the middle of the frame, not on its edge.
    // (Not for a "real" tap: there the app decides what stays in view.)
    if (!real) await bar(page).evaluate(el => el.scrollIntoView({ block: "center" }));
    // The shot keeps the box's focus as a person's tap leaves it (the shoot helper blurs by default).
    page.keepPointer = true; page.keepFocus = true; await page.mouse.move(1, 1);
  };
  /** The boxes to mark: the mic and the bar (css px; scaled to the image's pixels by the device scale). */
  const mark = async (page, name, mic) => {
    const dpr = await page.evaluate(() => devicePixelRatio);
    const boxes = [];
    for (const l of [mic, bar(page)]) { const b = await l.boundingBox().catch(() => null); if (b) boxes.push([b.x, b.y, b.width, b.height].map(v => Math.round(v * dpr))); }
    marks[name] = boxes;
  };
  /**
   * Phone checks (a phone in the hand): the notch and home-bar insets emulated (DB_SAFE), then nothing to press may
   * sit under them, and the mic and the bar's buttons are at least 44 px. Problems go in dictation-boxes-checks.json.
   */
  const safeArea = async page => {
    try { const cdp = await page.context().newCDPSession(page); await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: DB_SAFE }); return true; }
    catch (error) { log(`dictation-boxes: no safe-area emulation (${error.message})`); return false; }
  };
  const phoneChecks = async (page, mic, safe, keyboard, field) => {
    const { height } = page.viewportSize(); const found = [];
    const fb = field && await field.boundingBox().catch(() => null);
    if (field && (!fb || fb.width < 80)) found.push(`input is ${fb ? Math.round(fb.width) : 0} px wide`);
    // The bar is on top of nothing and nothing is on top of it: sample points inside it, and the centers of the
    // pressable things it overlaps.
    const overlap = await bar(page).evaluate(barEl => {
      const r = barEl.getBoundingClientRect(), out = [];
      for (const fx of [0.05, 0.5, 0.95]) for (const fy of [0.1, 0.5, 0.9]) {
        const hit = document.elementFromPoint(r.left + r.width * fx, r.top + r.height * fy);
        if (hit && !barEl.contains(hit) && !hit.contains(barEl)) out.push(`something over the bar at ${Math.round(fx * 100)}%,${Math.round(fy * 100)}%: ${(hit.getAttribute("aria-label") || hit.textContent || hit.tagName).trim().slice(0, 40)}`);
      }
      for (const el of document.querySelectorAll("[role=button], button, input, textarea, [role=radio]")) {
        if (barEl.contains(el) || el.contains(barEl)) continue;
        const b = el.getBoundingClientRect(); if (!b.width || b.right < r.left || b.left > r.right || b.bottom < r.top || b.top > r.bottom) continue;
        const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
        if (hit && barEl.contains(hit)) out.push(`the bar covers ${(el.getAttribute("aria-label") || el.textContent || el.tagName).trim().slice(0, 40)}`);
      }
      return out;
    }).catch(() => []);
    found.push(...overlap);
    const presses = [mic, ...await bar(page).locator('[role=button], button').filter({ visible: true }).all()];
    for (const l of presses) {
      const b = await l.boundingBox().catch(() => null); if (!b) continue;
      const what = (await l.getAttribute("aria-label").catch(() => null)) ?? (await l.innerText().catch(() => "")).trim() ?? "?";
      // The field's mic is drawn at 36 with hitSlop 4 all round: its touch target is the drawn box + 8.
      if (Math.min(b.width, b.height) + (l === mic ? 8 : 0) < 44) found.push(`target ${JSON.stringify(what)} is ${Math.round(b.width)}x${Math.round(b.height)} (< 44)`);
      // Nothing drawn over it: a trial click runs Playwright's hit test without pressing.
      if (l !== mic && !await l.click({ trial: true, timeout: 3000 }).then(() => true, () => false)) found.push(`target ${JSON.stringify(what)} can't be clicked (something covers it)`);
    }
    if (safe) {
      // Under an on-screen keyboard the home bar is behind the keyboard: only the notch counts.
      const top = DB_SAFE.top, bottom = height - (keyboard ? 0 : DB_SAFE.bottom);
      const under = await page.evaluate(([top, bottom]) => [...document.querySelectorAll('[role=button], button, input, textarea, [role=textbox], a[href], [role=radio], [role=tab]')]
        .map(el => ({ el, b: el.getBoundingClientRect() })).filter(({ el, b }) => b.width && b.height && getComputedStyle(el).visibility !== "hidden" && b.bottom > 0 && b.top < innerHeight && (b.top < top || b.bottom > bottom))
        // Only what the finger reaches: an element behind a sheet's backdrop (or anything else on top) isn't pressable there.
        .filter(({ el, b }) => { const x = Math.min(Math.max(b.left + b.width / 2, 0), innerWidth - 1), y = b.top < top ? Math.max(b.top, 0) + 1 : Math.min(b.bottom, innerHeight) - 1; const hit = document.elementFromPoint(x, y); return !!hit && (el === hit || el.contains(hit)); })
        // A sheet's backdrop covers the whole screen by design: pressing it under the notch just closes the sheet.
        .filter(({ el, b }) => !(b.top <= 0 && b.bottom >= innerHeight && b.width >= innerWidth))
        .map(({ el, b }) => `${(el.getAttribute("aria-label") || el.textContent || el.tagName).trim().slice(0, 40)} @${Math.round(b.top)}-${Math.round(b.bottom)}`), [top, bottom]);
      for (const u of under) found.push(`under the safe area: ${u}`);
    } else found.push("safe areas not emulated");
    return found;
  };
  const checks = {};
  const run = async (key, surfaces) => {
    for (const s of surfaces) for (const state of ["live", "failed"]) for (const theme of ["light", "dark"]) {
      const name = `db-${key}-${state === "live" ? "recording" : "failed"}-${s.tag}-${theme}`;
      const phone = s.size.width < 768;
      await shoot(name, s.size, theme, async page => {
        const safe = phone && await safeArea(page);
        const field = await s.open(page);
        const mic = await micOf(page, field);
        // The on-screen keyboard is up while the box has the caret: the visible height shrinks to the keyboard's top.
        if (s.keyboard) { await page.setViewportSize(s.keyboard); await field.focus().catch(() => undefined); await page.waitForTimeout(300); }
        await record(page, mic, state, !!s.keyboard);
        // The keyboard stays up only while something editable has focus: if the mic put it away, the screen gets its
        // height back (and the shot says so).
        let kb = null;
        if (s.keyboard) {
          const editing = await page.evaluate(() => { const a = document.activeElement; return !!a && (a.tagName === "INPUT" || a.tagName === "TEXTAREA" || a.isContentEditable); });
          if (!editing) { await page.setViewportSize(s.size); await page.waitForTimeout(400); }
          kb = editing ? "info: keyboard stayed up (an editable field kept focus)" : "info: keyboard went away when the mic started";
        }
        await mark(page, `follow-up-${name}`, mic);
        // A blur mid-recording (a tap elsewhere, the keyboard going down): the box must keep its bar and words.
        if (s.blur) { await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur()); await page.waitForTimeout(400); }
        const found = phone ? await phoneChecks(page, mic, safe, !!s.keyboard, field) : [];
        // How far in the bar sits from the field's left edge, and where the field's words start.
        const fb = await field.boundingBox().catch(() => null), bb = await bar(page).boundingBox().catch(() => null);
        const pad = await field.evaluate(el => parseFloat(getComputedStyle(el).paddingLeft) || 0).catch(() => 0);
        if (fb && bb) found.push(`info: bar starts ${Math.round(bb.x - fb.x)} px in from the field's edge; the field's words start ${Math.round(pad)} px in`);
        if (kb) found.push(kb);
        const fv = await field.boundingBox().catch(() => null), vh = page.viewportSize().height;
        if (s.keyboard && (!fv || fv.y + fv.height < 0 || fv.y > vh)) found.push("the field is out of view");
        checks[`follow-up-${name}`] = found;
      }, { noWide: true, scale: s.size.width >= 1920 ? 1 : 2 });
    }
  };
  // --db-probe <dir>: for fixing a drive. Each <name>.mjs dropped in <dir> (default export: async ({ page, ...helpers }) =>
  // a field locator or nothing) runs as a shot named db-probe-<name>; <name>.out says ok or why not. Runs until killed.
  if (argv.includes("--db-probe")) {
    const dir = resolve(arg("--db-probe"));
    const helpers = { vis, micOf, record, mark, openChat, openHome, openHomeRow, openCatchUp, openSettingsAt, QB_STATES, NEEDS_YOU_STATES, RO_STATES, WORKSPACES, pick, DB_ENGINE, ORIGIN, SERVER_ID, call };
    log(`dictation-boxes: probing ${dir}`);
    for (;;) {
      for (const f of (await fs.readdir(dir)).filter(f => f.endsWith(".mjs"))) {
        const name = f.slice(0, -4), src = join(dir, f), done = join(dir, `${name}.out`);
        const code = await fs.readFile(src, "utf8"); await fs.rename(src, `${src}.ran`);
        const mod = await import(`data:text/javascript;base64,${Buffer.from(code).toString("base64")}`);
        let result = "ok";
        try {
          await shoot(`db-probe-${name}`, mod.size ?? { width: 1440, height: 900 }, mod.theme ?? "light", async page => {
            try {
              const field = await mod.default({ page, ...helpers });
              if (field && mod.state) { const mic = await micOf(page, field); await record(page, mic, mod.state); }
            } catch (error) { result = `drive: ${error.message}`; throw error; }
          }, { noWide: true });
          if (failures.at(-1) === `db-probe-${name}` && result === "ok") result = "FAILED (see the log and the -failed.png)";
        } catch (error) { result = `error: ${error.message}`; }
        await fs.writeFile(done, result);
      }
      await new Promise(r => setTimeout(r, 1000));
    }
  }
  /** Every size: phone, 1440, 1920, 2560, from one opener that takes the size. */
  const sized = (open, extra = []) => [...DB_SIZES.map(([tag, size]) => ({ tag, size, open: page => open(page, size) })), ...extra];

  // ---- question-block's seed: a question with options (Something else, a pick's note), the reply box. ----
  if (only.includes("question-block")) {
    const long = QB_STATES[0];
    const view = (page, place) => vis(page.locator(`[data-testid="follow-up-view-${place}"]`));
    const tab = async (page, size) => {
      await page.setViewportSize({ width: Math.max(1440, size.width), height: size.width < 768 ? 900 : size.height }); await openChat(page, long.title, long.prompt);
      await page.getByRole("button", { name: "Follow-up", exact: true }).last().click();
      const v = view(page, "tab"); await v.waitFor({ timeout: 60_000 });
      await vis(v.getByRole("radiogroup", { name: /Options for Q1/ })).waitFor({ timeout: 60_000 });
      if (size.width < 768) await page.setViewportSize(size);
      return view(page, "tab");
    };
    const panel = async page => {
      await page.setViewportSize({ width: 1440, height: 1100 }); await openChat(page, long.title, long.prompt);
      await page.keyboard.press("Control+k"); await page.keyboard.type("Follow-up: open in the side panel");
      await page.getByText("Follow-up: open in the side panel").first().waitFor(); await page.keyboard.press("Enter");
      const v = view(page, "panel"); await v.waitFor({ timeout: 60_000 }); await vis(v.getByRole("radiogroup", { name: /Options for Q1/ })).waitFor({ timeout: 60_000 });
      return v;
    };
    const other = async v => { await vis(v.getByRole("radio", { name: /^Something else/ })).click(); return vis(v.getByLabel(/^Your answer to Q1/)); };
    const note = async v => {
      await vis(v.getByRole("radio", { name: /^B\. Retry with backoff/ })).click();
      const add = v.getByRole("button", { name: /^Add a note for the agent about Q1/ }).filter({ visible: true });
      if (await add.count()) await add.first().click();
      return vis(v.getByPlaceholder(/^Add a note/));
    };
    const PANEL = { tag: "panel", size: { width: 1440, height: 1100 } };
    await run("question-answer", sized(async (page, size) => other(await tab(page, size)), [{ ...PANEL, open: async page => other(await panel(page)) }]));
    await run("question-note", sized(async (page, size) => note(await tab(page, size)), [{ ...PANEL, open: async page => note(await panel(page)) },
      { tag: "phone-blur", size: PHONE, blur: true, open: async page => note(await tab(page, PHONE)) }]));
    // The side panel starts with the Chat section folded; the reply box is in it.
    const reply = async v => {
      const fold = v.getByRole("button", { name: /^Chat(, .*)?$/ }).filter({ visible: true });
      if (await fold.count() && await fold.first().getAttribute("aria-expanded") === "false") await fold.first().click();
      return vis(v.getByLabel(/^Reply to /));
    };
    await run("reply-box", sized(async (page, size) => await reply(await tab(page, size)), [{ ...PANEL, open: async page => await reply(await panel(page)) },
      { ...DB_KEYBOARD, open: async page => await reply(await tab(page, PHONE)) }]));
  }

  // ---- more-context's seed (Needs you's states): Catch up's note. ----
  if (only.includes("more-context")) {
    await run("catch-up-note", sized(async (page, size) => {
      await openHome(page); if (size.width !== 1440) await page.setViewportSize(size);
      await openCatchUp(page);
      return vis(page.getByLabel("Tell the agent something"));
    }));
  }

  // ---- more-context's seed: More context's ask, on a question card (the panel, Home's pane). ----
  if (only.includes("more-context")) {
    const lone = pick("ny-lone");
    const ask = async page => { await vis(page.getByRole("button", { name: "More context on Q1" })).click(); return vis(page.getByLabel("What do you want to know?")); };
    // Home on a phone doesn't open the sheet in this harness (moreContextShots), so the phone frame is the panel narrowed.
    const home = async (page, size) => {
      if (size.width < 768) { await openChat(page, lone.title, lone.prompt); await page.getByRole("button", { name: "Follow-up", exact: true }).last().click(); await page.setViewportSize(size); await vis(page.getByText("Missing keys")).waitFor(); return ask(page); }
      await openHome(page); if (size.width !== 1440) await page.setViewportSize(size); await openHomeRow(page, lone.title); await vis(page.getByText("Missing keys")).waitFor(); return ask(page);
    };
    await run("more-context", sized(home, [{ tag: "panel", size: { width: 1440, height: 1000 }, open: async page => {
      await page.setViewportSize({ width: 1440, height: 1000 }); await openChat(page, lone.title, lone.prompt);
      await page.getByRole("button", { name: "Follow-up", exact: true }).last().click();
      const v = vis(page.locator('[data-testid="follow-up-view-tab"]')); await v.waitFor({ timeout: 60_000 });
      await vis(v.getByRole("button", { name: "More context on Q1" })).click();
      const f = vis(v.getByLabel("What do you want to know?")); await f.waitFor({ timeout: 30_000 }); return f;
    } }]));
  }

  // ---- not-needed's seed: a task's "not needed" reason, from the panel's Agent's tasks. ----
  if (only.includes("not-needed")) {
    const spec = NEEDS_YOU_STATES.find(w => w.key === "ny-tasks");
    const TASK = "Watch the next nightly usage roll-up";
    await run("task-reason", sized(async (page, size) => {
      await page.setViewportSize({ width: Math.max(1440, size.width), height: Math.max(1300, size.height) });
      await openChat(page, spec.title, spec.prompt);
      await page.getByRole("button", { name: "Follow-up", exact: true }).last().click();
      const fold = page.getByRole("button", { name: /^Agent's tasks, / }).filter({ visible: true }).last();
      await fold.waitFor({ timeout: 60_000 });
      if (size.width < 768 || size.height < 1300) await page.setViewportSize(size);
      if ((await fold.getAttribute("aria-expanded")) !== "true") await fold.click();
      const row = vis(page.getByRole("button", { name: new RegExp(`^Task: ${TASK}`) })); await row.waitFor({ timeout: 30_000 }); await row.click();
      const link = vis(page.getByText("Not needed…")); await link.scrollIntoViewIfNeeded(); await link.click();
      return page.getByLabel(`Why ${TASK} isn't needed`).filter({ visible: true }).last();
    }));
  }

  // ---- pick-notes' seed: the brief card in the chat (Something else's answer, a pick's note, Reply). ----
  if (only.includes("pick-notes")) {
    const s = pick("pn-one");
    const card = async (page, size) => {
      await page.setViewportSize({ width: Math.max(1440, size.width), height: Math.max(1100, size.height) }); await openChat(page, s.title, s.prompt);
      if (size.width < 768 || size.height < 1100) await page.setViewportSize(size);
      await vis(page.getByText("Which encoding should the export use?")).waitFor();
    };
    await run("brief-answer", sized(async (page, size) => { await card(page, size); await vis(page.getByRole("radio", { name: /^Something else/ })).click(); return vis(page.getByLabel(/^Your answer.*required$/)); }));
    await run("brief-note", sized(async (page, size) => {
      await card(page, size); await vis(page.getByRole("radio", { name: /^A\. UTF-8/ })).click();
      const add = page.getByRole("button", { name: /^Add (a )?note/ }).filter({ visible: true }); if (await add.count()) await add.first().click();
      return vis(page.getByLabel(/^Note for the agent/));
    }));
  }

  // ---- replied-open's seed: the Action card's own Reply in the chat (invariant 280). ----
  if (only.includes("replied-open")) {
    const ra = RO_STATES[2];
    await run("brief-reply", sized(async (page, size) => {
      await page.setViewportSize({ width: Math.max(1440, size.width), height: Math.max(1100, size.height) });
      await openChat(page, ra.title, ra.prompt); await vis(page.getByText("Fixing the footer typo", { exact: false })).waitFor();
      if (size.width < 768 || size.height < 1100) await page.setViewportSize(size);
      await vis(page.getByText("Paste the new staging signing key", { exact: false })).evaluate(el => el.scrollIntoView({ block: "center" }));
      await vis(page.getByRole("button", { name: "Reply to this card" })).click();
      return vis(page.getByLabel("Your reply to this card"));
    }));
  }

  // ---- overseer-panel's seed: the Assistant's box (Home's pane with nothing selected) and Home's Ask. ----
  if (only.includes("overseer-panel")) {
    await call("follow.overseer-start", {});
    await run("assistant-box", sized(async (page, size) => {
      await openHome(page); if (size.width !== 1440) await page.setViewportSize(size);
      if (size.width < 768) await vis(page.getByRole("button", { name: /^Assistant/ })).click();
      return vis(page.getByLabel(/^Reply to (the )?Assistant/));
    }));
    const homeAsk = async (page, size) => {
      await openHome(page); if (size.width !== 1440) await page.setViewportSize(size);
      const f = vis(page.getByPlaceholder(/ask the Assistant|Search or ask|^Search/i)); await f.waitFor({ timeout: 30_000 });
      return f;
    };
    // A phone's Home ask at rest and with the caret: its words have room, its buttons are 44.
    for (const state of ["idle", "focused"]) for (const theme of ["light", "dark"]) {
      const name = `db-home-ask-${state}-phone-${theme}`;
      await shoot(name, PHONE, theme, async page => {
        const safe = await safeArea(page);
        const f = await homeAsk(page, PHONE);
        // Focused the way a finger does it: a tap on the field (focus() on a clipped input may not take).
        if (state === "focused") { await f.click(); await page.waitForTimeout(400); }
        page.keepPointer = true; page.keepFocus = true; await page.mouse.move(1, 1);
        const found = [];
        const b = await f.boundingBox(); const dpr = await page.evaluate(() => devicePixelRatio);
        if (!b || b.width < 80) found.push(`input is ${b ? Math.round(b.width) : 0} px wide`);
        const ph = await f.evaluate(el => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el, "::placeholder"); return el.placeholder && !el.value && r.width > 40 ? cs.color : null; });
        if (state === "idle" && !ph) found.push("placeholder not visible");
        if (state === "focused") {
          if (!await f.evaluate(el => el === document.activeElement)) found.push("the tap didn't focus the input");
          if (!await page.locator("[data-dictate]").filter({ visible: true }).count()) found.push("no mic once focused");
          const disp = page.getByRole("button", { name: /^Dispatch( \(.+\))?$/ }).filter({ visible: true });
          if (await disp.count()) found.push("the icon buttons still show once focused");
          const pill = await f.evaluate(el => { for (let n = el.parentElement; n; n = n.parentElement) { const cs = getComputedStyle(n); if (parseFloat(cs.borderLeftWidth) > 0) { const r = n.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.right)]; } } return null; });
          if (pill) found.push(`info: the pill runs x ${pill[0]}..${pill[1]} of ${page.viewportSize().width}`);
          if (b && b.width < 180) found.push(`focused input only ${Math.round(b.width)} px wide (doesn't take the row)`);
        }
        const row = f.locator("xpath=ancestor::*[.//button or .//*[@role='button']][1]");
        for (const btn of await row.locator("[role=button], button").filter({ visible: true }).all()) {
          const r = await btn.boundingBox(); if (!r) continue;
          const what = (await btn.getAttribute("aria-label")) ?? "?";
          const slop = (await btn.evaluate(el => !!el.closest("[data-dictate]"))) ? 8 : 0;
          if (Math.min(r.width, r.height) + slop < 44) found.push(`target ${JSON.stringify(what)} is ${Math.round(r.width)}x${Math.round(r.height)} (< 44)`);
        }
        if (!safe) found.push("safe areas not emulated");
        checks[`follow-up-${name}`] = found;
        marks[`follow-up-${name}`] = b ? [[b.x, b.y, b.width, b.height].map(v => Math.round(v * dpr))] : [];
      }, { noWide: true, scale: 2 });
    }
    await run("home-ask", sized(homeAsk));
  }

  // ---- new's seed: Dispatch's field and its note. ----
  if (only.includes("new")) {
    const dialog = page => vis(page.locator('[role="dialog"][aria-label="Dispatch"]'));
    const open = async (page, size) => {
      await openHome(page); if (size.width < 768) await page.setViewportSize(size); else if (size.width !== 1440) await page.setViewportSize(size);
      await vis(page.getByRole("button", { name: /^Dispatch( \(.+\))?$/ })).click(); await dialog(page).waitFor();
      return vis(dialog(page).getByRole("textbox", { name: "Task" }));
    };
    await run("dispatch", sized(open, [{ ...DB_KEYBOARD, open: page => open(page, PHONE) }]));
    await run("dispatch-note", sized(async (page, size) => {
      const f = await open(page, size); await f.fill("Add a retry limit to card checkout"); await page.waitForTimeout(300);
      if (size.width < 768) await vis(dialog(page).getByRole("button", { name: /^Start from your words/ })).click();
      // The "Which project?" chips: the chip's text is the project's name (its accessible name says more).
      const app = dialog(page).getByText("app", { exact: true }).filter({ visible: true });
      if (await app.count()) await app.first().click();
      await vis(dialog(page).getByRole("button", { name: "Add a note for the agent" })).click();
      return vis(dialog(page).getByLabel("Note for the agent"));
    }));
  }

  // ---- prs-review's seed: a comment on #2210's description. ----
  if (only.includes("prs-review")) {
    const url = (params = {}) => `${ORIGIN.replace(/\/$/, "")}/h/${SERVER_ID}/plugin/follow-up/surface/prs?${new URLSearchParams({ ...Object.fromEntries(Object.entries(params).map(([k, v]) => [`param.${k}`, v])), "param.n": String(Date.now()) })}`;
    await run("pr-comment", sized(async (page, size) => {
      const phone = size.width < 768;
      await page.setViewportSize(size); await openHome(page);
      if (phone) await page.goto(url({ item: "example/app#2210" }));
      else { await page.goto(url()); await vis(page.getByRole("button", { name: /Retry failed webhook deliveries with backoff/ })).click(); }
      const para = vis(page.getByText(/Ran the suite and replayed/)); await para.waitFor({ timeout: 60_000 }); await para.scrollIntoViewIfNeeded();
      if (phone) {
        const b = await para.boundingBox(); await page.mouse.move(b.x + 20, b.y + 8); await page.mouse.down(); await page.waitForTimeout(700); await page.mouse.up(); await page.waitForTimeout(300);
        await vis(page.getByRole("button", { name: "Comment on this" })).click();
      } else {
        await para.evaluate(el => { const n = [...el.childNodes].find(x => x.nodeType === 3) ?? el.firstChild; const r = document.createRange(); r.setStart(n, 0); r.setEnd(n, Math.min(24, n.textContent.length)); const s = getSelection(); s.removeAllRanges(); s.addRange(r); document.dispatchEvent(new Event("selectionchange")); });
        await page.waitForTimeout(400); await vis(page.getByRole("button", { name: /^Comment(?![… ])/ })).click();
      }
      return vis(page.getByRole("textbox", { name: "Your comment" }));
    }));
  }

  // ---- prs' seed: a reply on #2201's review thread. ----
  if (only.includes("prs")) {
    const url = (params = {}) => `${ORIGIN.replace(/\/$/, "")}/h/${SERVER_ID}/plugin/follow-up/surface/prs?${new URLSearchParams({ ...Object.fromEntries(Object.entries(params).map(([k, v]) => [`param.${k}`, v])), "param.n": String(Date.now()) })}`;
    await run("pr-thread-reply", sized(async (page, size) => {
      const phone = size.width < 768;
      await openHome(page); await page.setViewportSize(size);
      if (phone) { await page.goto(url({ item: "example/app#2201" })); await vis(page.getByText("A short change. See the commits for details.")).waitFor({ timeout: 60_000 }); }
      else { await page.goto(url()); await vis(page.getByRole("button", { name: /Move the audit log writes off the request path/ })).click(); }
      const convo = vis(page.getByTestId("follow-up-pr-conversation")); await convo.waitFor({ timeout: 60_000 });
      await vis(page.getByRole("button", { name: "Reply", exact: true })).click();
      return vis(page.getByLabel(/^Reply on /));
    }));
  }

  // ---- the default seed, with question-block (Billing retries): Report an issue from the panel's ⋯. ----
  if (only.includes("question-block")) {
    const billing = WORKSPACES.find(w => w.key === "billing");
    const reportBox = async (page, size) => {
      await openChat(page, "Billing retries", billing.prompt);
      await page.getByRole("button", { name: "Follow-up", exact: true }).last().click();
      await page.getByRole("button", { name: "More actions for this workspace" }).first().click();
      await vis(page.getByRole("menuitem", { name: "Report an issue…" })).click();
      await page.getByText("About Billing retries", { exact: true }).last().waitFor();
      if (size.width !== 1440) await page.setViewportSize(size);
      return page.getByLabel("Describe it").filter({ visible: true }).last();
    };
    await run("report-issue", sized(reportBox, [{ ...DB_KEYBOARD, open: page => reportBox(page, PHONE) }]));
  }

  // ---- compass-readers' seed: Compass's reading notes (Settings → Compass). ----
  if (only.includes("compass-readers")) {
    await run("compass-notes", sized(async (page, size) => {
      await page.setViewportSize(size); await openSettingsAt(page, "brief", size);
      const f = page.getByLabel("How to read your sources").filter({ visible: true }).last(); await f.waitFor({ timeout: 30_000 });
      await f.evaluate(e => e.scrollIntoView({ block: "center" }));
      return f;
    }));
  }

  // One file across the seed runs: each run adds its shots' marks.
  const file = join(out, "dictation-boxes.json");
  const before = existsSync(file) ? JSON.parse(await fs.readFile(file, "utf8")) : {};
  await fs.writeFile(file, JSON.stringify({ ...before, ...marks }, null, 1));
  const checkFile = join(out, "dictation-boxes-checks.json");
  const had = existsSync(checkFile) ? JSON.parse(await fs.readFile(checkFile, "utf8")) : {};
  await fs.writeFile(checkFile, JSON.stringify({ ...had, ...checks }, null, 1));
}

/**
 * person-part (a-person-part-leaves-with-its-task): Ledger migrations' Needs you on Home, desktop light and 390 dark, in
 * three states. Run on main and on a fix to compare: the shots wait only for the row, so each shows what its build draws.
 * a. stale: the agent answered both conflict repairs in_progress with a part for a person; then both conflicts were
 *    resolved on GitHub. Nothing should wait on a person any more.
 * b. mistake: #280 conflicts again (new work); the agent's answer names a part that isn't a person's at all.
 * c. taken-back: the agent restates its in_progress answer with waitingOn "" (refused before the fix: logged).
 */
/**
 * task-ask (a-task-ask-is-always-answerable): Staging sign-in's Needs you on Home (1440 light, 390 dark) and in the side
 * panel (1440 dark) after a blocked task with an ask and no card is written into state.json while the plugin is off, as
 * a release before the card path left it, in a dormant workspace. The shots wait only for the task's words, so each
 * build shows what it draws.
 */
async function taskAskShots({ shoot, seeded, call, home, whileDown }) {
  const w = seeded.workspaces.find(x => x.key === "ta-staging");
  const spec = TASK_ASK_STATES[0];
  const ASK_WORDS = "Log in to the staging dashboard with the new sign-in and tap Done when it works.";
  const stateFile = join(home, "plugin-data", "follow-up", "state.json");
  await whileDown(async () => {
    const saved = JSON.parse(await fs.readFile(stateFile, "utf8"));
    const stored = saved.workspaces.find(x => x.id === w.workspaceId);
    stored.dormant = true;
    saved.activeWindowDays = 1;
    stored.obligations.push({ id: "shots-staging-login", title: "Check the staging sign-in", status: "blocked", afterPrs: [], evidence: "Deployed the new sign-in to staging.",
      ask: ASK_WORDS, enable_follow_up: false, revision: 2, blockedAt: new Date(at(spec.minute + 5)).toISOString() });
    await fs.writeFile(stateFile, JSON.stringify(saved));
  });
  await until("Follow-up back with the stored task", async () => {
    try { return !!(await call("follow.list", {})).workspaces.find(x => x.id === w.workspaceId)?.obligations?.some(o => o.id === "shots-staging-login"); }
    catch { return false; }
  }, { tries: 600, every: 500 });
  const after = (await call("follow.list", {})).workspaces.find(x => x.id === w.workspaceId);
  log(`task-ask: dormant=${!!after.dormant} cards=${JSON.stringify(after.questions.filter(q => q.taskId === "shots-staging-login").map(q => ({ id: q.id, options: q.options.map(o => o.label) })))}`);
  await new Promise(r => setTimeout(r, 45_000));
  const later = (await call("follow.list", {})).workspaces.find(x => x.id === w.workspaceId);
  log(`task-ask after 45 s: dormant=${!!later.dormant} cards=${later.questions.filter(q => q.taskId === "shots-staging-login").length}`);
  const seen = async page => {
    await page.getByText("staging dashboard", { exact: false }).filter({ visible: true }).first().waitFor({ timeout: 90000 });
    await page.waitForTimeout(1500);
    if (await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)) throw new Error("task-ask scrolls sideways");
  };
  const homeShot = phone => async page => {
    await openHome(page);
    if (phone) await page.setViewportSize(PHONE);
    await openHomeRow(page, spec.title);
    await seen(page);
  };
  await shoot("ta-home-light", DESKTOP, "light", homeShot(false));
  await shoot("ta-home-dark", DESKTOP, "dark", homeShot(false));
  await shoot("ta-home-phone-light", PHONE, "light", homeShot(true));
  await shoot("ta-home-phone-dark", PHONE, "dark", homeShot(true));
  await shoot("ta-panel-dark", { ...DESKTOP, height: 1000 }, "dark", async page => {
    await openChat(page, spec.title, spec.prompt);
    await page.keyboard.press("Control+k"); await page.keyboard.type("Follow-up: open in the side panel");
    await page.getByText("Follow-up: open in the side panel").first().waitFor(); await page.keyboard.press("Enter");
    await seen(page);
  });
}
/**
 * cards only (what an agent shows the developer, docs/cards.md): two workspaces. "Checkout redesign" (idle agent) holds
 * the seven use cases of the design and a card at every limit; a question points at its renders card. "Browser matrix
 * run" holds a running turn, so its matrix reads live. All data fictional; images are drawn here (fictional renders).
 */
const CARD_STATES = [
  { key: "cards-checkout", project: "app", title: "Checkout redesign", minute: 196, prompt: "APP-230: redesign checkout and show me the evidence as you go.",
    steps: [rpc("follow.enroll", { goal: "APP-230 Checkout redesign" }), bash("pnpm test checkout", "pass 212"), msg("The renders, the benchmark, the matrix and the findings are in the view.")] },
  { key: "cards-live", project: "app", title: "Browser matrix run", minute: 197, prompt: "APP-231: run the browser matrix for the new checkout.",
    steps: [rpc("follow.enroll", { goal: "APP-231 Browser matrix for checkout" }), think("Running the matrix one browser at a time."), tool("Bash", { type: "shell", command: "pnpm e2e --project=matrix" }, "running"), { hold: true }], waitFor: "running" },
];

/** A PNG of `width` x `height` from filled rectangles (no dependencies): a fictional screenshot. */
async function drawPng(width, height, rects, bg) {
  const { deflateSync } = await import("node:zlib");
  const row = 1 + width * 3; const raw = Buffer.alloc(row * height);
  const fill = (x0, y0, w, h, [r, g, b]) => { for (let y = Math.max(0, y0); y < Math.min(height, y0 + h); y++) for (let x = Math.max(0, x0); x < Math.min(width, x0 + w); x++) { const o = y * row + 1 + x * 3; raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; } };
  fill(0, 0, width, height, bg);
  for (const [x, y, w, h, color] of rects) fill(Math.round(x), Math.round(y), Math.round(w), Math.round(h), color);
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = buf => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
const PALETTES = { old: { bg: [246, 244, 239], fg: [43, 43, 43], mu: [170, 165, 155], ac: [58, 125, 92], card: [255, 255, 255] }, new: { bg: [13, 17, 23], fg: [232, 237, 243], mu: [70, 84, 100], ac: [57, 211, 160], card: [22, 29, 39] } };
/** A fictional slide: a title, a list panel and a bar chart, varied by `n`. */
const slideRects = (W, H, p, n) => {
  const u = W / 320;
  const r = [[18 * u, 18 * u, (110 + n * 7) * u, 10 * u, p.fg], [18 * u, 34 * u, 90 * u, 5 * u, p.mu], [18 * u, 54 * u, 140 * u, 108 * u, p.card], [172 * u, 54 * u, 130 * u, 108 * u, p.card]];
  for (let i = 0; i < 4; i++) r.push([28 * u, (66 + i * 23) * u, 7 * u, 7 * u, i === n % 4 ? p.ac : p.mu], [42 * u, (66 + i * 23) * u, (60 + (n * 13 + i * 17) % 50) * u, 6 * u, p.fg]);
  for (let i = 0; i < 6; i++) { const h = (20 + (n * 19 + i * 23) % 60) * u; r.push([(184 + i * 18) * u, 150 * u - h, 11 * u, h, i === 4 ? p.ac : p.mu]); }
  return r;
};
async function writeCardFixtures(dir) {
  await fs.mkdir(join(dir, "ui"), { recursive: true });
  const put = async (name, png) => fs.writeFile(join(dir, "ui", name), png);
  for (let n = 1; n <= 12; n++) {
    await put(`before-${n}.png`, await drawPng(960, 540, slideRects(960, 540, PALETTES.old, n), PALETTES.old.bg));
    await put(`after-${n}.png`, await drawPng(960, 540, slideRects(960, 540, PALETTES.new, n), PALETTES.new.bg));
  }
  // The limits: a tall phone screenshot, a wide banner, a tiny icon.
  const p = PALETTES.new;
  await put("tall.png", await drawPng(390, 2400, Array.from({ length: 30 }, (_, i) => [16, 40 + i * 78, 358, 60, i % 5 ? p.card : p.ac]), p.bg));
  await put("wide.png", await drawPng(2400, 160, Array.from({ length: 12 }, (_, i) => [20 + i * 198, 30, 170, 100, i % 3 ? p.card : p.ac]), p.bg));
  await put("tiny.png", await drawPng(24, 24, [[4, 4, 16, 16, p.ac]], p.bg));
  // A video: an MP4's first box is enough for the card's poster (it plays on desktop only when real).
  await put("demo.mp4", Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypisom"), Buffer.alloc(2048, 1)]));
  await fs.writeFile(join(dir, "ui", "load-test-report.md"), "# Load test\n\nFictional report.\n".repeat(40));
  await fs.writeFile(join(dir, "ui", "k6-results.zip"), Buffer.alloc(40_000, 7));
}

const LONG_WORD = "unbrokenidentifierthatkeepsgoingwithoutanyspaceorhyphenatall_".repeat(2);
/** A facts value at its limit (200 characters) in words: it wraps under its label, never truncates or runs past the card. */
const FACT_200 = "Held at 1,800 checkouts a minute for 20 minutes from three regions; p95 stayed under 400 ms, the coupon service saturated near 2,100 a minute, and no request failed during the ramp or the peak window.".padEnd(200, ".").slice(0, 200);
const cardSpecs = () => {
  const slides = ["Cover", "Answer in seconds", "The overview", "Repairs", "It keeps going", "Catch up"];
  const st = s => ({ state: s });
  return [
    { id: "renders", title: "README slides, dark look", blocks: [
      { type: "text", md: "All six slides redone in the dark look with made-up data. **2 and 5 changed this round**; the rest are as you saw them." },
      { type: "media", layout: "pairs", items: slides.map((s, i) => ({ src: `ui/after-${i + 1}.png`, before: `ui/before-${i + 1}.png`, label: `${i + 1} · ${s}`, ...([1, 4].includes(i) ? { caption: "changed" } : {}) })) },
      { type: "media", items: [{ src: "ui/demo.mp4", label: "Demo video", caption: "recorded before slide 5's second task" }] }] },
    { id: "queue", title: "Email sends: three ways to queue them", blocks: [
      { type: "table", columns: ["", "A · Postgres table", "B · Redis stream", "C · Managed queue"], recommend: 1,
        rows: [["Monthly cost", "$0", "$18", "$40–60"], ["Send delay, p95", "4 s", "0.3 s", "1 s"], ["New things to run", "none", "Redis", "an account"], ["Retries", "we write them", "we write them", "built in"], ["Work", "1 day", "2 days", "1 day"]] },
      { type: "text", md: "Costs at today's 40k sends a day. A is enough until about 500k a day." }] },
    { id: "perf", title: "Checkout API latency, before and after the cache", blocks: [
      { type: "chart", kind: "bars", labels: ["p50", "p95", "p99"], series: [{ name: "Before (main)", values: [182, 640, 1310] }, { name: "After (#412)", values: [96, 301, 512] }], unit: "ms", better: "lower" },
      { type: "table", columns: ["Endpoint", "Before p95", "After p95", "Change"], rows: [["POST /checkout", "640 ms", "301 ms", { value: "−53%", tone: "good" }], ["GET /cart", "210 ms", "118 ms", { value: "−44%", tone: "good" }], ["POST /coupon", "95 ms", "102 ms", { value: "+7%", tone: "bad" }]] },
      { type: "files", items: [{ url: "https://example.com/acme/flame-after", label: "Flame graph, after", note: "Interactive page" }] }] },
    { id: "matrix", title: "Browser and OS matrix for the new checkout", blocks: [
      { type: "table", columns: ["", "Chrome", "Firefox", "Safari", "Edge"], rows: [["macOS 15", st("done"), st("done"), st("done"), st("done")], ["Windows 11", st("done"), st("done"), st("skipped"), st("done")], ["Ubuntu 24", st("done"), st("failed"), st("skipped"), st("running")], ["iOS 18", st("skipped"), st("skipped"), st("running"), st("skipped")], ["Android 15", st("running"), st("todo"), st("skipped"), st("todo")], ["iPadOS 18", st("skipped"), st("skipped"), st("todo"), st("skipped")]] },
      { type: "text", md: "Firefox on Ubuntu: the coupon field loses focus after the first key. Looking at it now." }] },
    { id: "migrate", title: "Moving invoices to the new schema", blocks: [
      { type: "list", items: [{ state: "done", text: "Snapshot the invoices table", at: "09:02" }, { state: "done", text: "Dual-write on", detail: "Both schemas get every new invoice", at: "09:10" }, { state: "running", text: "Backfill old rows", detail: "812,400 of 1,204,000 · 2,100 rows a second · 0 errors" }, { state: "todo", text: "Compare both schemas on 10k random rows" }, { state: "todo", text: "Switch reads, then stop dual-write", detail: "Waits for you: Q1" }] },
      { type: "chart", kind: "line", labels: ["09:10", "09:20", "09:30", "09:40", "09:50", "10:00", "10:10", "10:20", "10:30", "10:40", "10:50", "11:00", "now"], series: [{ name: "Rows moved", values: [0, 40, 95, 160, 230, 300, 380, 450, 520, 600, 680, 745, 812] }], unit: "k" }] },
    { id: "findings", title: "Why some customers were charged twice", blocks: [
      { type: "list", ranked: true, items: [
        { text: "The retry fires before the gateway's answer arrives", tag: "likely", detail: "The timeout is 8 s; the gateway answers in 9–12 s under load. 41 of 43 doubles match.", refs: ["src/charge.ts:88", "https://example.com/acme/logs/charge-doubles"] },
        { text: "No idempotency key on retries", tag: "adds to it", detail: "Each retry is a new charge to the gateway.", refs: ["src/gateway/client.ts:140"] },
        { text: "Webhook replays after deploys", tag: "rare", detail: "2 of 43 doubles, both within a minute of a deploy.", refs: ["src/webhooks/charge.ts:31"] }] },
      { type: "code", ref: "src/charge.ts:84-92", lang: "ts", mark: [88], text: "const res = await withTimeout(gateway.charge(card, amount), 8_000)\n  .catch(async (e) => {\n    if (e instanceof TimeoutError) {\n      log.warn(\"charge timed out, retrying\")\n      return gateway.charge(card, amount) // no key: a second charge\n    }\n    throw e\n  })\nreturn res" }] },
    { id: "report", title: "Load test report, Black Friday traffic", blocks: [
      { type: "text", md: ("At 3× last year's peak (1,800 checkouts a minute) the new checkout held: p95 stayed under 400 ms and nothing failed. **The coupon service is the next limit**: it saturates at about 2,100 a minute.\n\nWhat I'd do before the sale: raise the coupon service to 4 instances and cache coupon lookups for 30 s.\n\n") + "Method: k6 from three regions, a 40 minute ramp, 20 minutes at peak, then a soak. Each region ran the same script against a staging copy of checkout with production-shaped data. ".repeat(14) },
      { type: "media", items: [{ src: "ui/demo.mp4", label: "The run", caption: "sped up 10× with the live dashboard" }] },
      { type: "files", items: [{ path: "ui/load-test-report.md", label: "load-test-report.md", note: "The full report" }, { path: "ui/k6-results.zip", note: "Raw results from the three regions" }, { path: "ui/after-1.png", label: "Dashboard at peak" }, { path: "ui/gone.csv", label: "Per-minute export" }] }] },
    { id: "limits", title: `Every block at its limit, with a title long enough to wrap ${LONG_WORD}`.slice(0, 80), blocks: [
      { type: "text", md: (`${LONG_WORD} `.repeat(3) + "A paragraph that goes on. ".repeat(160)).slice(0, 4000) },
      { type: "media", layout: "pairs", items: Array.from({ length: 12 }, (_, i) => ({ src: `ui/after-${i + 1}.png`, before: `ui/before-${i + 1}.png`, label: `Pair ${i + 1} ${i === 3 ? LONG_WORD : ""}`.trim().slice(0, 80) })) },
      { type: "media", layout: "grid", items: [{ src: "ui/tall.png", label: "A tall screenshot" }, { src: "ui/wide.png", label: "A wide banner" }, { src: "ui/tiny.png", label: "A tiny icon" }, { src: "ui/missing.png", label: "Moved since" }, ...Array.from({ length: 8 }, (_, i) => ({ src: `ui/after-${i + 1}.png`, label: `Screen ${i + 1}` }))] },
      { type: "table", columns: ["Row", ...Array.from({ length: 7 }, (_, j) => `Option ${j + 1} with a longer header`)], rows: Array.from({ length: 50 }, (_, i) => [`Row ${i + 1} ${i === 2 ? LONG_WORD : ""}`.trim(), ...Array.from({ length: 7 }, (_, j) => j === 2 ? { state: ["done", "failed", "running", "todo", "skipped", "warning"][i % 6] } : j === 5 ? (i * 37.5).toFixed(1) + " ms" : `cell ${i}.${j}`)]) },
      { type: "facts", items: Array.from({ length: 12 }, (_, i) => [`Fact ${i + 1}${i === 4 ? ` ${LONG_WORD}` : ""}`.slice(0, 40), i === 2 ? LONG_WORD.repeat(2).slice(0, 200) : i === 3 ? FACT_200 : `${(i + 1) * 1234} rows`, i % 4 === 0 ? "good" : i % 4 === 1 ? "bad" : undefined].filter(Boolean)) },
      { type: "list", items: Array.from({ length: 30 }, (_, i) => ({ text: `Step ${i + 1}${i === 1 ? ` ${LONG_WORD}` : ""}`.slice(0, 300), state: ["done", "running", "failed", "warning", "todo", "skipped"][i % 6], detail: i % 3 ? undefined : "Some detail about the step.", refs: i === 1 ? [`src/${LONG_WORD}.ts:12`, "https://example.com/acme/a/very/long/path/that/keeps/going/on/and/on"] : undefined, tag: i === 0 ? "tag" : undefined, at: i % 2 ? "09:0" + (i % 10) : undefined })) },
      { type: "chart", kind: "line", labels: Array.from({ length: 60 }, (_, i) => `t${i}`), series: [{ name: "Rows", values: Array.from({ length: 60 }, (_, i) => Math.round(1000 * Math.sin(i / 8) ** 2 + i * 20)) }], unit: "rows" },
      { type: "code", ref: "src/long.ts:1-60", lang: "ts", diff: true, mark: [5], text: Array.from({ length: 60 }, (_, i) => i === 3 ? `+ const ${LONG_WORD} = ${LONG_WORD}` : i % 7 === 0 ? `- old line ${i}` : `  line ${i} of the excerpt`).join("\n") },
      { type: "files", items: Array.from({ length: 20 }, (_, i) => i === 0 ? { url: "https://example.com/acme/a/very/long/path/that/keeps/going/on/and/on/and/on/and/on/report", label: LONG_WORD.slice(0, 120) } : { path: i === 1 ? "ui/gone-for-good.md" : `ui/after-${(i % 12) + 1}.png`, note: i === 2 ? LONG_WORD.slice(0, 200) : undefined }) }] },
  ];
};

/**
 * The agent card's one header line (`--only agent-card`, invariant 135): who and their state on the left, Chat's ?, caption,
 * fold and Open chat on the right, in the main tab (1440x900), the side panel and a 390x844 phone, light and dark. One
 * agent working (stated steps, "2 of 4"), folded and with the ? open; one idle; a main agent with a contributor, then
 * switched to the contributor, and in the side panel beside the contributor's chat (so the main agent's Chat shows);
 * then everything asleep after a daemon restart. Each shot fails when the card draws a second header line (a "Chat"
 * title), the fold or Open chat is missing, a phone target is under 44 px, or the page scrolls sideways.
 */
async function agentCardShots({ shoot, call, seeded, restart }) {
  const TAB = { width: 1440, height: 900 };
  const spec = key => AC_STATES.find(s => s.key === key);
  const fold = page => page.getByRole("button", { name: /^Chat(,|$)/ }).filter({ visible: true }).first();
  // --agent-card-before: the same shots on the old code (two header lines); the checks only log there.
  const fail = msg => { if (argv.includes("--agent-card-before")) console.log(`before: ${msg}`); else throw new Error(msg); };
  const check = name => async (page, { folded = false, chat = true, phone = false } = {}) => {
    if (chat) {
      await fold(page).waitFor({ timeout: 60_000 });
      if (folded && (await fold(page).getAttribute("aria-expanded")) !== "false") await fold(page).click();
      if (!folded && (await fold(page).getAttribute("aria-expanded")) === "false") await fold(page).click();
      await page.waitForTimeout(900);
      // One header line: no "Chat" title left over from the old second line, in any visible card.
      // ("Chat" inside the fold button names it; a "Chat" outside any button is the old title line.)
      const titles = await page.evaluate(() => [...document.querySelectorAll("div, span")].filter(n => n.childElementCount === 0 && n.textContent === "Chat" && n.getClientRects().length && !n.closest('[role="button"]')).length);
      if (titles) fail(`${name}: the card still draws a "Chat" title line`);
      if (!await page.getByRole("button", { name: /^Open .*'s chat$/ }).filter({ visible: true }).count()) fail(`${name}: no Open chat button`);
      if (phone) for (const b of [fold(page), page.getByRole("button", { name: /^Open .*'s chat$/ }).filter({ visible: true }).first(), page.getByRole("button", { name: /^About (Chat|this section)$/ }).filter({ visible: true }).first()]) {
        const box = await b.boundingBox(); if (box && (box.width < 44 || box.height < 44)) fail(`${name}: a header target is ${Math.round(box.width)}x${Math.round(box.height)}`);
      }
    } else await page.waitForTimeout(1500);
    if (await page.evaluate(() => document.documentElement.scrollWidth) > page.viewportSize().width) throw new Error(`${name} scrolls sideways`);
  };
  // A workspace with a contributor opens on whichever agent Paseo shows first: wait for either agent's prompt.
  const openWs = async (page, s) => {
    const row = page.getByText(s.title, { exact: true }).first();
    for (let i = 0; i < 4 && !await row.isVisible().catch(() => false); i++) { const more = page.getByText("Show more", { exact: true }).filter({ visible: true }).first(); if (!await more.isVisible().catch(() => false)) break; await more.click(); }
    await row.click({ timeout: 30000 });
    await [s.prompt, ...(s.helpers ?? []).map(h => h.prompt)].map(t => page.getByText(t).first()).reduce((a, b) => a.or(b)).first().waitFor();
  };
  const tab = (s, phone = false) => async page => {
    await page.setViewportSize(TAB); await openWs(page, s);
    await page.getByRole("button", { name: "Follow-up", exact: true }).last().click();
    if (phone) await page.setViewportSize(PHONE);
  };
  // `agentTab`: the agent tab to put the side panel beside (a contributor's), by its title.
  const panel = (s, agentTab = null) => async page => {
    await page.setViewportSize(TAB); await openWs(page, s);
    if (agentTab) { await page.mouse.move(900, 600); await page.getByText(agentTab).last().click({ force: true }); await page.waitForTimeout(800); }
    await page.keyboard.press("Control+k"); await page.keyboard.type("Follow-up: open in the side panel");
    await page.getByText("Follow-up: open in the side panel").first().waitFor(); await page.keyboard.press("Enter");
    await page.locator('[data-testid="follow-up-view-panel"]').filter({ visible: true }).first().waitFor({ timeout: 60_000 });
  };
  const crew = seeded.workspaces.find(w => w.key === "ac-crew");
  const helper = crew?.helpers?.[0];
  const hint = async page => { const q = page.getByRole("button", { name: /^About (Chat|this section)$/ }).filter({ visible: true }).first(); await q.hover(); await page.waitForTimeout(400); };
  const toHelper = async page => { await page.getByRole("button", { name: /Writing the ledger fixtures/ }).filter({ visible: true }).first().click(); await page.waitForTimeout(1200); };
  const shots = asleep => [
    [`solo-working`, TAB, async page => { await tab(spec("ac-solo"))(page); await page.getByText("Capping the retry gap").filter({ visible: true }).first().waitFor({ timeout: 60_000 }); await check("solo-working")(page); }],
    [`solo-folded`, TAB, async page => { await tab(spec("ac-solo"))(page); await check("solo-folded")(page, { folded: true }); }],
    [`solo-hint`, TAB, async page => { await tab(spec("ac-solo"))(page); await check("solo-hint")(page); page.keepPointer = true; await hint(page); }],
    [`solo-phone`, PHONE, async page => { await tab(spec("ac-solo"), true)(page); await check("solo-phone")(page, { phone: true }); }],
    [`solo-phone-folded`, PHONE, async page => { await tab(spec("ac-solo"), true)(page); await check("solo-phone-folded")(page, { phone: true, folded: true }); }],
    [`solo-panel`, TAB, async page => { await panel(spec("ac-solo"))(page); await check("solo-panel")(page, { chat: false }); }],
    [`idle`, TAB, async page => { await tab(spec("ac-quiet"))(page); await check("idle")(page); }],
    [`idle-phone`, PHONE, async page => { await tab(spec("ac-quiet"), true)(page); await check("idle-phone")(page, { phone: true }); }],
    ...(helper ? [
      [`crew`, TAB, async page => { await tab(spec("ac-crew"))(page); await check("crew")(page); }],
      [`crew-switched`, TAB, async page => { await tab(spec("ac-crew"))(page); await check("crew-switched")(page); await toHelper(page); await check("crew-switched")(page); }],
      [`crew-panel`, TAB, async page => { await panel(spec("ac-crew"), helper.title)(page); await check("crew-panel")(page); }],
      [`crew-phone`, PHONE, async page => { await tab(spec("ac-crew"), true)(page); await check("crew-phone")(page, { phone: true }); }],
    ] : []),
  ].filter(([name]) => !asleep || ["solo-working", "solo-phone", "crew"].includes(name)).map(([name, size, drive]) => [asleep ? name.replace("solo-working", "solo").concat("-asleep") : name, size, drive]);
  for (const theme of ["light", "dark"]) for (const [name, size, drive] of shots(false)) await shoot(`ac-${name}-${theme}`, size, theme, drive);
  await restart();
  for (const theme of ["light", "dark"]) for (const [name, size, drive] of shots(true)) await shoot(`ac-${name}-${theme}`, size, theme, drive);
}
/** done-check only (invariant 291): the finished workspace in the new view, its main agent closed: index and reader, tab and phone, light and dark. */
async function doneCheckShots({ shoot: shootAny, call, dc }) {
  const shoot = (name, vp, theme, drive) => shootAny(name, vp, theme, drive, { init: () => { try { localStorage.setItem("@paseo:plugin-execution-approval-bypass", "true"); } catch { /* none */ } } });
  await actPlanned(call, dc.agentId, "set_display", { values: { enable_workspace_view_beta: true } });
  const TAB = { width: 1440, height: 900 };
  const view = (page, place) => page.locator(`[data-testid="follow-up-view-${place}"]`).filter({ visible: true }).first();
  const index = page => page.locator('[data-testid="follow-up-index"]').filter({ visible: true }).first();
  const reader = page => page.locator('[data-testid="follow-up-reader"]').filter({ visible: true }).first();
  const rest = async page => { await page.mouse.move(Math.round(page.viewportSize().width / 2), 8); await page.waitForTimeout(500); };
  const check = async (page, name) => {
    if (await page.evaluate(() => document.documentElement.scrollWidth) > page.viewportSize().width) failures.push(`done-check: ${name} scrolls sideways`);
    const text = await page.evaluate(() => document.body.innerText);
    const bad = [/Send 1 task/, /goes when the main agent is idle/].filter(r => r.test(text)).map(String);
    if (bad.length) failures.push(`done-check: ${name} shows ${bad.join(", ")}`);
    log(`${name}: ${bad.length ? `FAILED ${bad.join(", ")}` : "ok"}; Ready to finish ${/Ready to finish/.test(text)}, closed line ${/main agent is closed/.test(text)}`);
  };
  const openTab = async page => {
    await page.setViewportSize(TAB); await page.getByText(dc.title, { exact: true }).first().click({ timeout: 30_000 }); await page.waitForTimeout(1500);
    await page.getByRole("button", { name: "Follow-up", exact: true }).last().click();
    await view(page, "tab").waitFor({ timeout: 60_000 }); await page.waitForTimeout(2500);
  };
  const openPhone = async page => {
    await openHome(page); await page.setViewportSize(PHONE); await (await homeRow(page, dc.title)).click();
    await view(page, "home").waitFor({ timeout: 60_000 }); await page.waitForTimeout(2000);
  };
  const openFinish = async page => {
    await index(page).getByRole("button", { name: /^Ready to finish/ }).first().click({ position: { x: 48, y: 10 } });
    await reader(page).getByRole("button", { name: /^Ask to finish/ }).first().waitFor({ timeout: 20_000 }); await page.waitForTimeout(800);
  };
  for (const theme of ["light", "dark"]) {
    await shoot(`dc-tab-${theme}`, TAB, theme, async page => { await openTab(page); await openFinish(page); await rest(page); await check(page, `dc-tab-${theme}`); });
    await shoot(`dc-phone-index-${theme}`, PHONE, theme, async page => { await openPhone(page); await check(page, `dc-phone-index-${theme}`); });
    await shoot(`dc-phone-reader-${theme}`, PHONE, theme, async page => { await openPhone(page); await openFinish(page); await check(page, `dc-phone-reader-${theme}`); });
  }
}

/**
 * DESIGN PROTOTYPE (2.8.0 sidebar rows): the sidebar's top rows before and under marking options A, B and C, the Catch
 * up row open and with nothing left, Home's row off, Follow-up's In the sidebar card and Paseo's own Settings → Sidebar,
 * light and dark, 1440 and 390. Paseo's History, Search and Schedules rows are switched off first, as on the developer's
 * sidebar. `follow-up-proto-mark` picks the option (client/sidebar-rows.tsx).
 */
async function sidebarRowsShots({ shoot: shootAny, call, seeded, empty }) {
  const caller = seeded.workspaces[0].agentId;
  const init = { init: `try { localStorage.setItem("@paseo:plugin-execution-approval-bypass", "true"); } catch {}`, noWide: true };
  const shoot = (name, vp, theme, drive) => shootAny(name, vp, theme, drive, init);
  const size = { ...DESKTOP, height: 900 };
  const set = async values => { await actPlanned(call, caller, "set_display", { values }); await new Promise(r => setTimeout(r, 1500)); };
  const visible = l => l.filter({ visible: true }).first();
  // Paseo's own History, Search and Schedules rows off, so Follow-up's rows sit right under New workspace.
  const paseoRows = async page => {
    await page.goto(`${ORIGIN}/settings/sidebar`);
    await page.getByTestId("sidebar-nav-section-header").waitFor({ timeout: 30_000 });
    for (const id of ["history", "search", "schedules"]) {
      const sw = page.getByTestId(`sidebar-nav-toggle-${id}`);
      if (await sw.count() && (await sw.getAttribute("aria-checked")) !== "false") { await sw.click(); await page.waitForTimeout(200); }
    }
  };
  const drawer = async (page, vp) => {
    await page.setViewportSize(vp); await page.waitForTimeout(400);
    const row = page.getByText("New workspace").filter({ visible: true });
    for (let i = 0; i < 3 && !await row.count(); i++) {
      const lead = await page.evaluate(() => [...document.querySelectorAll('[role="button"], button')].map(b => ({ b, r: b.getBoundingClientRect() })).filter(({ r }) => r.width && r.top < 100 && r.left < 120)
        .map(({ r }) => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 }))[0] ?? null);
      if (!lead) break; await page.mouse.click(lead.x, lead.y); await page.waitForTimeout(1200);
    }
  };
  // The sidebar's labels and counts, as text, so a run says what each frame shows.
  const report = async (page, name) => {
    const rows = await page.evaluate(() => [...document.querySelectorAll('[role="button"], a')].map(b => b.innerText?.trim()).filter(t => t && /^(Follow-up|Catch up|Dispatch|New workspace)\b/.test(t)).slice(0, 6));
    log(`sidebar-rows: ${name}: ${rows.map(r => r.replace(/\s+/g, " ")).join(" | ")}`);
    if (await page.evaluate(() => document.documentElement.scrollWidth) > page.viewportSize().width) failures.push(`sidebar-rows: ${name} scrolls sideways`);
  };
  const sidebarShots = async (tag, open = null) => {
    for (const theme of ["light", "dark"]) {
      await shoot(`sr-${tag}-1440-${theme}`, size, theme, async page => { await page.setViewportSize(size); await paseoRows(page); if (open) await open(page); else await openHome(page); await page.waitForTimeout(1500); await report(page, `${tag}-1440-${theme}`); });
      await shoot(`sr-${tag}-390-${theme}`, PHONE, theme, async page => { await paseoRows(page); if (open) await open(page); else await openHome(page); await page.waitForTimeout(1000); await drawer(page, PHONE); await page.waitForTimeout(800); await report(page, `${tag}-390-${theme}`); });
    }
  };
  const catchUp = async page => { await openHome(page); await page.waitForTimeout(1500); await visible(page.getByText("Catch up", { exact: true })).click(); await page.waitForTimeout(2500); };
  const settingsCard = async (page, vp) => {
    await page.setViewportSize(vp); await openSettingsAt(page, "display", vp);
    const head = visible(page.getByText("In the sidebar", { exact: true })); await head.waitFor({ timeout: 60_000 });
    await head.evaluate(el => el.scrollIntoView({ block: "start" })); await page.evaluate(() => { for (const el of document.querySelectorAll("*")) if (el.scrollTop > 0) el.scrollTop -= 24; });
    await page.waitForTimeout(800);
  };
  await set({ enable_catch_up_sidebar_row: true, showSidebar: true, enable_new_sidebar_row: true });
  if (empty) {
    // Nothing needs you: the Catch up row stays without a count and opens Catch up's end; the card's picture shows no count.
    await sidebarShots("empty");
    await sidebarShots("empty-catchup", catchUp);
    for (const theme of ["light", "dark"]) await shoot(`sr-empty-settings-1440-${theme}`, size, theme, page => settingsCard(page, size));
    return;
  }
  await sidebarShots("main");
  for (const theme of ["light", "dark"]) await shoot(`sr-paseo-settings-1440-${theme}`, size, theme, async page => { await page.setViewportSize(size); await paseoRows(page); await page.waitForTimeout(800); });
  await sidebarShots("catchup-open", catchUp);
  for (const theme of ["light", "dark"]) for (const [w, vp] of [["1440", size], ["390", PHONE]]) await shoot(`sr-settings-${w}-${theme}`, vp, theme, page => settingsCard(page, vp));
  // Home's row off: Catch up and Dispatch only, and the card's picture without it.
  await set({ showSidebar: false });
  await sidebarShots("home-off");
  for (const theme of ["light", "dark"]) await shoot(`sr-settings-home-off-1440-${theme}`, size, theme, page => settingsCard(page, size));
  // Catch up's row off: the count goes back to Follow-up's row.
  await set({ showSidebar: true, enable_catch_up_sidebar_row: false });
  await sidebarShots("catchup-off");
  for (const theme of ["light", "dark"]) await shoot(`sr-settings-catchup-off-1440-${theme}`, size, theme, page => settingsCard(page, size));
  await set({ enable_catch_up_sidebar_row: true });
}

/**
 * The reply box's `/` list (`--only slash-commands`, docs/client.md#slash-commands): Home's pane for a workspace, `/`
 * typed in its reply box, desktop and phone, light and dark: every command, filtered, no match, and an agent never seen
 * loaded. The list is seeded as the agent's saved list (`commands.json`), so no agent is asked or woken. Each shot fails
 * when the rows are missing, the field lost focus, or the page scrolls sideways; the pick shot checks Enter put the
 * command in the box.
 */
async function slashCommandShots({ shoot, seeded, home, restart }) {
  const billing = seeded.workspaces.find(w => w.key === "billing").agentId;
  const at = new Date().toISOString();
  const commands = [
    { name: "review", description: "Review the current branch for bugs", argumentHint: "[pr]" },
    { name: "compact", description: "Clear history but keep a summary in context", argumentHint: "<instructions>" },
    { name: "security-review", description: "Complete a security review of pending changes", argumentHint: "" },
    { name: "pr-comments", description: "Get comments from a GitHub pull request", argumentHint: "" },
    { name: "init", description: "Initialize a new CLAUDE.md file", argumentHint: "" },
    { name: "acme-release", description: "Cut a release of example/app with notes", argumentHint: "<version>", kind: "skill" },
    { name: "simplify", description: "Review changed code for reuse and quality", argumentHint: "", kind: "skill" },
    { name: "loop", description: "Run a prompt on a recurring interval", argumentHint: "[interval] <prompt>", kind: "skill" },
  ];
  await fs.writeFile(join(home, "plugin-data", "follow-up", "commands.json"), JSON.stringify({ agents: { [billing]: { commands, at } } }));
  const box = page => page.getByLabel(/^Reply to /).filter({ visible: true }).first();
  const rows = page => page.getByRole("button", { name: /^\// }).filter({ visible: true });
  const open = (title, typed, want) => async page => {
    await openHome(page); await openHomeRow(page, title);
    const field = box(page); await field.waitFor({ timeout: 60_000 }); await field.click(); await field.pressSequentially(typed);
    if (want === "rows") await rows(page).first().waitFor({ timeout: 15_000 });
    else await page.getByText(want).filter({ visible: true }).first().waitFor({ timeout: 15_000 });
    if (!await field.evaluate(el => el === document.activeElement)) throw new Error(`${typed}: the field lost focus`);
    if (await page.evaluate(() => document.documentElement.scrollWidth) > page.viewportSize().width) throw new Error(`${typed}: scrolls sideways`);
  };
  for (const theme of ["light", "dark"]) {
    for (const [tag, size] of [["desktop", DESKTOP], ["phone", PHONE]]) {
      const fit = drive => async page => { await page.setViewportSize(size); await drive(page); };
      await shoot(`slash-all-${tag}-${theme}`, size, theme, fit(async page => {
        await open("Billing retries", "/", "rows")(page);
        await page.waitForTimeout(300);
        const best = rows(page).filter({ hasText: "/review" }).first();
        if (await best.getAttribute("aria-selected") !== "true") throw new Error("/review, the first command, isn't the highlighted row");
        const [b, list] = [await best.boundingBox(), await page.getByRole("list", { name: "Agent commands" }).filter({ visible: true }).first().boundingBox()];
        if (!b || !list || b.y < list.y || b.y + b.height > list.y + list.height + 1) throw new Error("the highlighted row isn't in view");
      }));
      await shoot(`slash-filter-${tag}-${theme}`, size, theme, fit(async page => {
        await open("Billing retries", "/re", "rows")(page);
        await page.keyboard.press("ArrowUp");
      }));
      await shoot(`slash-nomatch-${tag}-${theme}`, size, theme, fit(open("Billing retries", "/zzz", "No command matches /zzz")));
    }
  }
  await shoot("slash-picked-desktop-light", DESKTOP, "light", async page => {
    await open("Billing retries", "/sec", "rows")(page);
    await page.keyboard.press("Enter");
    const value = await box(page).inputValue();
    if (value !== "/security-review ") throw new Error(`Enter put "${value}" in the box`);
    if (await rows(page).count()) throw new Error("the list stayed open after the pick");
  });
  // the-slash-list-floats: the list floats over the chat above the box. Opening it leaves the card (or pane) holding the
  // box the same size and the field where it was, and the list stays inside the nearest edge that clips it and the
  // visible viewport. `--before` logs what breaks instead of failing, for the before shots.
  // The card holding the box: the agent card, or on a phone (Home's dock) the page. Field offsets are measured inside
  // it, so a pane that scrolls the focused field into view doesn't read as the list moving it.
  const geometry = page => box(page).evaluate(field => {
    const card = field.closest("[data-follow-agent-card]") ?? document.documentElement;
    const rect = el => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, height: r.height }; };
    const c = rect(card), f = rect(field);
    const list = [...document.querySelectorAll('[data-testid="slash-list"]')].find(el => el.getClientRects().length);
    const vv = window.visualViewport;
    return { card: c, field: f, offset: f.top - c.top, list: list ? rect(list) : null, viewTop: vv?.offsetTop ?? 0, viewBottom: vv ? vv.offsetTop + vv.height : innerHeight };
  });
  const floats = (name, typed = "/", { side } = {}) => async page => {
    page.keepFocus = true;
    const field = box(page); await field.waitFor({ timeout: 60_000 }); await field.click(); await page.waitForTimeout(600);
    const was = await geometry(page);
    await field.pressSequentially(typed); await rows(page).first().waitFor({ timeout: 15_000 }).catch(e => { if (!argv.includes("--before")) throw e; }); await page.waitForTimeout(300);
    const now = await geometry(page);
    const broken = [];
    if (Math.abs(now.card.height - was.card.height) > 0.5) broken.push(`the card grew ${Math.round(now.card.height - was.card.height)}px when the list opened`);
    if (Math.abs(now.offset - was.offset) > 0.5) broken.push(`the field moved ${Math.round(now.offset - was.offset)}px in the card`);
    if (!now.list) broken.push("no floating list");
    else {
      // Above the box: inside the card's top and the viewport. Below it (no room above): inside the viewport.
      const under = now.list.top >= now.field.bottom;
      if (side && side !== (under ? "below" : "above")) broken.push(`the list opened ${under ? "below" : "above"} the box, not ${side}`);
      if (!under && now.list.top < Math.max(now.card.top, now.viewTop) - 0.5) broken.push(`the list draws ${Math.round(Math.max(now.card.top, now.viewTop) - now.list.top)}px past the card's top`);
      if (!under && now.list.bottom > now.field.top) broken.push("the list covers the field");
      if (under && now.list.bottom > now.viewBottom + 0.5) broken.push("the list runs past the bottom of the screen");
      // Nothing paints over it: the list's own rows are what's on top at its middle.
      if (!await page.evaluate(() => { const l = [...document.querySelectorAll('[data-testid="slash-list"]')].find(el => el.getClientRects().length); const r = l.getBoundingClientRect(); const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!hit && l.contains(hit); })) broken.push("something paints over the list");
    }
    if (!await field.evaluate(el => el === document.activeElement)) broken.push("the field lost focus");
    if (await page.evaluate(() => document.documentElement.scrollWidth) > page.viewportSize().width) broken.push("scrolls sideways");
    console.log(`${name}: card ${Math.round(was.card.height)}→${Math.round(now.card.height)}px, list ${now.list ? Math.round(now.list.height) : 0}px tall ${now.list && now.list.top >= now.field.bottom ? "below" : "above"}, ${broken.length ? broken.join("; ") : "floats"}`);
    if (broken.length && !argv.includes("--before")) throw new Error(`${name}: ${broken.join("; ")}`);
  };
  const homeAt = (width, title = "Billing retries") => async page => { await page.setViewportSize({ width, height: 900 }); await openHome(page); await openHomeRow(page, title); };
  // Scrolls the pane until the box sits `room` px under the scroll view's top: a chat with little room above. A pane
  // whose content ends too soon to scroll that far gets a blank spacer at its end first (the column free below the box).
  const cramp = room => page => page.evaluate(want => {
    const field = document.activeElement;
    for (let el = field.parentElement; el; el = el.parentElement) {
      if (/auto|scroll/.test(getComputedStyle(el).overflowY) && el.clientHeight >= 300) { // the pane, not a box of its own
        const need = () => field.getBoundingClientRect().top - el.getBoundingClientRect().top - want;
        const short = need() - (el.scrollHeight - el.clientHeight - el.scrollTop);
        if (short > 0) { const pad = document.createElement("div"); pad.dataset.shotSpacer = "1"; pad.style.cssText = `height:${Math.ceil(short) + 1}px;flex-shrink:0`; el.appendChild(pad); }
        el.scrollTop += need(); return;
      }
    }
  }, room);
  for (const theme of ["light", "dark"]) {
    for (const width of [1280, 1440]) await shoot(`slash-float-home-${width}-${theme}`, { width, height: 900 }, theme, async page => { await homeAt(width)(page); await floats(`slash-float-home-${width}-${theme}`)(page); });
    // The workspace view's tab beside Paseo's sidebar, its box scrolled near the top of the column: fewer than three
    // rows fit above and the column is free below, so the list opens below the box, over the cards after it.
    await shoot(`slash-float-tab-1280-${theme}`, { width: 1280, height: 900 }, theme, async page => {
      await page.setViewportSize({ width: 1280, height: 900 });
      await openChat(page, "Billing retries", WORKSPACES.find(w => w.key === "billing").prompt);
      await page.getByRole("button", { name: "Follow-up", exact: true }).last().click();
      await page.locator('[data-testid="follow-up-view-tab"]').filter({ visible: true }).first().waitFor({ timeout: 60_000 });
      const field = box(page); await field.waitFor({ timeout: 60_000 }); await field.click(); await cramp(70)(page); await page.waitForTimeout(300);
      await floats(`slash-float-tab-1280-${theme}`, "/", { side: argv.includes("--before") ? undefined : "below" })(page);
      if (theme === "dark" && !argv.includes("--before")) {
        // Below the box ↓ moves down the rows, away from the best match at the top.
        await page.keyboard.press("ArrowDown");
        const first = await rows(page).first().getAttribute("aria-selected");
        if (first === "true") throw new Error("ArrowDown below the box didn't move off the top row");
        await page.keyboard.press("ArrowUp");
      }
    });
    // `/` mid-message, after a space (the-slash-list-floats): skills only, and a pick keeps the words before it.
    await shoot(`slash-float-midmessage-1440-${theme}`, { width: 1440, height: 900 }, theme, async page => {
      await homeAt(1440)(page);
      await floats(`slash-float-midmessage-1440-${theme}`, "Check the retry first, then /")(page);
      if (argv.includes("--before")) return;
      const names = await rows(page).allInnerTexts();
      if (names.some(n => /\/(review|compact|init)\b/.test(n))) throw new Error(`mid-message lists a command, not only skills: ${names.join(", ")}`);
      if (theme === "dark") {
        await page.keyboard.type("sim"); await page.keyboard.press("Enter");
        const value = await box(page).inputValue();
        if (value !== "Check the retry first, then /simplify ") throw new Error(`the mid-message pick left "${value}"`);
        await page.keyboard.type("/");
        await rows(page).first().waitFor({ timeout: 15_000 });
        await page.keyboard.press("Escape");
        if (await rows(page).count()) throw new Error("Esc didn't close the mid-message list");
        await page.keyboard.type("lo");
        // Typing on after Esc reopens it, filtered to the new word.
        await rows(page).filter({ hasText: "/loop" }).first().waitFor({ timeout: 15_000 }).catch(async e => {
          console.log("slash-float-midmessage: no list after Esc and typing on", JSON.stringify(await page.evaluate(() => ({ value: document.activeElement?.value, at: document.activeElement?.selectionStart, tag: document.activeElement?.tagName, lists: [...document.querySelectorAll('[data-testid="slash-list"]')].map(el => el.textContent) }))));
          throw e;
        });
      }
    });
    // Little room above: the box scrolled up near the pane's top, so the list caps its height to the room.
    await shoot(`slash-float-cramped-1440-${theme}`, { width: 1440, height: 900 }, theme, async page => {
      await homeAt(1440)(page); const field = box(page); await field.waitFor({ timeout: 60_000 }); await field.click(); await cramp(150)(page); await page.waitForTimeout(300);
      await floats(`slash-float-cramped-1440-${theme}`)(page);
    });
    // A phone with its keyboard up (as keyboard-room draws it: the visual viewport shrinks to 508 over the page).
    await shoot(`slash-float-phone-kb-${theme}`, PHONE, theme, async page => {
      await page.setViewportSize(PHONE); await openHome(page); await openHomeRow(page, "Billing retries");
      const field = box(page); await field.waitFor({ timeout: 60_000 }); await field.click();
      page.keepFocus = true;
      await page.evaluate(top => {
        Object.defineProperty(VisualViewport.prototype, "height", { configurable: true, get() { return top; } });
        const k = document.createElement("div"); k.setAttribute("aria-hidden", "true");
        Object.assign(k.style, { position: "fixed", left: "0", right: "0", top: `${top}px`, bottom: "0", zIndex: "2147483647", pointerEvents: "none",
          background: "repeating-linear-gradient(90deg, #8e8e93 0 34px, #6c6c70 34px 39px)", opacity: "0.94", display: "flex", alignItems: "center", justifyContent: "center", color: "#fff", font: "600 15px system-ui" });
        k.textContent = "keyboard"; document.body.appendChild(k); window.visualViewport.dispatchEvent(new Event("resize"));
      }, 508);
      await page.waitForTimeout(900);
      await floats(`slash-float-phone-kb-${theme}`)(page);
    });
  }
  // After a daemon restart no agent is loaded: Invoice PDFs, never seen loaded, has no list and says why (asking would
  // load it); Billing retries answers from the list it gave while loaded.
  await restart();
  for (const theme of ["light", "dark"]) {
    await shoot(`slash-unloaded-desktop-${theme}`, DESKTOP, theme, open("Invoice PDFs", "/", "Commands show once this agent is running"));
    await shoot(`slash-saved-desktop-${theme}`, DESKTOP, theme, open("Billing retries", "/", "rows"));
  }
  await shoot("slash-unloaded-phone-dark", PHONE, "dark", async page => { await page.setViewportSize(PHONE); await open("Invoice PDFs", "/", "Commands show once this agent is running")(page); });
}
/**
 * The brief's Since block, the queue screen and decision Q8's raised item (docs/morning-brief.md#in-the-brief), desktop
 * and phone, light and dark. The queue is seeded as linear-queue.json (the store reads a changed file again): a sweep
 * last Friday and one this morning, with the log between them, so "since" is Friday's sweep. Fictional keys only.
 */
function briefSinceQueue() {
  const now = BASE + VIEW, fri = now - 5 * 86_400_000, today = now - 3600_000;
  const iso = t => new Date(t).toISOString();
  const day = t => new Intl.DateTimeFormat("en-CA", { timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(t);
  const due = d => day(now + d * 86_400_000);
  const i = (key, title, priority, state, stateType, dueOn = null) => ({ key, title, priority, state, stateType, due: dueOn, team: "Acme", project: null, milestone: null, url: `https://linear.example/acme/issue/${key}`, updatedAt: iso(today) });
  const filler = Array.from({ length: 9 }, (_, n) => i(`ACME-${190 + n}`, ["Empty state for the reports list", "Sort invoices by due date", "Typo in the billing settings help text", "Export filters to CSV", "Keyboard focus ring on the date picker", "Paginate the audit log", "Trim whitespace in coupon codes", "Show the plan's renewal date", "Dark mode for the receipts page"][n], 4, "Backlog", "backlog"));
  const now_ = [
    i("ACME-177", "Webhook retries ignore the per-endpoint limit", 1, "Todo", "unstarted", due(2)),
    i("ACME-142", "Retry failed charges with exponential backoff", 2, "Todo", "unstarted"),
    i("ACME-151", "Export the audit log as CSV from the admin page", 2, "In Progress", "started", due(1)),
    i("ACME-158", "Search filters lose their state after Back", 3, "In Progress", "started"),
    i("APP-151", "Dunning email copy for failed renewals", 3, "Todo", "unstarted"),
    i("APP-139", "Rate-limit webhook retries per endpoint", 4, "Backlog", "backlog"),
    i("ACME-181", "Typo in the coupon help text", 4, "Backlog", "backlog"), i("ACME-182", "Empty state for the payouts list", 4, "Backlog", "backlog"), i("ACME-183", "Sort refunds by date", 4, "Backlog", "backlog"),
    ...filler,
    i("ACME-201", "Tidy the old billing feature flags", 0, "Backlog", "backlog"), i("ACME-202", "Rename the invoices table columns", 0, "Backlog", "backlog"),
  ];
  // Who opened each and when (the row's "opened by Dana · 12 days ago"): by you (the viewer, user-alice), by someone
  // else, no creator known (only the age), a due date plus a creator, and old issues that read as a date.
  const opened = {
    "ACME-177": [0.2, "Dana", "user-dana"], "ACME-142": [12, "Alice", "user-alice"], "ACME-151": [3, "Sam", "user-sam"], "ACME-158": [1, null, null],
    "APP-151": [40, "Dana", "user-dana"], "APP-139": [400, "Sam", "user-sam"], "ACME-201": [500, null, null], "ACME-202": [30, "Alice", "user-alice"],
  };
  for (const x of now_) { const [days, creator, creatorId] = opened[x.key] ?? [6, "Sam", "user-sam"]; Object.assign(x, { createdAt: iso(now - days * 86_400_000), creator, creatorId }); }
  const facts = x => ({ priority: x.priority, due: x.due, state: x.state });
  const before = now_.filter(x => !["ACME-177", "ACME-181", "ACME-182", "ACME-183"].includes(x.key)).map(x => x.key === "ACME-142" ? { ...x, priority: 4 } : x.key === "APP-139" ? { ...x, priority: 3 } : x.key === "ACME-151" ? { ...x, due: due(-1) } : x);
  before.push(i("ACME-120", "Retry receipts for refunded charges", 3, "In Progress", "started"), i("ACME-131", "Move the tax table to settings", 4, "Todo", "unstarted"));
  const byKey = list => Object.fromEntries(list.map(x => [x.key, x]));
  const prev = byKey(before);
  const log = [];
  for (const x of now_) { const b = prev[x.key]; if (!b) log.push({ at: iso(today), key: x.key, title: x.title, url: x.url, before: null, after: facts(x), left: null }); else if (JSON.stringify(facts(b)) !== JSON.stringify(facts(x))) log.push({ at: iso(today), key: x.key, title: x.title, url: x.url, before: facts(b), after: facts(x), left: null }); }
  log.push({ at: iso(today), key: "ACME-120", title: prev["ACME-120"].title, url: prev["ACME-120"].url, before: facts(prev["ACME-120"]), after: null, left: { cause: "done", state: "Done", to: null } });
  log.push({ at: iso(today), key: "ACME-131", title: prev["ACME-131"].title, url: prev["ACME-131"].url, before: facts(prev["ACME-131"]), after: null, left: { cause: "reassigned", state: null, to: "bob" } });
  return { version: 1, sweeps: [{ at: iso(today), complete: true, pages: 4, issues: byKey(now_) }, { at: iso(fri), complete: true, pages: 4, issues: prev }], log,
    last: { at: iso(today), trigger: "morning", ok: true, complete: true, pages: 4, reads: 2, durationMs: 4200, error: null, total: now_.length },
    seen: null, morningDay: day(now), viewer: "user-alice", dismissed: [] };
}
/**
 * prs only: the Pull requests page's one search (server/pr-inbox.ts searchQuery), answered by the fake GitHub's handle
 * for the fixture account kai-dev. Fifteen invented PRs in example/app and example/web, spread over every built-in
 * section: asked of kai-dev, returned with changes, ready (and a stack of three), no reviewers, waiting, a draft,
 * auto-merge on and one merged this morning. `PRS_FIXTURE.empty` answers nothing, for the empty page.
 */
/** `reviewers` (prs-reviewers, invariant 395): two more PRs with no reviewers, one on a repository nobody was asked on. */
/** `stackMerged` (prs-stack-merged, invariant 488): a stack of four merged PRs under one open head, every string invented. */
/** `queue` (prs-queue, invariant 829): example/app on a Graphite merge queue (label merge-queue), example/web on GitHub's. */
/** `assistant` (assistant-cards, docs/assistant-cards.md): eight ready PRs nobody was asked on and five still running checks; `later` adds the live changes (one asked elsewhere, one merged). */
const PRS_FIXTURE = { empty: false, reviewers: false, drafts: false, stackMerged: only.includes("prs-stack-merged"), assistant: only.includes("assistant-cards"), later: false, queue: false, steady: { resort: false, gate: null } };
/** The fake glab's fixture file when a GitLab flow (gitlab, prs-gitlab) shares the run, so the empty page can empty it too. */
let GL_FIXTURE_FILE = null;
/** prs only: the PRs left unread (the rest are marked read before the shots), so each section mixes read and unread rows. */
// Never a PR a shot opens (opening marks it read, so a later theme's list would draw a dot fewer): #2201 is the threads shot's.
const PRS_UNREAD = [318, 2222, 334, 2198, 330];
function prsSearchReply(variables = {}) {
  const now = BASE + VIEW, iso = hoursAgo => new Date(now - hoursAgo * 3600_000).toISOString();
  const check = (name, state = "SUCCESS") => state === "RUNNING" ? { __typename: "CheckRun", name, status: "IN_PROGRESS", conclusion: null } : { __typename: "CheckRun", name, status: "COMPLETED", conclusion: state };
  const green = [check("test"), check("lint"), check("build")];
  const person = (login, name) => ({ __typename: "User", login, name });
  const node = ({ repo = "example/app", n, title, author = ["kai-dev", "Kai Doe"], hours = 3, pushed = hours + 0.5, base = "main", head = `kai/change-${n}`, add = 120, del = 30, files = 6,
    decision = "REVIEW_REQUIRED", merge = "BLOCKED", draft = false, checks = green, asked = [], reviews = [], threads = [], labels = [], merged = null, auto = false, permission = "WRITE", entry = null, events = [] }) => ({
    number: n, title, url: `https://github.com/${repo}/pull/${n}`, state: merged ? "MERGED" : "OPEN", isDraft: draft,
    updatedAt: iso(hours), mergedAt: merged ? iso(merged) : null, additions: add, deletions: del, changedFiles: files, baseRefName: base, headRefName: head, headRefOid: `7d1e${n}a`,
    author: { login: author[0], name: author[1] }, repository: { nameWithOwner: repo, viewerPermission: permission, mergeQueue: PRS_FIXTURE.queue && repo === "example/web" ? { id: "MQ_web" } : null, queueLabels: { nodes: PRS_FIXTURE.queue && repo === "example/app" ? [{ name: "merge-queue", description: "Graphite merge queue" }] : [] } },
    reviewDecision: decision, mergeStateStatus: merge, mergeable: merge === "DIRTY" ? "CONFLICTING" : "MERGEABLE", isInMergeQueue: !!entry, autoMergeRequest: auto ? { enabledAt: iso(1) } : null,
    mergeQueueEntry: entry, queueEvents: { nodes: events.map(([kind, h, extra]) => ({ __typename: kind, createdAt: iso(h), ...extra })) },
    commits: { nodes: [{ commit: { committedDate: PRS_PUSHED[n] ? new Date(PRS_PUSHED[n]).toISOString() : iso(pushed), statusCheckRollup: { contexts: { nodes: checks } } } }] },
    reviewRequests: { nodes: asked.map(r => ({ requestedReviewer: r })) },
    latestReviews: { nodes: reviews.map(([who, state, h]) => ({ state, submittedAt: iso(h), author: who })) },
    reviewThreads: { totalCount: threads.length, nodes: threads.map(([resolved, login]) => ({ isResolved: resolved, comments: { nodes: [{ author: { login } }] } })) },
    labels: { nodes: labels.map(name => ({ name })) },
  });
  const dana = person("dana-l", "Dana Lee"), rin = person("rin-q", "Rin Quill"), omar = person("omar-s", "Omar Saleh"), kai = person("kai-dev", "Kai Doe");
  const open = [
    // Needs your review: two asked of kai-dev by name, one through the web team.
    node({ n: 2210, title: "Retry failed webhook deliveries with backoff", author: ["dana-l", "Dana Lee"], hours: 2, asked: [kai], add: 214, del: 41, files: 9, labels: ["billing"] }),
    node({ n: 2215, title: "Show the plan limit on the usage page", author: ["omar-s", "Omar Saleh"], hours: 27, asked: [kai, rin], add: 58, del: 12, files: 3 }),
    node({ repo: "example/web", n: 318, title: "Keyboard focus ring on the settings tabs", author: ["rin-q", "Rin Quill"], hours: 5, asked: [{ __typename: "Team", combinedSlug: "example/web" }], add: 33, del: 9, files: 2 }),
    // Asked of kai-dev but already approved by Dana (invariant 399): it waits on its author, never in Needs your review.
    node({ n: 2217, title: "Trim the webhook payload in the delivery log", author: ["omar-s", "Omar Saleh"], hours: 3, pushed: 4, asked: [kai], decision: "APPROVED", merge: "BLOCKED", reviews: [[dana, "APPROVED", 3]], add: 41, del: 18, files: 3 }),
    // Waiting on the author: kai-dev reviewed after the last push.
    node({ n: 2198, title: "Split the invoice export into pages", author: ["omar-s", "Omar Saleh"], hours: 20, pushed: 22, reviews: [[kai, "CHANGES_REQUESTED", 21]], threads: [[false, "kai-dev"], [true, "omar-s"]], decision: "CHANGES_REQUESTED" }),
    // Returned to you: changes requested on kai-dev's own PR.
    node({ n: 2201, title: "Move the audit log writes off the request path", hours: 4, decision: "CHANGES_REQUESTED", reviews: [[dana, "CHANGES_REQUESTED", 4]], threads: [[false, "dana-l"], [false, "dana-l"], [true, "dana-l"]], add: 310, del: 96, files: 14 }),
    // Ready to merge.
    node({ n: 2205, title: "Cache the plan lookup per request", hours: 6, decision: "APPROVED", merge: "CLEAN", reviews: [[rin, "APPROVED", 6]], add: 46, del: 8, files: 2 }),
    // A stack of three on example/app: its base approved and green, so the stack sits in Ready to merge.
    node({ n: 2220, title: "Add a roles table", hours: 8, head: "kai/roles-1", decision: "APPROVED", merge: "CLEAN", reviews: [[dana, "APPROVED", 7]], add: 88, del: 0, files: 3 }),
    node({ n: 2221, title: "Backfill roles for existing members", hours: 7, base: "kai/roles-1", head: "kai/roles-2", asked: [dana], add: 140, del: 12, files: 4 }),
    node({ n: 2222, title: "Check roles in the admin routes", hours: 3, base: "kai/roles-2", head: "kai/roles-3", asked: [dana], checks: [check("test", "RUNNING"), check("lint")], add: 96, del: 40, files: 7 }),
    // No reviewers.
    node({ repo: "example/web", n: 330, title: "Empty state for the invoices list", hours: 9, add: 64, del: 5, files: 3 }),
    // repo-search (invariant 866): one PR asked of kai-dev in each of 14 more invented repositories, 16 in the menu.
    ...(only.includes("repo-search") ? REPO_SEARCH_REPOS.map((repo, k) => node({ repo, n: 2400 + k, title: REPO_SEARCH_TITLES[k], hours: 1 + k / 3, head: `kai/tidy-${k}`, asked: [kai] })) : []),
    // rerun-checks only (invariant 834): #2301, tracked, its required lint and optional docs-preview failing.
    ...(only.includes("rerun-checks") ? [node({ n: 2301, title: "Add CSV exports to the invoices page", hours: 1.5, head: "kai/invoice-csv", asked: [dana], checks: [check("test"), check("lint", "FAILURE"), check("docs-preview", "FAILURE")], add: 182, del: 14, files: 6 })] : []),
    // prs-reviewers only: two more with nobody asked, one on a repository with no one to suggest.
    ...(PRS_FIXTURE.reviewers ? [
      node({ n: 2224, title: "Validate webhook URLs on save", hours: 2.5, add: 74, del: 9, files: 4 }),
      node({ repo: "example/docs", n: 41, title: "Fix broken links in the setup guide", hours: 11, add: 12, del: 12, files: 2 }),
    ] : []),
    // Waiting on others: reviewers asked, one check failed on another.
    node({ n: 2207, title: "Rename the billing contact field", hours: 30, asked: [rin, omar], add: 22, del: 22, files: 5, labels: ["billing"],
      // prs-queue: approved and in Graphite's queue (its label on, put there by kai-dev).
      ...(PRS_FIXTURE.queue ? { asked: [], decision: "APPROVED", merge: "CLEAN", reviews: [[rin, "APPROVED", 5]], labels: ["billing", "merge-queue"], events: [["LabeledEvent", 1, { label: { name: "merge-queue" }, actor: { __typename: "User" } }]] } : {}) }),
    node({ repo: "example/web", n: 334, title: "Lazy-load the chart bundle", hours: 1, asked: [rin], head: "kai/acme-41-lazy-charts", checks: [check("test", "FAILURE"), check("lint"), check("build", "RUNNING")], add: 18, del: 6, files: 2,
      // prs-queue: GitHub's queue let it go when a required check failed.
      ...(PRS_FIXTURE.queue ? { events: [["AddedToMergeQueueEvent", 2], ["RemovedFromMergeQueueEvent", 0.5, { reason: "Failed checks" }]] } : {}) }),
    // Drafts.
    node({ n: 2212, title: "Try a queue for usage writes", hours: 50, draft: true, merge: "DRAFT", checks: [], add: 402, del: 77, files: 11 }),
    // prs-drafts only (invariant 485): a draft of kai-dev's with changes asked and open threads (it sat in Returned to
    // you), and a colleague's draft kai-dev reviewed (it sat in Waiting for author).
    ...(PRS_FIXTURE.drafts ? [
      node({ n: 2226, title: "Stream the audit export in chunks (spike)", hours: 5, draft: true, merge: "DRAFT", decision: "CHANGES_REQUESTED", reviews: [[dana, "CHANGES_REQUESTED", 5]], threads: [[false, "dana-l"], [false, "dana-l"]], add: 188, del: 21, files: 7 }),
      node({ n: 2229, title: "Sketch a per-team usage cap", author: ["omar-s", "Omar Saleh"], hours: 12, pushed: 14, draft: true, merge: "DRAFT", reviews: [[kai, "COMMENTED", 13]], threads: [[false, "kai-dev"]], add: 96, del: 4, files: 5 }),
    ] : []),
    // Merging: auto-merge on.
    node({ repo: "example/web", n: 327, title: "Bump the date picker", hours: 1.5, decision: "APPROVED", merge: "BLOCKED", auto: true, reviews: [[omar, "APPROVED", 2]], checks: [check("test", "RUNNING"), check("lint")], add: 6, del: 6, files: 2,
      // prs-queue: third in GitHub's merge queue.
      ...(PRS_FIXTURE.queue ? { auto: false, entry: { position: 3, state: "QUEUED" }, events: [["AddedToMergeQueueEvent", 1]] } : {}) }),
  ];
  // prs-steady (invariant 489): the next search after the page drew its list: #2207 is approved and lands on top of
  // Ready to merge (above the row under the pointer), #2215 was updated and goes to the top of Needs your review.
  if (PRS_FIXTURE.steady.resort) {
    const at = n => open.findIndex(p => p.number === n && p.repository.nameWithOwner === "example/app");
    open[at(2207)] = node({ n: 2207, title: "Rename the billing contact field", hours: 0.2, decision: "APPROVED", merge: "CLEAN", reviews: [[omar, "APPROVED", 0.3]], add: 22, del: 22, files: 5, labels: ["billing"] });
    open[at(2215)] = node({ n: 2215, title: "Show the plan limit on the usage page", author: ["omar-s", "Omar Saleh"], hours: 0.1, asked: [kai, rin], add: 58, del: 12, files: 3 });
  }
  // A ready two-PR stack on example/web, whose GitHub queue takes the base first: its top row reads "Add #336 to merge
  // queue" (invariant 829).
  if (PRS_FIXTURE.queue) open.push(
    node({ repo: "example/web", n: 336, title: "Split the invoice totals helper", hours: 5, head: "kai/web-totals-1", decision: "APPROVED", merge: "CLEAN", reviews: [[omar, "APPROVED", 4]], add: 58, del: 21, files: 3 }),
    node({ repo: "example/web", n: 337, title: "Round invoice totals per line", hours: 4, base: "kai/web-totals-1", head: "kai/web-totals-2", decision: "APPROVED", merge: "CLEAN", reviews: [[omar, "APPROVED", 3]], add: 24, del: 6, files: 2 }));
  if (PRS_FIXTURE.assistant) {
    const running = [check("test", "RUNNING"), check("lint"), check("build", "RUNNING")];
    const ready = [
      ["example/app", 2241, "Retry failed webhook deliveries with backoff", 2], ["example/app", 2243, "Cache the plan lookup per request", 3],
      ["example/app", 2246, "Show the plan limit on the usage page", 4], ["example/app", 2248, "Validate webhook URLs on save", 5],
      ["example/app", 2250, "Split the invoice export into pages", 6], ["example/web", 412, "Keyboard focus ring on the settings tabs", 2.5],
      ["example/web", 415, "Empty state for the invoices list", 7], ["example/web", 417, "Lazy-load the chart bundle", 8],
    ].map(([repo, n, title, hours]) => PRS_FIXTURE.later && n === 2246 ? node({ repo, n, title, hours, merged: 0.5, decision: "APPROVED", merge: "CLEAN", reviews: [[rin, "APPROVED", 1]] })
      : node({ repo, n, title, hours, asked: PRS_FIXTURE.later && n === 415 ? [dana] : [] }));
    const later = [["example/app", 2252, "Move the audit log writes off the request path"], ["example/app", 2253, "Add a roles table"], ["example/app", 2254, "Backfill roles for existing members"],
      ["example/web", 419, "Bump the date picker"], ["example/web", 420, "Trim the chart legend on phones"]].map(([repo, n, title]) => node({ repo, n, title, hours: 0.5, checks: running }));
    // The states card (ac-6, ac-7): one each of what the main card never shows. #2262's ask is refused, #2264's is slow,
    // #2260 is a draft (the page won't ask on it), example/docs has nobody to suggest, and #2199 isn't open any more.
    const states = [["example/app", 2262, "Rotate the signing keys on deploy"], ["example/app", 2264, "Retry the nightly export on timeout"],
      ["example/web", 430, "Keep the filter bar on scroll"], ["example/docs", 61, "Fix broken links in the API guide"]].map(([repo, n, title]) => node({ repo, n, title, hours: 1.5 }));
    states.push(node({ n: 2260, title: "Sketch a per-team export cap", hours: 4, draft: true, merge: "DRAFT", checks: [] }));
    const all = [...ready, ...later, ...states];
    return { data: { viewer: { login: "kai-dev" }, rateLimit: { cost: 2, remaining: 4870, limit: 5000, resetAt: new Date(now + 40 * 60_000).toISOString() },
      open: { nodes: all.filter(p => p.state === "OPEN") }, merged: { nodes: all.filter(p => p.state === "MERGED") }, requested: { nodes: [] } } };
  }
  if (PRS_FIXTURE.stackMerged) open.push(node({ n: 2235, title: "Show seat usage on the billing page", hours: 2, base: "kai/seats-4", head: "kai/seats-5", asked: [dana], add: 72, del: 14, files: 4 }));
  const seats = PRS_FIXTURE.stackMerged ? [
    ["Add a seats table", 30], ["Count seats per workspace", 26], ["Bill seats on the monthly invoice", 20], ["Email owners when seats run out", 9],
  ].map(([title, h], i) => node({ n: 2231 + i, title, hours: h, merged: h, base: i ? `kai/seats-${i}` : "main", head: `kai/seats-${i + 1}`, decision: "APPROVED", merge: "CLEAN", reviews: [[dana, "APPROVED", h + 1]], add: 40 + i * 11, del: 3 + i, files: 2 + i })) : [];
  const merged = [...seats, node({ n: 2196, title: "Drop the old export endpoint", hours: 3, merged: 3, decision: "APPROVED", merge: "CLEAN", reviews: [[dana, "APPROVED", 5]], add: 0, del: 212, files: 6 })];
  const key = p => ({ repository: { nameWithOwner: p.repository.nameWithOwner }, number: p.number });
  const empty = PRS_FIXTURE.empty;
  // Custom sections (invariant 375): each alias cN answers its filter over the open PRs (label:, author:, base:,
  // repo:); a login no one has is refused the way GitHub refuses it, as an error on that alias alone.
  const aliases = {}; const errors = [];
  for (const [name, q] of Object.entries(variables ?? {})) {
    if (!/^c\d+$/.test(name)) continue;
    const words = String(q).split(/\s+/).filter(w => /^(label|author|base|repo):/.test(w));
    if (words.some(w => /^author:.*-nope$/.test(w))) { aliases[name] = null; errors.push({ type: "INVALID_SEARCH", path: [name], locations: [], message: "The listed users cannot be searched either because the users do not exist or you do not have permission to view the users." }); continue; }
    const hit = p => words.every(w => { const [k, v] = w.split(":"); return k === "label" ? p.labels.nodes.some(l => l.name === v) : k === "author" ? p.author.login === v : k === "base" ? p.baseRefName === v : p.repository.nameWithOwner === v; });
    aliases[name] = { nodes: empty ? [] : open.filter(hit).map(key) };
  }
  return { data: { viewer: { login: "kai-dev" }, rateLimit: { cost: 2, remaining: 4870, limit: 5000, resetAt: new Date(now + 40 * 60_000).toISOString() },
    open: { nodes: empty ? [] : open }, merged: { nodes: empty ? [] : merged }, requested: { nodes: empty ? [] : [open[2]].map(key) }, ...aliases }, ...(errors.length ? { errors } : {}) };
}
/**
 * prs-markdown: #2205's description image, an invented bar chart (plan queries per request, before in grey and after
 * in green, for three endpoints), written as a PNG with zlib so no browser or file in the repo is needed.
 */
async function writePrImages(dir) {
  const zlib = await import("node:zlib");
  const w = 960, h = 400, px = Buffer.alloc(w * h * 4);
  const fill = (x0, y0, x1, y1, [r, g, b]) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const i = (y * w + x) * 4; px[i] = r; px[i + 1] = g; px[i + 2] = b; px[i + 3] = 255; } };
  fill(0, 0, w, h, [246, 247, 249]);
  for (let i = 1; i <= 4; i++) fill(60, 340 - i * 70, w - 40, 341 - i * 70, [226, 229, 234]);
  fill(60, 340, w - 40, 342, [150, 156, 166]);
  [[14, 1], [9, 1], [6, 2]].forEach(([before, after], k) => {
    const x = 120 + k * 280;
    fill(x, 340 - before * 20, x + 70, 340, [140, 150, 168]);
    fill(x + 90, 340 - after * 20, x + 160, 340, [46, 140, 90]);
  });
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) px.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(td)); return Buffer.concat([len, td, crc]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(join(dir, "5c1f0e2a-2205.png"), Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]));
  // prs-images (invariant 443): #2210's invented screenshots, an app's list before and after, a cropped empty state
  // (a review's) and a phone-shaped one (a thread comment's), drawn as plain shapes.
  const png = (file, w, h, draw) => {
    const px = Buffer.alloc(w * h * 4);
    const fill = (x0, y0, x1, y1, [r, g, b]) => { for (let y = Math.max(0, y0); y < Math.min(h, y1); y++) for (let x = Math.max(0, x0); x < Math.min(w, x1); x++) { const i = (y * w + x) * 4; px[i] = r; px[i + 1] = g; px[i + 2] = b; px[i + 3] = 255; } };
    draw(fill);
    const raw = Buffer.alloc((w * 4 + 1) * h);
    for (let y = 0; y < h; y++) px.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
    const hdr = Buffer.alloc(13); hdr.writeUInt32BE(w, 0); hdr.writeUInt32BE(h, 4); hdr[8] = 8; hdr[9] = 6;
    return fs.writeFile(join(dir, file), Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", hdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]));
  };
  const app = (rows, accent, more) => fill => {
    fill(0, 0, 1280, 720, [246, 247, 249]); fill(0, 0, 1280, 64, [255, 255, 255]); fill(0, 64, 1280, 66, [227, 229, 232]);
    fill(32, 22, 52, 42, accent); fill(64, 26, 220, 38, [60, 66, 76]);
    fill(40, 96, 1240, 680, [255, 255, 255]); fill(64, 124, 360, 144, [40, 44, 52]);
    for (let i = 0; i < rows; i++) { const y = 180 + i * 44; fill(64, y, 1216, y + 1, [238, 240, 243]); fill(64, y + 14, 300, y + 28, [90, 96, 108]); fill(420, y + 14, 640, y + 28, [160, 166, 176]); fill(1060, y + 10, 1140, y + 32, i % 3 === 2 ? [251, 228, 228] : [227, 244, 234]); }
    if (more) { fill(64, 636, 1216, 637, [238, 240, 243]); fill(560, 648, 720, 672, accent); }
  };
  // comment-images (invariant 490): a review bot's invented buttons and badge, as its own hosts serve them.
  await fs.writeFile(join(dir, "fix-with-acme.svg"), COMMENT_BUTTON_SVG("Fix with Acme", "#24292f"));
  await fs.writeFile(join(dir, "severity-high.svg"), COMMENT_BADGE_SVG);
  await png("open-in-acme.png", 236, 64, fill => { fill(0, 0, 236, 64, [52, 92, 196]); fill(4, 4, 232, 60, [62, 108, 222]); fill(24, 20, 48, 44, [255, 255, 255]); for (let i = 0; i < 5; i++) fill(64 + i * 30, 26, 64 + i * 30 + 22, 38, [232, 238, 252]); });
  await png("9001-7e3a1c20-4b6d-4f1e-9a2b-3c4d5e6f2210.png", 1280, 720, app(11, [180, 186, 196], false));
  await png("after-2210", 1280, 720, app(6, [46, 140, 90], true));
  await png("9002-8f4b2d31-5c7e-4a2f-8b3c-4d5e6f702210.png", 900, 500, fill => { fill(0, 0, 900, 500, [255, 255, 255]); fill(0, 0, 900, 56, [246, 247, 249]); fill(330, 170, 570, 330, [236, 238, 242]); fill(370, 360, 530, 380, [120, 126, 136]); fill(0, 470, 900, 500, [220, 60, 60]); });
  await png("9003-9a5c3e42-6d8f-4b3a-9c4d-5e6f70812210.png", 600, 1000, fill => { fill(0, 0, 600, 1000, [246, 247, 249]); fill(0, 0, 600, 90, [255, 255, 255]); for (let i = 0; i < 8; i++) fill(24, 120 + i * 100, 576, 200 + i * 100, [255, 255, 255]); fill(24, 120, 576, 200, [253, 240, 220]); });
}
/** prs-markdown (invariant 374): #2205's description holds GitHub's extras, a table, a task list and a <details>. */
const PRS_MARKDOWN_BODY = [
  "Plan lookups hit the database on every call in a request; this caches the plan for the request's lifetime.", "",
  "## Numbers", "",
  "| Endpoint | Before | After | Change |", "| :--- | ---: | ---: | :---: |",
  "| `GET /invoices` | 182 ms | 121 ms | **-34%** |", "| `GET /usage` | 96 ms | 71 ms | -26% |",
  "| `POST /seats` (adds a seat, then reads the plan again to check the new limit) | 240 ms | 233 ms | -3% |", "",
  "![Plan queries per request, before and after](https://github.com/user-attachments/assets/5c1f0e2a-2205)", "",
  "## Checklist", "",
  "- [x] Clear the cache at the end of each request", "- [x] Test a plan change in the middle of a request", "- [ ] Watch the hit rate on staging for a day", "",
  "<details>", "<summary>Query log, before and after</summary>", "",
  "```", "before: 14 plan queries per /invoices request", "after:   1 plan query per /invoices request", "```", "",
  "The other endpoints drop the same way.", "</details>", "",
  "<!-- the PR template's hint, never shown -->", "Rollout: behind `PLAN_CACHE`, on for staging first.",
].join("\n");
/** prs-facts (invariant 376): #334's facts ride the pane's read: assignees, the issue it closes, every check on its head. */
function prsFacts(number) {
  // pr-sheet-detail (invariant 377): the sheet's #142 shows only what the detail read alone knows (Linked, Assignees);
  // its passing check stays the sheet's own line, never a second Checks block.
  if (number === 142) return {
    assignees: { nodes: [{ login: "rin-park", name: "Rin Park" }] },
    closingIssuesReferences: { nodes: [{ number: 88, title: "Retries hammer a card that was declined", url: "https://github.com/example/app/issues/88", state: "OPEN", repository: { nameWithOwner: "example/app" } }] },
    commits: { nodes: [{ commit: { statusCheckRollup: { contexts: { totalCount: 1, nodes: [{ __typename: "CheckRun", name: "unit", status: "COMPLETED", conclusion: "SUCCESS", detailsUrl: "https://ci.example.com/runs/unit" }] } } } }] },
  };
  if (number !== 334) return { assignees: { nodes: [] }, closingIssuesReferences: { nodes: [] }, commits: { nodes: [] } };
  const run = (name, status, conclusion) => ({ __typename: "CheckRun", name, status, conclusion, detailsUrl: `https://ci.example.com/runs/${name}` });
  return {
    headRefName: "kai/acme-41-lazy-charts",
    assignees: { nodes: [{ login: "kai-dev", name: "Kai Doe" }, { login: "omar-s", name: "Omar Saleh" }] },
    closingIssuesReferences: { nodes: [{ number: 290, title: "Charts load on every page", url: "https://github.com/example/web/issues/290", state: "OPEN", repository: { nameWithOwner: "example/web" } }] },
    commits: { nodes: [{ commit: { statusCheckRollup: { contexts: { totalCount: 3, nodes: [run("lint", "COMPLETED", "SUCCESS"), run("test", "COMPLETED", "FAILURE"), run("build", "IN_PROGRESS", null)] } } } }] },
  };
}
/**
 * prs-images (invariant 443): #2210 on a private repository: its description's before/after screenshots under an
 * appendix (an attachment GitHub signs, and a bucket's image GitHub draws through camo), a review with an image and a
 * thread comment with one. Ids, hosts and words are invented.
 */
const PRS_IMAGES_ON = only.includes("prs-images");
const IMG_IDS = { before: "7e3a1c20-4b6d-4f1e-9a2b-3c4d5e6f2210", review: "8f4b2d31-5c7e-4a2f-8b3c-4d5e6f702210", thread: "9a5c3e42-6d8f-4b3a-9c4d-5e6f70812210" };
const IMG_SIGNED = (k, n) => `https://private-user-images.githubusercontent.com/1/${n}-${IMG_IDS[k]}.png?jwt=fixture-signed-${n}`;
const IMG_BUCKET = "https://storage.acme-shots.test/pr-shots/after-2210.png?Expires=1900000000&Signature=fixture";
const IMG_CAMO = "https://camo.githubusercontent.com/4f1d2e/after-2210";
const PRS_IMAGES_BODY = [
  "Webhook deliveries that fail now retry with backoff, and the delivery list loads a page of 50 at a time.", "",
  "## Appendix: before and after", "", "### Before", "",
  `<img width="1280" alt="Delivery list before: every row at once" src="https://github.com/user-attachments/assets/${IMG_IDS.before}">`, "",
  "### After", "", `![Delivery list after: the first page of 50](${IMG_BUCKET})`, "",
  "Ran the suite and replayed 40 failed deliveries from staging.",
].join("\n");
const PRS_IMAGES_HTML = `<p>Webhook deliveries…</p><h2>Appendix: before and after</h2><h3>Before</h3><p><a href="${IMG_SIGNED("before", 9001)}"><img width="1280" alt="Delivery list before: every row at once" src="${IMG_SIGNED("before", 9001)}"></a></p>`
  + `<h3>After</h3><p><a href="${IMG_CAMO}"><img src="${IMG_CAMO}" alt="Delivery list after: the first page of 50" data-canonical-src="${IMG_BUCKET.replace(/&/g, "&amp;")}"></a></p><p>Ran the suite…</p>`;
const prsImagesReview = () => ({ nodes: [{ id: "PRR_shots", body: `The empty state is cut off at the bottom:\n\n![Empty state, cropped at the bottom](https://github.com/user-attachments/assets/${IMG_IDS.review})`,
  bodyHTML: `<p>The empty state is cut off at the bottom:</p><p><img src="${IMG_SIGNED("review", 9002)}" alt="Empty state, cropped at the bottom"></p>`, state: "COMMENTED", url: "https://github.com/example/app/pull/2210#pullrequestreview-91",
  submittedAt: new Date(Date.now() - 40 * 60_000).toISOString(), author: { login: "rin-q", name: "Rin Quill" } }] });
const prsImagesThreads = () => ({ totalCount: 1, pageInfo: { hasNextPage: false, endCursor: null }, nodes: [{ id: "PRRT_shots", isResolved: false, isOutdated: false, path: "web/deliveries/list.tsx", line: 48, viewerCanReply: true, viewerCanResolve: true, viewerCanUnresolve: false,
  comments: { totalCount: 1, nodes: [{ id: "PRRC_shots", body: `On a phone the first row sits under the header:\n\n![Delivery list on a phone](https://github.com/user-attachments/assets/${IMG_IDS.thread})`,
    bodyHTML: `<p>On a phone the first row sits under the header:</p><p><img src="${IMG_SIGNED("thread", 9003)}" alt="Delivery list on a phone"></p>`, createdAt: new Date(Date.now() - 30 * 60_000).toISOString(), url: "https://github.com/example/app/pull/2210#discussion_r91", author: { login: "omar-s", name: "Omar Saleh" } }] } }] });
/**
 * comment-images (invariant 490, every-comment-image-renders): #2210's Conversation as a review bot writes it: a
 * summary whose buttons are images inside links (an SVG and a PNG, `<a><picture><img>`), and an inline comment that
 * opens with an SVG severity badge. GitHub draws each through camo; the fake hosts serve them. Hosts and words invented.
 */
const COMMENT_IMAGES_ON = only.includes("comment-images");
const COMMENT_BADGE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="20" role="img" aria-label="severity: high"><title>severity: high</title><linearGradient id="s" x2="0" y2="100%"><stop offset="0" stop-color="#bbb" stop-opacity=".1"/><stop offset="1" stop-opacity=".1"/></linearGradient><clipPath id="r"><rect width="96" height="20" rx="3" fill="#fff"/></clipPath><g clip-path="url(#r)"><rect width="55" height="20" fill="#555"/><rect x="55" width="41" height="20" fill="#d73a4a"/><rect width="96" height="20" fill="url(#s)"/></g><g fill="#fff" text-anchor="middle" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" font-size="11"><text x="27.5" y="14">severity</text><text x="75.5" y="14">high</text></g></svg>`;
const COMMENT_BUTTON_SVG = (label, fill) => `<svg xmlns="http://www.w3.org/2000/svg" width="236" height="64" viewBox="0 0 118 32"><rect width="118" height="32" rx="6" fill="${fill}"/><rect x="10" y="9" width="14" height="14" rx="3" fill="#fff" fill-opacity=".85"/><text x="31" y="20.5" fill="#fff" font-family="DejaVu Sans,Verdana,sans-serif" font-size="11" font-weight="600">${label}</text></svg>`;
const COMMENT_FIX = "https://assets.acme-bot.test/buttons/fix-with-acme.svg";
const COMMENT_OPEN = "https://assets.acme-bot.test/buttons/open-in-acme.png";
const COMMENT_BADGE = "https://badges.acme-shields.test/badge/severity-high.svg?style=flat&label=severity";
const COMMENT_CAMO = file => `https://camo.githubusercontent.com/c0ffee/${file}`;
const commentImagesReview = () => ({ nodes: [{ id: "PRR_bot", body: [
  "### Acme Review found 1 potential issue", "", "<!-- acme-review:run=7 -->",
  "Retries on a declined card never back off, so a burst of declines hammers the payment provider.", "",
  `<a href="https://review.acme-bot.test/fix?pr=2210&amp;run=7"><picture><source media="(prefers-color-scheme: dark)" srcset="https://assets.acme-bot.test/buttons/fix-with-acme-dark.svg"><img alt="Fix with Acme" src="${COMMENT_FIX}"></picture></a> <a href="https://review.acme-bot.test/open?pr=2210"><img alt="Open in Acme" src="${COMMENT_OPEN}"></a>`,
].join("\n"),
  bodyHTML: `<h3>Acme Review found 1 potential issue</h3><p>Retries on a declined card never back off, so a burst of declines hammers the payment provider.</p><p><a href="https://review.acme-bot.test/fix?pr=2210&amp;run=7" rel="nofollow"><picture><source media="(prefers-color-scheme: dark)" srcset="${COMMENT_CAMO("fix-with-acme-dark.svg")}"><img alt="Fix with Acme" src="${COMMENT_CAMO("fix-with-acme.svg")}" data-canonical-src="${COMMENT_FIX}"></picture></a> <a href="https://review.acme-bot.test/open?pr=2210" rel="nofollow"><img alt="Open in Acme" src="${COMMENT_CAMO("open-in-acme.png")}" data-canonical-src="${COMMENT_OPEN}"></a></p>`,
  state: "COMMENTED", url: "https://github.com/example/app/pull/2210#pullrequestreview-93", submittedAt: new Date(Date.now() - 40 * 60_000).toISOString(), author: { login: "acme-review" } }] });
const commentImagesThreads = () => ({ totalCount: 1, pageInfo: { hasNextPage: false, endCursor: null }, nodes: [{ id: "PRRT_bot", isResolved: false, isOutdated: false, path: "server/deliveries/retry.ts", line: 31, viewerCanReply: true, viewerCanResolve: true, viewerCanUnresolve: false,
  comments: { totalCount: 1, nodes: [{ id: "PRRC_bot", body: `![High severity](${COMMENT_BADGE}) **Retries never back off**\n\nA declined card is retried at once, every time. Wait \`2 ** attempt\` seconds between tries.`,
    bodyHTML: `<p><a target="_blank" rel="noopener noreferrer nofollow" href="${COMMENT_CAMO("severity-high.svg")}"><img src="${COMMENT_CAMO("severity-high.svg")}" alt="High severity" data-canonical-src="${COMMENT_BADGE.replace(/&/g, "&amp;")}"></a> <strong>Retries never back off</strong></p><p>A declined card…</p>`,
    createdAt: new Date(Date.now() - 38 * 60_000).toISOString(), url: "https://github.com/example/app/pull/2210#discussion_r93", author: { login: "acme-review" } }] } }] });
/** prs only: the pane's description (server/pr-inbox.ts detail), with one image GitHub would sign. */
function prsDetailReply(number) {
  if (COMMENT_IMAGES_ON && number === 2210) {
    const files = PRS_FILES.get(number) ?? [];
    return { data: { repository: { pullRequest: { body: "Webhook deliveries that fail now retry with backoff.", bodyHTML: "<p>Webhook deliveries that fail now retry with backoff.</p>", headRefOid: `7d1e${number}a`, reviewThreads: commentImagesThreads(), submitted: commentImagesReview(), ...prsFacts(number),
      files: { totalCount: files.length, pageInfo: { hasNextPage: false, endCursor: null }, nodes: files.map(([path, changeType, additions, deletions]) => ({ path, changeType, additions, deletions })) } } } } };
  }
  if (PRS_IMAGES_ON && number === 2210) {
    const files = PRS_FILES.get(number) ?? [];
    return { data: { repository: { pullRequest: { body: PRS_IMAGES_BODY, bodyHTML: PRS_IMAGES_HTML, headRefOid: `7d1e${number}a`, reviewThreads: prsImagesThreads(), submitted: prsImagesReview(), ...prsFacts(number),
      files: { totalCount: files.length, pageInfo: { hasNextPage: false, endCursor: null }, nodes: files.map(([path, changeType, additions, deletions]) => ({ path, changeType, additions, deletions })) } } } } };
  }
  const id = `5c1f0e2a-${number}`;
  const body = prsBody(number);
  const html = number === 2210 || number === 2205 ? `<p>…</p><img src="https://private-user-images.githubusercontent.com/1/${id}.png?jwt=fixture-signed" alt="${number === 2210 ? "Delivery log with retries" : "Plan queries per request, before and after"}">` : "<p>A short change.</p>";
  const files = PRS_FILES.get(number) ?? [];
  return { data: { repository: { pullRequest: { ...prsRowFields(number), body, bodyHTML: html, headRefOid: `7d1e${number}a`, viewerDidAuthor: number === 142 || undefined, reviewThreads: prsThreads(number), submitted: prsSubmitted(number), ...prsFacts(number),
    files: { totalCount: files.length, pageInfo: { hasNextPage: false, endCursor: null }, nodes: files.map(([path, changeType, additions, deletions]) => ({ path, changeType, additions, deletions })) } } } } };
}
/**
 * The list row a PR's detail read carries (invariant 462): the search's own node, its commits as `rowCommits`; a PR the
 * page doesn't list (pr-hover's #246 and #2299) gets an invented one on the same shape.
 */
const PRS_UNLISTED = { 170: ["Sign outgoing webhook payloads", "kai-dev", "Kai Doe"], 246: ["Export the audit log as CSV", "kai-dev", "Kai Doe"], 2299: ["Drop the legacy CSV importer", "omar-s", "Omar Saleh"] };
function prsRowFields(number) {
  const known = PRS_KNOWN.get(`PR_example/app#${number}`);
  const extra = PRS_UNLISTED[number];
  const base = known ?? (extra && [...PRS_KNOWN.values()].find(n => n.state === "OPEN"));
  if (!base) return {};
  const node = known ? base : { ...base, number, id: `PR_example/app#${number}`, title: extra[0], url: `https://github.com/example/app/pull/${number}`, author: { login: extra[1], name: extra[2] },
    headRefName: `${extra[1]}/change-${number}`, headRefOid: `7d1e${number}a`, reviewRequests: { nodes: [] }, latestReviews: { nodes: [] }, reviewDecision: "REVIEW_REQUIRED", mergeStateStatus: "BLOCKED", labels: { nodes: [] } };
  return { ...node, rowCommits: node.commits };
}
const PRS_BODY_LONG = (number) => [`Moves the ${number === 246 ? "audit log export" : "CSV importer"} onto the shared job runner.`, "", "## What changes", "",
  ...Array.from({ length: 14 }, (_, i) => `- Step ${i + 1}: a line that keeps the description long enough to scroll inside the preview.`), "", "## Testing", "", "Ran the suite twice on a copy of staging."].join("\n");
function prsBody(number) {
  const id = `5c1f0e2a-${number}`;
  if (PRS_UNLISTED[number] && only.includes("pr-hover")) return PRS_BODY_LONG(number);
  return number === 2205 ? PRS_MARKDOWN_BODY : number === 142 ? PR_SHEET_BODY : number === 2210
    ? `Webhook deliveries that fail now retry with backoff: 1 min, 5 min, then every 30 min for a day.\n\n## What changes\n\n- A failed delivery goes to the retry queue instead of the dead-letter table.\n- The delivery log shows each attempt and its status.\n- \`WEBHOOK_RETRY_MAX\` caps the attempts (default 12).\n\n![Delivery log with retries](https://github.com/user-attachments/assets/${id})\n\n## Testing\n\nRan the suite and replayed 40 failed deliveries from staging.`
    : `A short change. See the commits for details.`;
}
/** prs-review (invariant 384): the reviews the fake GitHub took, so a shot can check the one body it got. */
const PRS_REVIEWS_SENT = [];
/** Pushes made after the fixture's own time, by PR number (ms): a review sent in one theme's pass is older than it. */
const PRS_PUSHED = {};
function prsReviewWrite(query, variables) {
  if (/addPullRequestReview\(/.test(query)) {
    PRS_REVIEWS_SENT.push({ ...variables, commit: /commitOID: "([0-9a-f]+)"/.exec(query)?.[1], event: /event: (\w+)/.exec(query)?.[1] });
    const n = /PR_(\d+)/.exec(String(variables?.pr))?.[1] ?? "0";
    return { data: { addPullRequestReview: { pullRequestReview: { id: `PRR_${PRS_REVIEWS_SENT.length}`, url: `https://github.com/example/app/pull/${n}#pullrequestreview-${PRS_REVIEWS_SENT.length}`, state: /event: COMMENT\b/.test(query) ? "COMMENTED" : /event: APPROVE\b/.test(query) ? "APPROVED" : "CHANGES_REQUESTED" } } } };
  }
  return { data: null, errors: [{ message: "Could not resolve to a node with the global id." }] };
}
/**
 * prs only: the pane's review threads (invariant 329), kept in memory so a reply or resolve from a shot shows in the
 * next read. #2201 (kai-dev's own, returned with changes) has two open threads from Dana and one resolved.
 */
/**
 * prs only: the pane's changed files (invariant 331). #2201 has 14 (+310 −96, its row's numbers); its patches come from
 * the REST files page (prsHandle), and an image and a renamed file have none, as GitHub sends them.
 */
const PRS_FILES = new Map([[142, [
  ["src/billing/retry.ts", "MODIFIED", 64, 18], ["src/billing/dunning.ts", "ADDED", 41, 0], ["src/billing/backoff.ts", "ADDED", 27, 0],
  ["test/billing/retry.test.ts", "MODIFIED", 38, 6], ["docs/billing.md", "MODIFIED", 9, 2],
]], [2201, [
  ["src/audit/writer.ts", "MODIFIED", 96, 35], ["src/audit/queue.ts", "ADDED", 88, 0], ["src/audit/flush.ts", "MODIFIED", 34, 12],
  ["src/audit/index.ts", "MODIFIED", 6, 2], ["src/http/middleware/audit.ts", "MODIFIED", 18, 25], ["src/http/routes/admin.ts", "MODIFIED", 4, 9],
  ["src/config/defaults.ts", "MODIFIED", 3, 1], ["docs/audit.md", "MODIFIED", 22, 4], ["test/audit/writer.test.ts", "ADDED", 31, 0],
  ["test/audit/queue.test.ts", "ADDED", 6, 0], ["test/http/audit.test.ts", "MODIFIED", 2, 3], ["src/audit/legacy-sink.ts", "DELETED", 0, 5],
  ["src/audit/README.md", "RENAMED", 0, 0], ["docs/img/audit-flow.png", "ADDED", 0, 0],
]]]);
const PRS_PATCHES = {
  // prs-files-tree (invariant 434): more languages for the highlighted shots; invented code.
  "src/billing/retry.ts": "@@ -8,14 +8,22 @@ import { schedule } from \"./backoff\";\n /** Declines the bank may take back on a second try. */\n-const SOFT = [\"insufficient_funds\", \"processing_error\"];\n+const SOFT = new Set([\"insufficient_funds\", \"processing_error\", \"try_again_later\"]);\n+const MAX_ATTEMPTS = 4; // then dunning takes over\n \n export async function retryCharge(charge: Charge, attempt = 1): Promise<RetryResult> {\n-  if (!SOFT.includes(charge.declineCode)) return { kind: \"final\" };\n+  if (!SOFT.has(charge.declineCode) || attempt > MAX_ATTEMPTS) return { kind: \"final\", attempts: attempt - 1 };\n   const delay = schedule(attempt);\n-  await sleep(delay);\n+  /* Jitter keeps a burst of declines from\n+     retrying in the same second. */\n+  await sleep(delay + Math.round(Math.random() * 250));\n   const result = await gateway.charge({ customer: charge.customer, amount: charge.amount, currency: charge.currency, idempotencyKey: `${charge.id}:retry:${attempt}` });\n   return result.ok ? { kind: \"paid\", attempts: attempt } : retryCharge({ ...charge, declineCode: result.code }, attempt + 1);\n }",
  "src/http/middleware/audit.ts": "@@ -1,9 +1,7 @@\n-import { db } from \"../../db\";\n+import { audit } from \"../../audit\";\n \n export function auditMiddleware(req: Request, res: Response, next: NextFunction) {\n   res.on(\"finish\", () => {\n-    void db.insert(\"audit_log\", { path: req.path, status: res.statusCode, at: Date.now() });\n+    audit.write({ path: req.path, status: res.statusCode, at: Date.now() });\n   });\n   next();\n }",
  "src/audit/flush.ts": "@@ -1,12 +1,18 @@\n import { log } from \"../log\";\n \n-const FLUSH_EVERY = 5_000;\n+const FLUSH_INTERVAL_MS = 2_000;\n+const FLUSH_AT = 500; // entries\n \n export function startFlush(queue: AuditQueue, write: Write) {\n-  return setInterval(() => queue.drain(write), FLUSH_EVERY);\n+  const timer = setInterval(async () => {\n+    const dropped = queue.takeDropped();\n+    if (dropped > 0) log.warn(`audit queue full: dropped ${dropped} entries`);\n+    await queue.drain(write);\n+  }, FLUSH_INTERVAL_MS);\n+  queue.onSize(FLUSH_AT, () => void queue.drain(write));\n+  return timer;\n }",
  "docs/audit.md": "@@ -3,6 +3,12 @@\n # Audit log\n \n-Every request writes one row to `audit_log` before it answers.\n+Every request hands one entry to the audit queue and answers at once.\n+\n+## Flushing\n+\n+- The queue flushes every **2 seconds** or at 500 entries.\n+- A full queue drops new entries and counts them (`takeDropped`).",
  "src/audit/writer.ts": "@@ -12,18 +12,24 @@ import { AuditQueue } from \"./queue\";\n export class AuditWriter {\n-  constructor(private readonly db: Db) {}\n+  private dropped = 0;\n+  constructor(private readonly db: Db, private readonly queue = new AuditQueue()) {}\n \n   /** Called on every request. */\n   write(entry: AuditEntry) {\n-    return this.db.insert(\"audit_log\", entry);\n+    // Off the request path: the queue flushes in the background.\n+    if (!this.queue.push(entry)) this.dropped++;\n   }\n \n+  /** Entries the full queue turned away since the last flush. */\n+  takeDropped() {\n+    const n = this.dropped;\n+    this.dropped = 0;\n+    return n;\n+  }\n+\n   async close() {\n-    await this.db.flush();\n+    await this.queue.drain((batch) => this.db.insertMany(\"audit_log\", batch));\n   }\n }",
  "src/audit/queue.ts": "@@ -0,0 +1,12 @@\n+export class AuditQueue {\n+  private items: AuditEntry[] = [];\n+  constructor(private readonly max = 10_000) {}\n+  push(entry: AuditEntry) {\n+    if (this.items.length >= this.max) return false;\n+    this.items.push(entry);\n+    return true;\n+  }\n+  async drain(write: (batch: AuditEntry[]) => Promise<void>) {\n+    const batch = this.items.splice(0);\n+    if (batch.length) await write(batch);\n+  }\n+}",
};
const PRS_THREADS = new Map();
function prsThreadList(number) {
  if (!PRS_THREADS.has(number)) {
    const iso = hoursAgo => new Date(BASE + VIEW - hoursAgo * 3600_000).toISOString();
    const c = (id, login, name, body, h) => ({ id, body, createdAt: iso(h), url: `https://github.com/example/app/pull/${number}#discussion_${id}`, author: { login, name } });
    const t = (id, o) => ({ id, isResolved: false, isOutdated: false, line: null, viewerCanReply: true, viewerCanResolve: true, viewerCanUnresolve: true, ...o });
    if (number === 142) {
      PRS_THREADS.set(142, [
        t("PRRT_b1", { path: "src/billing/retry.ts", line: 41, comments: [
          c("c31", "rin-q", "Rin Quill", "Should a `card_declined` retry at all? The bank already said no.", 2.4),
          c("c32", "kai-dev", "Kai Doe", "Only soft declines retry; hard ones go straight to dunning. I'll name the two lists.", 2.1),
        ] }),
        t("PRRT_b2", { path: "src/billing/backoff.ts", line: 12, isResolved: true, comments: [c("c41", "rin-q", "Rin Quill", "Cap the delay at a day?", 5)] }),
      ]);
      return PRS_THREADS.get(142);
    }
    // prs-links (invariant 422): a review bot's comments on #2205, each a link whose words are an image and its label
    // over several lines, once from an <img> tag and once as Markdown, as review bots write them.
    if (number === 2205 && only.includes("prs-links")) {
      const long = "https://review-bot.example.com/open?action=fix-all&repo=example%2Fapp&pr=2205&run=7f3e91c4&files=src%2Fplans%2Fcache.ts%2Csrc%2Fplans%2Flookup.ts&token=c2FtcGxlLXRva2VuLW9ubHktZm9yLWEtcmVuZGVy";
      PRS_THREADS.set(2205, [
        t("PRRT_l1", { path: "src/plans/cache.ts", line: 27, comments: [
          c("c51", "review-bot", "Review Bot", `The cache is never cleared when a request throws.\n\n[\n<img alt="Fix All in Editor" src="https://review-bot.example.com/badges/fix-all.svg" width="120" height="28"> Fix All in Editor\n](${long})\n\n<sub>Made by *the review helper for **Review Bot***</sub>`, 1.2),
        ] }),
        t("PRRT_l2", { path: "src/plans/lookup.ts", line: 9, comments: [
          c("c61", "review-bot", "Review Bot", `\`plan\` can be undefined here.\n\n[\n![Fix in Editor](https://review-bot.example.com/badges/fix.svg) Fix in Editor\n](${long.replace("fix-all", "fix")})`, 1.1),
        ] }),
      ]);
      return PRS_THREADS.get(2205);
    }
    PRS_THREADS.set(number, number !== 2201 ? [] : [
      t("PRRT_a1", { path: "src/audit/writer.ts", line: 58, comments: [
        c("c11", "dana-l", "Dana Lee", "If the queue is full this drops the entry silently. Can we count drops and log once a minute?", 4.2),
        c("c12", "kai-dev", "Kai Doe", "Yes. I'll add a `dropped` counter and log it from the flush loop.", 3.8),
      ] }),
      t("PRRT_a2", { path: "src/audit/queue.ts", line: 112, comments: [
        c("c21", "dana-l", "Dana Lee", "Nit: `flushEvery` reads like a count. `flushIntervalMs`?", 4.1),
      ] }),
      t("PRRT_a3", { path: "src/routes/admin.ts", isResolved: true, isOutdated: true, comments: [
        c("c31", "dana-l", "Dana Lee", "This import isn't used any more.", 5),
        c("c32", "kai-dev", "Kai Doe", "Removed.", 4.6),
      ] }),
    ]);
  }
  return PRS_THREADS.get(number);
}
const prsThreads = number => { const nodes = prsThreadList(number); return { totalCount: nodes.length, pageInfo: { hasNextPage: false, endCursor: null }, nodes: nodes.map(n => ({ ...n, comments: { totalCount: n.comments.length, nodes: n.comments } })) }; };
function prsThreadWrite(query, variables) {
  const thread = [...PRS_THREADS.values()].flat().find(t => t.id === variables?.thread);
  if (!thread) return { data: null, errors: [{ message: "Could not resolve to a node with the global id." }] };
  if (/addPullRequestReviewThreadReply/.test(query)) {
    const comment = { id: `c${Date.now()}`, body: variables.body, createdAt: new Date(BASE + VIEW).toISOString(), url: "https://github.com/example/app/pull/2201", author: { login: "kai-dev", name: "Kai Doe" } };
    thread.comments.push(comment);
    return { data: { addPullRequestReviewThreadReply: { comment } } };
  }
  thread.isResolved = !/unresolveReviewThread/.test(query);
  return { data: { [thread.isResolved ? "resolveReviewThread" : "unresolveReviewThread"]: { thread: { id: thread.id, isResolved: thread.isResolved } } } };
}
/** pr-sheet-detail (invariant 377): #142's description in the workspace PR sheet; invented words. */
const PR_SHEET_BODY = `Failed charges retry with exponential backoff, then the dunning email goes out after the last retry.

## What changes

- Soft declines (\`insufficient_funds\`, network errors) retry at 1 h, 6 h and 24 h.
- Hard declines skip the retries and go straight to dunning.
- The dunning email names the amount and links to the billing page.

## How to check

1. Run \`npm test -- billing\`.
2. In staging, fail a charge with the test card ending 0341 and watch the retry log.`;
/**
 * prs-instant (invariant 398, `the-pr-page-opens-on-its-last-list`): the Pull requests page opened right after the
 * worker restarts (a plugin reload) while GitHub's search is slow (PRS_SLOW_MS, as live's 10-20 s). The page draws its
 * last list at once with when it was read; before 398 it sat on "Not read yet" for the whole search. Writes
 * prs-instant.json (rows on screen, the header's words, ms from the page opening to its first rows).
 */
let PRS_SLOW_MS = 0;
async function prsSlowHandle(req) {
  if (PRS_SLOW_MS && req.path === "graphql" && /\bopen: search\(/.test(req.body?.query ?? "")) await new Promise(r => setTimeout(r, PRS_SLOW_MS));
  return prsHandle(req);
}
/** prs-steady (invariant 489): the page's search waits on the scene's gate (PRS_FIXTURE.steady.gate) once it is armed. */
async function prsSteadyHandle(req) {
  if (PRS_FIXTURE.steady.gate && req.path === "graphql" && isPageSearch(req.body?.query ?? "")) await PRS_FIXTURE.steady.gate.promise;
  return prsHandle(req);
}
/**
 * prs-load (invariant 483, `prs-open-pr-first`): how fast the Pull requests page shows the open PR and the list, with
 * the fake GitHub answering every GraphQL call after 600-900 ms (as live GitHub does). `--prs-load-case` picks one per
 * run, since "cold" means a fresh daemon: `deep` (the page opened on a PR's link), `press` (a question's PR link pressed
 * on Home), `hover` (the same link hovered until its preview is read, then pressed), `strip` (frames of a cold deep link)
 * and `shots` (the loading states held: the list while the PR is shown, the PR while the list is shown, then loaded).
 * Each timing case runs cold (nothing read yet, a fresh page), warm (again, the daemon warm) and restart (after a plugin
 * reload: the worker fresh, its last list on disk). A probe in the page records, each frame, when the open PR's title
 * and description and the list's rows first show, and the layout shift (CLS) on the way. Writes prs-load-<case>.json.
 */
const PRS_LOAD_CASE = arg("--prs-load-case", "deep");
const PRS_LOAD_LOG = [];
const PRS_LOAD_HOLD = { list: null, detail: new Map(), paths: [] };
let prsLoadSeed = 7;
const prsLoadDelay = () => { prsLoadSeed = (prsLoadSeed * 48271) % 2147483647; return 600 + Math.round((prsLoadSeed / 2147483647) * 300); };
// shots: the list's first read is held from the start, so nothing reads it before the first state is shown.

async function prsLoadHandle(req) {
  if (req.path === "graphql" && typeof req.body?.query === "string") {
    const q = req.body.query;
    const kind = isPageSearch(q) ? "search" : isNodesRead(q) ? "nodes" : /\bbodyHTML\b/.test(q) ? "detail" : "other";
    const number = kind === "detail" ? Number(/pullRequest\(number: (\d+)\)/.exec(q)?.[1]) : null;
    // A held read is answered before the worker's own 25 s abort, so it never fails.
    // The failed-first-read case: the list's reads fail as GitHub's 502 does.
    if ((kind === "search" || kind === "nodes") && PRS_LOAD_HOLD.fail) return { status: 502, body: { message: "Server Error" } };
    if ((kind === "search" || kind === "nodes") && PRS_LOAD_HOLD.list) await Promise.race([PRS_LOAD_HOLD.list.promise, new Promise(r => setTimeout(r, 20_000))]);
    if (kind === "detail" && PRS_LOAD_HOLD.detail.has(number)) await PRS_LOAD_HOLD.detail.get(number).promise;
    const start = Date.now(); const ms = prsLoadDelay();
    await new Promise(r => setTimeout(r, ms));
    PRS_LOAD_LOG.push({ at: start, kind, number, ms: Date.now() - start });
  } else { const held = PRS_LOAD_HOLD.paths.find(p => p.re.test(req.path ?? "")); if (held) await held.hold.promise; }
  const res = await prsHandle(req);
  // PRS_LOAD_SAMELOGIN=1: GitHub's viewer is the host gh account (fixture-kai), as with real gh, instead of kai-dev.
  if (process.env.PRS_LOAD_SAMELOGIN && res && res.body !== undefined) return { ...res, body: JSON.parse(JSON.stringify(res.body).replaceAll('"kai-dev"', '"fixture-kai"')) };
  return res;
}
/** pr-sheet and gallery: only the PR detail's read (bodyHTML), so the sheet shows its description, nothing else moves. */
function prsDetailOnly({ path, body }) {
  return path === "graphql" && typeof body?.query === "string" && /\bbodyHTML\b/.test(body.query) ? prsHandle({ path, body }) : undefined;
}
const PRS_KNOWN = new Map();
/** prs-limit: while set (epoch ms), the fake answers the pane's read with GitHub's GraphQL limit until this reset. */
let PRS_LIMIT_RESET = 0;
let PRS_SEARCH_LIMITED = 0;
/** The fake GitHub's handle for prs: the page's search and its descriptions; everything else falls through to the fixture gh. */
/** prs-review (invariant 386): the invented "delivery log" screenshot #2210's description shows, as PNG bytes once drawn. */
const PRS_IMAGE_SVG = "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"960\" height=\"540\" viewBox=\"0 0 960 540\" font-family=\"Helvetica, Arial, sans-serif\">\n  <rect width=\"960\" height=\"540\" fill=\"#f6f7f9\"/>\n  <rect x=\"0\" y=\"0\" width=\"960\" height=\"56\" fill=\"#ffffff\"/>\n  <line x1=\"0\" y1=\"56\" x2=\"960\" y2=\"56\" stroke=\"#e3e5e8\"/>\n  <circle cx=\"32\" cy=\"28\" r=\"10\" fill=\"#5b6ee1\"/>\n  <text x=\"54\" y=\"34\" font-size=\"18\" font-weight=\"700\" fill=\"#1d2126\">Acme Hooks</text>\n  <text x=\"200\" y=\"34\" font-size=\"15\" fill=\"#6b7280\">Endpoints</text>\n  <text x=\"300\" y=\"34\" font-size=\"15\" fill=\"#1d2126\" font-weight=\"700\">Delivery log</text>\n  <text x=\"420\" y=\"34\" font-size=\"15\" fill=\"#6b7280\">Settings</text>\n  <rect x=\"32\" y=\"80\" width=\"896\" height=\"430\" rx=\"10\" fill=\"#ffffff\" stroke=\"#e3e5e8\"/>\n  <text x=\"56\" y=\"116\" font-size=\"20\" font-weight=\"700\" fill=\"#1d2126\">Deliveries</text>\n  <rect x=\"760\" y=\"96\" width=\"144\" height=\"30\" rx=\"6\" fill=\"#eef0f3\"/>\n  <text x=\"776\" y=\"116\" font-size=\"13\" fill=\"#4b5563\">Last 24 hours \u25be</text>\n  <g font-size=\"12\" fill=\"#6b7280\" font-weight=\"700\">\n    <text x=\"56\" y=\"160\">EVENT</text><text x=\"300\" y=\"160\">ENDPOINT</text><text x=\"560\" y=\"160\">STATUS</text><text x=\"690\" y=\"160\">ATTEMPTS</text><text x=\"820\" y=\"160\">LAST TRY</text>\n  </g>\n  <line x1=\"56\" y1=\"172\" x2=\"904\" y2=\"172\" stroke=\"#e3e5e8\"/>\n  <g font-size=\"14\" fill=\"#1d2126\">\n    <text x=\"56\" y=\"204\">invoice.paid</text><text x=\"300\" y=\"204\">hooks.acme.test/pay</text><text x=\"690\" y=\"204\">3 / 12</text><text x=\"820\" y=\"204\">2 min ago</text>\n    <text x=\"56\" y=\"252\">order.created</text><text x=\"300\" y=\"252\">hooks.acme.test/ord</text><text x=\"690\" y=\"252\">1 / 12</text><text x=\"820\" y=\"252\">5 min ago</text>\n    <text x=\"56\" y=\"300\">invoice.failed</text><text x=\"300\" y=\"300\">billing.example.test</text><text x=\"690\" y=\"300\">12 / 12</text><text x=\"820\" y=\"300\">1 h ago</text>\n    <text x=\"56\" y=\"348\">user.invited</text><text x=\"300\" y=\"348\">hooks.acme.test/usr</text><text x=\"690\" y=\"348\">2 / 12</text><text x=\"820\" y=\"348\">12 min ago</text>\n    <text x=\"56\" y=\"396\">order.shipped</text><text x=\"300\" y=\"396\">hooks.acme.test/ord</text><text x=\"690\" y=\"396\">1 / 12</text><text x=\"820\" y=\"396\">20 min ago</text>\n    <text x=\"56\" y=\"444\">refund.created</text><text x=\"300\" y=\"444\">billing.example.test</text><text x=\"690\" y=\"444\">5 / 12</text><text x=\"820\" y=\"444\">31 min ago</text>\n  </g>\n  <g font-size=\"12\" font-weight=\"700\">\n    <rect x=\"560\" y=\"189\" width=\"72\" height=\"22\" rx=\"11\" fill=\"#fdf0dc\"/><text x=\"572\" y=\"204\" fill=\"#a15c00\">Retrying</text>\n    <rect x=\"560\" y=\"237\" width=\"72\" height=\"22\" rx=\"11\" fill=\"#e3f4ea\"/><text x=\"568\" y=\"252\" fill=\"#1f7a4d\">Delivered</text>\n    <rect x=\"560\" y=\"285\" width=\"72\" height=\"22\" rx=\"11\" fill=\"#fbe4e4\"/><text x=\"576\" y=\"300\" fill=\"#b42318\">Gave up</text>\n    <rect x=\"560\" y=\"333\" width=\"72\" height=\"22\" rx=\"11\" fill=\"#fdf0dc\"/><text x=\"572\" y=\"348\" fill=\"#a15c00\">Retrying</text>\n    <rect x=\"560\" y=\"381\" width=\"72\" height=\"22\" rx=\"11\" fill=\"#e3f4ea\"/><text x=\"568\" y=\"396\" fill=\"#1f7a4d\">Delivered</text>\n    <rect x=\"560\" y=\"429\" width=\"72\" height=\"22\" rx=\"11\" fill=\"#fdf0dc\"/><text x=\"572\" y=\"444\" fill=\"#a15c00\">Retrying</text>\n  </g>\n  <g stroke=\"#eef0f3\"><line x1=\"56\" y1=\"224\" x2=\"904\" y2=\"224\"/><line x1=\"56\" y1=\"272\" x2=\"904\" y2=\"272\"/><line x1=\"56\" y1=\"320\" x2=\"904\" y2=\"320\"/><line x1=\"56\" y1=\"368\" x2=\"904\" y2=\"368\"/><line x1=\"56\" y1=\"416\" x2=\"904\" y2=\"416\"/></g>\n  <text x=\"56\" y=\"488\" font-size=\"13\" fill=\"#6b7280\">6 of 214 deliveries</text>\n</svg>";
let PRS_IMAGE_PNG = null;
async function prsImagePng(page) {
  if (PRS_IMAGE_PNG) return PRS_IMAGE_PNG;
  await page.setViewportSize({ width: 960, height: 540 });
  await page.setContent(`<html><body style="margin:0">${PRS_IMAGE_SVG}</body></html>`);
  PRS_IMAGE_PNG = await page.locator("svg").screenshot();
  return PRS_IMAGE_PNG;
}
/** prs-review: the sent reviews a PR's read carries (`submitted`): one from a teammate, then whatever Submit sent. */
function prsSubmitted(number) {
  const nodes = (number === 2210 && only.includes("prs-review")) || (number === 2201 && (only.includes("prs-pane-list") || only.includes("prs-polish"))) ? [{ id: "PRR_rin", body: "Ran it against the sandbox; the backoff timings match the doc.", state: "COMMENTED", url: `https://github.com/example/app/pull/${number}#pullrequestreview-90`, submittedAt: new Date(Date.now() - 50 * 60_000).toISOString(), author: { login: "rin-q", name: "Rin Quill" } }] : [];
  for (const [i, r] of PRS_REVIEWS_SENT.entries()) if (String(r.pr) === `PR_${number}`) nodes.push({ id: `PRR_${i + 1}`, body: r.body, state: r.event === "COMMENT" ? "COMMENTED" : r.event === "APPROVE" ? "APPROVED" : "CHANGES_REQUESTED", url: `https://github.com/example/app/pull/${number}#pullrequestreview-${i + 1}`, submittedAt: new Date(Date.now() - 60_000).toISOString(), author: { login: "kai-dev", name: "Kai Doe" } });
  return { nodes };
}
function prsHandle({ path, body }) {
  // prs-images: the fake signed and camo hosts serve writePrImages' files by their last path segment.
  if (path.startsWith("_signed/") && COMMENT_IMAGES_ON) { try { const file = path.split("/").pop(); return { status: 200, raw: readFileNow(join(root, "pr-images", file)), type: file.endsWith(".svg") ? "image/svg+xml" : "image/png" }; } catch { return { status: 404, body: { message: "Not Found" } }; } }
  if (path.startsWith("_signed/") && PRS_IMAGES_ON) { try { return { status: 200, raw: readFileNow(join(root, "pr-images", path.split("/").pop())), type: "image/png" }; } catch { return { status: 404, body: { message: "Not Found" } }; } }
  if (path.startsWith("_signed/") && PRS_IMAGE_PNG) return { status: 200, raw: PRS_IMAGE_PNG, type: "image/png" };
  // A file's patch: the REST files page (invariant 331).
  const files = /^repos\/example\/app\/pulls\/(\d+)\/files\?/.exec(path ?? "");
  if (files) return { status: 200, body: (PRS_FILES.get(Number(files[1])) ?? []).map(([filename, , additions, deletions]) => ({
    filename, additions, deletions, ...(filename.endsWith(".png") || filename.endsWith("README.md") ? {} : { patch: PRS_PATCHES[filename] ?? `@@ -1,3 +1,3 @@\n context\n-${filename} before\n+${filename} after` }) })) };
  if (path !== "graphql" || typeof body?.query !== "string") return undefined;
  // Invariant 400: the search asks ids only and the PRs come by id; the fixture answers both from its whole nodes.
  // act-link (invariant 440): the page's own search hits the limit too, so the page header warns (See GitHub use →).
  if (PRS_SEARCH_LIMITED && isPageSearch(body.query)) return { status: 200, headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(Math.floor(PRS_SEARCH_LIMITED / 1000)), "x-ratelimit-resource": "graphql" }, body: { errors: [{ type: "RATE_LIMITED", message: "API rate limit already exceeded for user ID 1." }] } };
  if (isPageSearch(body.query)) return { status: 200, body: rememberSearch(prsSearchReply(body.variables), PRS_KNOWN) };
  if (isNodesRead(body.query)) return { status: 200, body: nodesReply(body.variables?.ids, PRS_KNOWN) };
  // prs-limit (invariant 438): GitHub's GraphQL limit, as it answers it (HTTP 200, RATE_LIMITED, x-ratelimit-reset).
  if (PRS_LIMIT_RESET && /\bbodyHTML\b/.test(body.query)) return { status: 200, headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(Math.floor(PRS_LIMIT_RESET / 1000)), "x-ratelimit-resource": "graphql" }, body: { errors: [{ type: "RATE_LIMITED", message: "API rate limit already exceeded for user ID 1." }] } };
  if (/\bbodyHTML\b/.test(body.query)) return { status: 200, body: prsDetailReply(Number(/pullRequest\(number: (\d+)\)/.exec(body.query)?.[1])) };
  if (/\bmutation\b/.test(body.query) && /ReviewThread/.test(body.query)) return { status: 200, body: prsThreadWrite(body.query, body.variables) };
  // prs-review: Submit's read of the PR (no bodyHTML) and its one addPullRequestReview.
  if (/reviews\(states: \[PENDING\]/.test(body.query) && !/\bmutation\b/.test(body.query)) {
    const n = Number(/pullRequest\(number: (\d+)\)/.exec(body.query)?.[1]);
    return { status: 200, body: { data: { repository: { pullRequest: { id: `PR_${n}`, state: "OPEN", headRefOid: `7d1e${n}a`, viewerDidAuthor: n === 2201, body: prsBody(n), reviews: { nodes: [] } } } } } };
  }
  if (/\bmutation\b/.test(body.query) && /PullRequestReview\(/.test(body.query)) return { status: 200, body: prsReviewWrite(body.query, body.variables) };
  return undefined;
}
/**
 * prs (docs/prs.md#the-pull-requests-page): the Pull requests page at 1440×900 and 390×844, light and dark: the list
 * with its sections, a PR open in the pane (on a phone, its own screen), three rows selected with the batch bar, the
 * Stats view, the empty page and Settings → Pull requests. Checks: no error text and no horizontal
 * overflow; writes prs.json.
 */
/**
 * prs-gitlab (gitlab-mrs-on-the-pr-page, invariant 347): the Pull requests page with GitLab merge requests, read by the
 * real worker through the fake glab. `--prs-gitlab mixed` (the default) adds them beside the fake GitHub's PRs (the
 * page reads "Pull requests"); `--prs-gitlab only` runs with no gh at all (the page reads "Merge requests"). One per run,
 * because the host differs. The merge requests the developer ("kai.d") is on, every string invented.
 */
const PRS_GL = arg("--prs-gitlab", "mixed");
/** --gl-rerun (with --only prs-gitlab --prs-gitlab only): Rerun failed checks on a tracked GitLab MR, !57 (invariant 834). */
const GL_RERUN = argv.includes("--gl-rerun");
// !61's description carries one of the project's uploads (invariant 411): the fake glab serves this PNG for it (written
// on the first shot, from PRS_IMAGE_SVG), answers the boxed PNG's upload, and logs every body glab sends to GL_LOG.
const GL_SECRET = "0f1e2d3c4b5a69788796a5b4c3d2e1f0";
const GL_BOXED = "9a8b7c6d5e4f30211203f4e5d6c7b8a9";
let GL_IMAGE_FILE = null; let GL_LOG = null;
const GL_BODY_61 = `Retries a delivery up to three times on a 5xx.\n\n- backs off exponentially\n- keeps the order per endpoint\n\n![Delivery log](/uploads/${GL_SECRET}/delivery-log.png)`;
function prsGlFixture() {
  const host = "gitlab.acme.dev"; const at = new Date(BASE - 50 * 60_000).toISOString();
  const day = new Date(BASE - 24 * 3600_000).toISOString().slice(0, 10);
  const u = "kai.d"; const open = "merge_requests?scope=all&state=opened";
  const mr = (iid, o) => ({ iid, title: o.title, web_url: `${GL_URL}/-/merge_requests/${iid}`, state: o.state ?? "opened", draft: !!o.draft, sha: `c0ffee${iid}`,
    source_branch: o.branch, target_branch: "main", author: o.mine ? { username: u, name: "Kai Doe" } : { username: "dana.dev", name: "Dana Dev" },
    updated_at: o.at ?? at, merged_at: o.state === "merged" ? at : null, reviewers: (o.reviewers ?? []).map(username => ({ username, name: username === u ? "Kai Doe" : username === "jane.doe" ? "Jane Doe" : "Rin Q" })),
    assignees: [], labels: o.labels ?? [], detailed_merge_status: o.status ?? "not_approved", has_conflicts: o.status === "conflict", merge_when_pipeline_succeeds: !!o.auto,
    blocking_discussions_resolved: o.status !== "discussions_not_resolved", references: { full: `platform/web/app!${iid}` },
    description: o.body ?? `${o.title}.\n\nSee the export job's retry policy.` });
  const authored = [
    mr(62, { mine: true, title: "Cap export retries at five attempts", branch: "feat/retry-cap", status: "mergeable", reviewers: ["jane.doe"], labels: ["exports"] }),
    mr(63, { mine: true, title: "Draft: move export jobs to the shared queue", branch: "wip/shared-queue", draft: true, status: "draft_status" }),
    mr(64, { mine: true, title: "Sign outgoing webhook payloads", branch: "feat/sign-payloads", status: "discussions_not_resolved", reviewers: ["rin.q"] }),
    mr(65, { mine: true, title: "Drop the legacy CSV writer", branch: "chore/drop-csv", status: "ci_still_running", reviewers: ["jane.doe"], auto: true }),
  ];
  return {
    ...glFixture(),
    [`${host} projects/platform%2Fweb%2Fapp`]: { id: 4242, default_branch: "main", path_with_namespace: "platform/web/app", permissions: { project_access: { access_level: 40 }, group_access: null } },
    [`${host} user`]: { username: u, name: "Kai Doe" },
    [`${host} ${open}&author_username=${u}&per_page=100`]: authored,
    [`${host} ${open}&reviewer_username=${u}&per_page=100`]: [mr(61, { title: "Retry webhook deliveries on 5xx", branch: "feat/webhook-retry", reviewers: [u], body: GL_BODY_61 }),
      // --gl-rerun: !57, tracked in "Payload signatures", at the head its workspace read (its unit job failed).
      ...GL_RERUN ? [{ ...mr(57, { title: "Sign webhook payloads", branch: "feat/webhook-sign", reviewers: [u], status: "ci_must_pass" }), sha: "57b2d11" }] : []],
    [`${host} ${open}&assignee_username=${u}&per_page=100`]: [authored[0]],
    [`${host} merge_requests?scope=all&state=merged&author_username=${u}&updated_after=${day}&per_page=100`]: [mr(60, { mine: true, state: "merged", title: "Log export failures with the job id", branch: "fix/export-log", status: "mergeable" })],
    [`${host} ${open}&approved_by_usernames%5B%5D=${u}&per_page=100`]: [],
    // The review box's read of !61 (invariants 409, 410): the MR, its approvals, one draft the developer started on
    // GitLab, and a host older than 19.7, so the box says that draft goes too.
    [`${host} projects/platform%2Fweb%2Fapp/merge_requests/61`]: mr(61, { title: "Retry webhook deliveries on 5xx", branch: "feat/webhook-retry", reviewers: [u], body: GL_BODY_61 }),
    [`${host} projects/platform%2Fweb%2Fapp/uploads/${GL_SECRET}/delivery-log.png`]: { $file: GL_IMAGE_FILE },
    [`${host} POST projects/platform%2Fweb%2Fapp/uploads`]: { id: 77, alt: "Delivery-log-box.png", url: `/uploads/${GL_BOXED}/Delivery-log-box.png`, full_path: `/platform/web/app/uploads/${GL_BOXED}/Delivery-log-box.png`, markdown: `![Delivery-log-box.png](/uploads/${GL_BOXED}/Delivery-log-box.png)` },
    [`${host} POST projects/platform%2Fweb%2Fapp/merge_requests/61/draft_notes`]: { $next: "id" },
    [`${host} projects/platform%2Fweb%2Fapp/merge_requests/61/approvals`]: { user_can_approve: true, user_has_approved: false, approved_by: [] },
    [`${host} projects/platform%2Fweb%2Fapp/merge_requests/61/draft_notes?per_page=100`]: [{ id: 901, note: "Check the jitter here." }],
    [`${host} version`]: { version: "19.6.2-ee" },
  };
}
/** prs-undo: the two Waiting-on-others rows the page acts on, as the fake gh reads them (heads as the search shows). */
function prsUndoPulls() {
  const green = ["test", "lint", "build"].map(name => ({ __typename: "CheckRun", name, status: "COMPLETED", conclusion: "SUCCESS" }));
  return {
    2207: { repo: "example/app", title: "Rename the billing contact field", state: "OPEN", author: "kai-dev", head: "7d1e2207a", reviewers: ["rin-q", "omar-s"], checks: green },
    334: { repo: "example/web", title: "Lazy-load the chart bundle", state: "OPEN", author: "kai-dev", head: "7d1e334a", reviewers: ["rin-q"], checks: green },
  };
}
/** pr-hover: #2210 as the fake gh reads it for the engine, so a workspace can own it (the pane's waiting line). */
function prHoverPulls() {
  const green = ["test", "lint"].map(name => ({ __typename: "CheckRun", name, status: "COMPLETED", conclusion: "SUCCESS" }));
  return { 2210: { repo: "example/app", title: "Retry failed webhook deliveries with backoff", state: "OPEN", author: "dana-l", reviewers: ["ravi-k"], checks: green } };
}
/** repo-search: one open PR in each of 14 more invented repositories, so the page's repository menu lists 16. */
const REPO_SEARCH_TITLES = ["Tidy the landing page header", "Fix a broken docs link", "Pin the base image", "Larger tap targets on settings", "Footer copy update", "Faster lint in CI", "Round totals on invoices", "Debounce the search box", "Cache the portal menu", "Shorter help text", "Weekly report totals", "Ledger export dates", "Seed data for the lab", "Paginate the list endpoint"];
const REPO_SEARCH_REPOS = ["acme/web", "acme/docs", "acme/infra", "acme/mobile", "contoso/site", "contoso/tools", "fabrikam/billing", "fabrikam/search", "globex/portal", "globex/cli", "initech/reports", "initech/ledger", "umbrella/lab", "example/api"];
/** rerun-checks: #2301 as the fake gh reads it: required lint fails, optional docs-preview fails, test passes. */
function rerunChecksPulls() {
  const run = (name, conclusion) => ({ __typename: "CheckRun", name, status: "COMPLETED", conclusion });
  return { 2301: { repo: "example/app", title: "Add CSV exports to the invoices page", state: "OPEN", author: "kai-dev", reviewers: ["dana-l"], checks: [run("test", "SUCCESS"), run("lint", "FAILURE"), run("docs-preview", "FAILURE")] } };
}
/** prs-send-fix: #2201 as the fake gh reads it for the engine: changes requested, two open threads, green checks. */
function prsSendFixPulls() {
  const green = ["test", "lint", "build"].map(name => ({ __typename: "CheckRun", name, status: "COMPLETED", conclusion: "SUCCESS" }));
  return { 2201: { repo: "example/app", title: "Move the audit log writes off the request path", state: "OPEN", author: "kai-dev", changes: ["dana-l"], threads: 2, checks: green } };
}
/**
 * Today's full message, written to daily-message.json unseen (the worker re-reads a file it didn't write): built by the
 * same function the worker uses, over invented inputs. Audit log export is the seeded working workspace; the others have
 * Needs-you rows. Shared by `day-message` and `overseer-panel`.
 */
async function seedFullDay({ call, home, now }) {
  // The full message: built by the same function the worker uses, over invented inputs, at the worker's own time.
  const { buildDailyMessage, validAsks } = await tsImport("../shared/daily-message.ts", import.meta.url);
  const list = await call("follow.list", {});
  const ws = (list.workspaces ?? list).filter(w => w.id).slice(0, 3);
  const working = w => w.title === "Audit log export";
  const cand = (id, who, text) => ({ id, where: "DM", who, text, at: null, url: null });
  const cands = [cand("c1", "Dana", "can you take the retry bug before Thursday?"), cand("c2", "Omar", "need a yes on the onboarding copy today")];
  const full = buildDailyMessage({
    now, timeZone: "UTC", trigger: "developer",
    linear: [
      { id: "ACME-412", icon: "ArrowUp", warn: false, head: "ACME-412 raised Low → Medium", sub: "Checkout times out on retry", meta: "by Priya", source: "ACME-412", workspace: null, url: "https://linear.example/ACME-412" },
      { id: "ACME-388", icon: "UserPlus", warn: false, head: "ACME-388 assigned to you", sub: "Export CSV drops headers", meta: null, source: "ACME-388", workspace: null, url: "https://linear.example/ACME-388" },
    ],
    merged: [{ title: "Saved views", number: 205, repo: "example/app", url: "https://github.com/example/app/pull/205", at: new Date(now - 14 * 3600_000).toISOString() }, { title: "Retry jitter", number: 211, repo: "example/app", url: null, at: new Date(now - 12 * 3600_000).toISOString() }],
    reviews: [{ title: "Webhook signing", number: 219, repo: "example/api", author: "Lee", url: "https://github.com/example/api/pull/219" }],
    cleared: { line: "2 cleared on their own", titles: ["Invoice PDFs", "Push settings"] },
    // Home's groups, as seeded: Audit log export is working, the other two have Needs-you rows (Catch up covers them,
    // so they are no main tasks). Splitting by position once put a Needs-you workspace in Your main tasks.
    needs: ws.filter(w => !working(w)).map(w => ({ key: `ws:${w.id}`, agentId: w.mainAgentId ?? w.id, workspaceId: w.id, title: w.title, group: "needs", line: "Waiting on your answer to Q1", word: "Question", pr: null, project: null })),
    others: ws.filter(working).map((w, i) => ({ key: `ws:${w.id}`, agentId: w.mainAgentId ?? w.id, workspaceId: w.id, title: w.title, group: "running", line: ["Fixing the flaky export test"][i] ?? "Working", word: null, pr: null, project: null })),
    nobody: [{ key: "ACME-431", title: "Webhook retries drop events", url: "https://linear.example/ACME-431", due: null, raisedTo: 1, at: new Date(now - 3 * 3600_000).toISOString(), reasons: [] }],
    meetings: [{ title: "Standup", start: new Date(now + 3600_000).toISOString(), end: new Date(now + 5400_000).toISOString(), url: null }, { title: "Design review", start: new Date(now + 5 * 3600_000).toISOString(), end: new Date(now + 6 * 3600_000).toISOString(), url: null }],
    asks: validAsks(cands, { asks: [{ id: "c1", title: "Take the retry bug before Thursday", quote: "take the retry bug" }, { id: "c2", title: "Approve the onboarding copy", quote: "need a yes" }] }),
    chatLabel: "Slack", sources: ["Linear", "GitHub", "Slack", "Calendar"], readAt: new Date(now).toISOString(),
  });
  const file = join(home, "plugin-data", "follow-up", "daily-message.json");
  const saved = JSON.parse(await fs.readFile(file, "utf8"));
  await fs.writeFile(file, JSON.stringify({ ...saved, message: full, seenAt: null }, null, 2));
  await until("the full message", async () => (await call("follow.daily-message", {})).message?.title === full.title, { tries: 120, every: 250 });
  return full;
}

/**
 * The Overseer panel (`--only overseer-panel`, invariants 338 and 339): one component in three places. Wide: the
 * sidebar view's Overseer row opens it on Follow-up's screen, full width, message and conversation side by side. Narrow:
 * Home's detail pane with nothing selected (it replaced the brief pane). Phone: the row opens it full screen, stacked,
 * the reply box pinned. Then the chat card opens it too. Checks: no workspace twice (What's moving leaves out the main
 * task's workspace and every Needs-you one), nothing scrolls sideways. Every string and number is invented.
 */
async function overseerPanelShots({ shoot, call, home, rowsOnly = false, paneWidth = null }) {
  const visible = l => l.filter({ visible: true }).first();
  const started = await call("follow.overseer-start", {});
  const scripts = JSON.parse(await fs.readFile(join(home, "fixture-scripts.json"), "utf8").catch(() => "{}"));
  scripts[`agent:${started.agentId}`] = [{ item: { type: "assistant_message", text: "Two workspaces wait on you. Billing retries needs your pick on the retry rule, and Onboarding email has a question about the copy. Audit log export is still running its tests." } }];
  await fs.writeFile(join(home, "fixture-scripts.json"), JSON.stringify(scripts));
  await call("follow.overseer-ask", { text: "What's blocked right now?" });
  const r = await call("follow.regenerate-day", {});
  if (!["started", "running"].includes(r.state)) throw new Error(`regenerate-day answered ${r.state}`);
  let zero = null;
  await until("the day's first message", async () => { const d = await call("follow.daily-message", {}); zero = d.message; return !d.running && !!zero; }, { tries: 240, every: 250 });
  // The full message reads Linear, so Sources (`compass`) is on, as on a host with a source connected: the panel's
  // "Your Linear queue" link draws only then (compass:since). This home is a fresh install, whose worker start turns
  // Sources off once (server/source-setup.ts freshDefault, not awaited): wait for that write, then turn it on, or the
  // footer depends on which lands last (2026-12-09: it failed 5 of 5 on main with the default written).
  await until("the fresh install's Sources default", async () => !!JSON.parse(await fs.readFile(join(home, "plugin-data", "follow-up", "source-setup.json"), "utf8").catch(() => "{}")).freshOffAt, { tries: 120, every: 250 });
  await call("follow.set-feature", { id: "compass", on: true });
  const full = await seedFullDay({ call, home, now: Date.parse(zero.createdAt) + 60_000 });
  const reply = page => page.getByText(/^Two workspaces wait on you/);
  const check = async (page, name) => {
    await visible(page.getByText(full.headline, { exact: true })).waitFor({ timeout: 60_000 });
    await visible(reply(page)).waitFor({ timeout: 60_000 });
    await page.waitForTimeout(800);
    if (await scrollsSideways(page)) throw new Error(`${name}: the panel scrolls sideways`);
    await items(page, name);
  };
  // Action items: each says why on its meta line; a quote that only repeats its title is hidden; Open a workspace is
  // a quiet button beside the meta line where it fits (2026-12-09 polish).
  const items = async (page, name) => {
    const why = visible(page.getByText("Linear · raised to Urgent · assigned to you, no workspace on it", { exact: true }));
    await why.waitFor({ timeout: 30_000 });
    if (await page.getByText("“take the retry bug”", { exact: true }).filter({ visible: true }).count()) throw new Error(`${name}: a quote that repeats its title shows`);
    if (!await page.getByText("“need a yes”", { exact: true }).filter({ visible: true }).count()) throw new Error(`${name}: a quote that says more is gone`);
    const open = visible(page.getByRole("button", { name: /^Open a workspace for ACME-431/ }));
    const [w, b] = [await why.boundingBox(), await open.boundingBox()];
    if (!w || !b || b.y > w.y + w.height + 2 && b.x > w.x + 40) throw new Error(`${name}: Open a workspace is neither beside the meta line nor wrapped under it`);
    const bg = await open.evaluate(el => getComputedStyle(el).backgroundColor);
    if (!/rgba\(0, 0, 0, 0\)|transparent/.test(bg)) throw new Error(`${name}: Open a workspace is filled (${bg})`);
  };
  const sidebarOn = async page => {
    await page.goto(`${ORIGIN}/settings/sidebar`);
    const option = page.getByText("Default view", { exact: true }).first();
    if (!await option.waitFor({ timeout: 10_000 }).then(() => true, () => false)) return false;
    await option.click();
    await page.getByText("Follow-up: Needs you", { exact: true }).last().click();
    return true;
  };
  const fromCard = async page => {
    await openHome(page);
    await visible(page.getByRole("button", { name: "Open full" })).click();
    const card = visible(page.getByRole("link", { name: /Open today's message$/ }));
    await card.waitFor({ timeout: 60_000 }); await card.click();
  };
  // A row on the full-width page (`view=overseer`, the day's card) shows its row (invariant 387,
  // a-panel-row-tap-shows-its-row): a desktop click on a main task opens Home with that workspace in the detail pane.
  // 2026-12-10, live QA of 2.8.0-beta.0: the click only set a selection the page never draws, so nothing happened.
  if (paneWidth) return paneWidthShots({ shoot, page: { check, visible, full }, out: paneWidth.out });
  const auditRow = page => visible(page.getByTestId("follow-up-overseer-panel").getByRole("button", { name: /Audit log export/ }));
  await shoot("overseer-panel-row-before-light", DESKTOP, "light", async page => { await fromCard(page); await check(page, "row-before"); await auditRow(page).hover(); await page.waitForTimeout(400); });
  await shoot("overseer-panel-row-opens-light", DESKTOP, "light", async page => {
    await fromCard(page); await check(page, "row-opens");
    await auditRow(page).click();
    // Home: the list beside the row's detail pane, the panel gone from the screen.
    await visible(page.getByPlaceholder("Search, or ask the Assistant")).waitFor({ timeout: 30_000 });
    await page.waitForFunction(() => ![...document.querySelectorAll('[data-testid="follow-up-overseer-panel"]')].some(e => e.offsetParent), null, { timeout: 30_000 });
    // The clicked row's workspace in the detail pane (the split's side), not just its title somewhere in Home's list.
    await visible(page.getByTestId("follow-up-home-split-side").getByText("Audit log export", { exact: true })).waitFor({ timeout: 30_000 })
      .catch(() => { throw new Error("row-opens: Home's detail pane doesn't show the clicked row's workspace"); });
    await page.waitForTimeout(800);
  });
  if (rowsOnly) return;
  for (const theme of ["light", "dark"]) {
    await shoot(`overseer-panel-wide-${theme}`, DESKTOP, theme, async page => {
      // The sidebar view's Overseer row; a Paseo without sidebar views (no Default view setting) opens the same
      // full-width screen (`view=overseer`) from the day's chat card instead.
      if (await sidebarOn(page)) {
        await openHome(page);
        await page.getByTestId("plugin-sidebar-view").getByRole("button", { name: /^Assistant\. / }).first().click();
      } else await fromCard(page);
      await check(page, "wide");
      // Side by side: the conversation's column starts right of the message.
      const [m, cv] = [await visible(page.getByText(full.headline, { exact: true })).boundingBox(), await visible(reply(page)).boundingBox()];
      if (!m || !cv || cv.x < m.x + m.width) throw new Error("wide: the conversation isn't beside the message");
    });
    await shoot(`overseer-panel-narrow-${theme}`, DESKTOP, theme, async page => { await openHome(page); await check(page, "narrow"); });
    await shoot(`overseer-panel-phone-${theme}`, PHONE, theme, async page => {
      await openHome(page); await page.setViewportSize(PHONE);
      await visible(page.getByRole("button", { name: /^Assistant\. / })).click();
      await visible(page.getByText(full.headline, { exact: true })).waitFor({ timeout: 60_000 });
      await visible(page.getByPlaceholder("Ask, or give a task")).waitFor({ timeout: 60_000 });
      await page.waitForTimeout(800);
      if (await scrollsSideways(page)) throw new Error("phone: the panel scrolls sideways");
      await items(page, "phone");
    });
  }
  // What's moving says each thing once: Audit log export is a main task, so it isn't listed again.
  await shoot("overseer-panel-moving-light", DESKTOP, "light", async page => {
    await openHome(page); await check(page, "moving");
    const audit = await page.getByTestId("follow-up-overseer-panel").getByText("Audit log export", { exact: true }).filter({ visible: true }).count();
    if (audit !== 1) throw new Error(`Audit log export shows ${audit} times in the panel (its main task only)`);
  });
  // The queue's link sits in the message's footer, beside Regenerate (a link, not a Since yesterday line).
  for (const theme of ["light", "dark"]) await shoot(`overseer-panel-footer-${theme}`, DESKTOP, theme, async page => {
    await fromCard(page); await check(page, "footer");
    const panel = page.getByTestId("follow-up-overseer-panel");
    const queue = visible(panel.getByRole("button", { name: "Your Linear queue" }));
    await queue.scrollIntoViewIfNeeded(); await page.waitForTimeout(400);
    const [q, regen] = [await queue.boundingBox(), await visible(panel.getByRole("button", { name: "Regenerate" })).boundingBox()];
    if (!q || !regen || Math.abs((q.y + q.height / 2) - (regen.y + regen.height / 2)) > 6 || q.x < regen.x + regen.width) throw new Error("footer: Your Linear queue isn't beside Regenerate");
    if (await panel.getByText("Every issue by priority", { exact: true }).filter({ visible: true }).count()) throw new Error("footer: the queue is still a Since yesterday line");
  });
  // The day's chat card opens the panel (full width, the native chat behind it).
  for (const theme of ["light", "dark"]) await shoot(`overseer-panel-from-card-${theme}`, DESKTOP, theme, async page => { await fromCard(page); await check(page, "from-card"); });
}

/**
 * pane-width (invariant 457, a-split-pane-fits-its-column): every pane in Home's split draws inside its column. At the
 * side panel's 860 the split is narrower than both panes' minimums, so the detail pane gets ~230 px; nothing in it (the
 * Overseer's header and Open full, its buttons, a selected workspace's detail) may reach past the pane's right edge, at
 * 860 and 1440, light and dark, with nothing selected and with a workspace selected. Writes pane-width.json.
 */
async function paneWidthShots({ shoot, page: { check, visible }, out }) {
  const ROW_BLEED = 8;
  const report = [];
  const sizes = [["860", { width: 860, height: 1000 }], ["1440", DESKTOP]];
  // Every element in the pane whose drawn right edge (clipped by any clipping ancestor inside the pane) passes the
  // pane's own right edge. A horizontal scroller's content is its own business; the scroller itself is checked.
  // For each column of the split (the list, the pane): every element that reaches past the content box (inside the
  // padding) of an ancestor in the column, up to the first ancestor that clips it (a clipped child is that ancestor's
  // business, and the ancestor is checked itself). Absolutely placed views (the divider, menus) and a horizontal
  // scroller's content are left out.
  const overflow = page => page.evaluate(bleed => {
    const split = [...document.querySelectorAll('[data-testid="follow-up-home-split"]')].find(e => e.offsetParent);
    if (!split) return { missing: true, bad: [] };
    const cols = [...split.children].filter(e => getComputedStyle(e).position !== "absolute");
    const bad = [];
    const widths = cols.map(col => Math.round(col.getBoundingClientRect().width));
    cols.forEach((col, i) => {
      const name = i === cols.length - 1 ? "pane" : "list";
      for (const el of col.querySelectorAll("*")) {
        const r = el.getBoundingClientRect();
        if (!r.width || !r.height || getComputedStyle(el).position === "absolute" || getComputedStyle(el).position === "fixed") continue;
        // A clipping ancestor cuts what shows (an ellipsis, a rail): only the part it lets through counts, and the
        // ancestor itself is checked on its own turn. Rows bleed their hover fill up to ROW_BLEED into the padding.
        let limit = Infinity, edge = r.right, skip = false;
        for (let a = el.parentElement; a; a = a.parentElement) {
          const cs = getComputedStyle(a);
          if (cs.position === "absolute" || cs.position === "fixed") { skip = true; break; }
          if (/auto|scroll/.test(cs.overflowX) && a.scrollWidth > a.clientWidth + 1) { skip = true; break; }
          const ar = a.getBoundingClientRect();
          if (cs.overflowX !== "visible" && a !== col) { edge = Math.min(edge, ar.right); break; }
          limit = Math.min(limit, ar.right - parseFloat(cs.borderRightWidth) - parseFloat(cs.paddingRight));
          if (a === col) break;
        }
        if (getComputedStyle(el).overflowX !== "visible") edge = Math.min(edge, r.right);
        if (!skip && edge > limit + bleed + 1) bad.push({ col: name, text: (el.getAttribute("aria-label") || el.innerText || `${el.tagName} in ${el.closest("[aria-label]")?.getAttribute("aria-label") ?? "?"}`).replace(/\s+/g, " ").slice(0, 50), by: Math.round(edge - limit) });
      }
    });
    // The outermost offenders only: a child repeats its parent's text and overflow.
    const out = bad.filter((b, i) => !bad.slice(0, i).some(o => o.col === b.col && o.text.includes(b.text) && o.by >= b.by));
    // a-button-never-cuts-a-word: a kit button's drawn label (not its off-screen forms) and a whole-or-none caption
    // are never cut to an ellipsis in either column.
    const cut = [];
    cols.forEach((col, i) => {
      const name = i === cols.length - 1 ? "pane" : "list";
      for (const holder of col.querySelectorAll('[data-testid="kit-button-slot"], [data-testid="kit-whole-or-none"]')) {
        if (!holder.getBoundingClientRect().width) continue;
        for (const el of holder.querySelectorAll("*")) {
          let hidden = false;
          for (let a = el; a && a !== holder; a = a.parentElement) { const cs = getComputedStyle(a); if ((cs.position === "absolute" && holder.dataset.testid === "kit-button-slot") || cs.opacity === "0") { hidden = true; break; } }
          if (hidden || !el.textContent.trim()) continue;
          // The element that clips (an ellipsis or a line clamp), whether the words sit in it or in a span inside it.
          const cs = getComputedStyle(el);
          if (cs.overflowX === "visible" && cs.textOverflow !== "ellipsis") continue;
          // scrollWidth is whole pixels, and a label a fraction too wide still draws its ellipsis: compare the words'
          // own laid-out width (a Range over them) with the box too.
          const range = document.createRange(); range.selectNodeContents(el);
          const fraction = range.getBoundingClientRect().width - el.getBoundingClientRect().width;
          if (fraction > 0.25 || el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1) cut.push({ col: name, text: `cut: ${el.textContent.trim().slice(0, 40)}`, by: Math.max(el.scrollWidth - el.clientWidth, el.scrollHeight - el.clientHeight) });
        }
      }
    });
    // What each kit button drew, for pane-width.json: its words and whether they fit.
    const slots = [...split.querySelectorAll('[data-testid="kit-button-slot"]')].filter(h => h.getBoundingClientRect().width).map(h => {
      const words = [...h.querySelectorAll("*")].filter(e => !e.children.length && e.textContent.trim() && !e.closest('[aria-hidden="true"]') && getComputedStyle(e).opacity !== "0").map(e => { const cs = getComputedStyle(e); return { text: e.textContent.trim().slice(0, 30), sw: e.scrollWidth, cw: e.clientWidth, sh: e.scrollHeight, ch: e.clientHeight, ox: cs.overflowX, to: cs.textOverflow, ws: cs.whiteSpace }; });
      return { slot: Math.round(h.getBoundingClientRect().width), words };
    });
    return { list: widths[0], pane: widths[widths.length - 1], bad: [...out.slice(0, 16), ...cut], slots };
  }, ROW_BLEED);
  for (const [size, vp] of sizes) for (const theme of ["light", "dark"]) for (const what of ["assistant", "selected"]) {
    await shoot(`pane-width-${what}-${size}-${theme}`, vp, theme, async page => {
      // openHome sizes the window to its default; the shot's own size comes after it (as the phone shots do).
      await openHome(page); await page.setViewportSize(vp); await check(page, `pane-width ${size}`);
      if (what === "selected") {
        // Home keeps its selection across a reload, and a click on the selected row opens its chat: click only when
        // the pane doesn't already show it.
        const shown = () => page.getByTestId("follow-up-home-split-side").getByText("Billing retries", { exact: true }).filter({ visible: true }).count();
        await page.waitForTimeout(1500);
        for (let i = 0; i < 3 && !await shown(); i++) {
          await page.mouse.move(1, 1);
          await visible(page.getByTestId("follow-up-home-split").getByRole("button", { name: /^Billing retries/ })).click({ position: { x: 40, y: 12 } });
          await page.waitForTimeout(2000);
        }
        await visible(page.getByTestId("follow-up-home-split-side").getByText("Billing retries", { exact: true })).waitFor({ timeout: 30_000 });
        await page.waitForTimeout(800);
      }
      await page.mouse.move(1, 1);
      const o = await overflow(page);
      report.push({ shot: `${what}-${size}-${theme}`, ...o });
      log(`pane-width ${what} ${size} ${theme}: list ${o.list}px, pane ${o.pane}px, ${o.bad.length ? o.bad.map(b => `${b.col}: ${b.text} +${b.by}`).join(" · ") : "fits"}`);
    });
  }
  await fs.writeFile(join(out, "pane-width.json"), JSON.stringify(report, null, 2));
  const failed = report.filter(r => r.missing || r.bad.length);
  if (failed.length) throw new Error(`pane-width: ${failed.length} shot(s) draw past the pane: ${failed.map(r => r.shot).join(", ")}`);
}

function pick(key) { const w = [...NEEDS_YOU_STATES, ...PICK_NOTES, ...MERGE_CLICK_STATES].find(x => x.key === key); return { title: w.title, prompt: w.prompt }; }

/**
 * dialog-fit (a-focused-field-and-its-send-stay-in-view, dialogs): each desktop dialog in a short window, 844×390 (a
 * landscape phone is the desktop tier) and 1280×600, light and dark. A dialog drawn through DialogFrame must show its
 * action row inside the window without any scroll: the named button's box is inside the viewport and is what the page
 * hits at its centre. The question dialog has no footer (its Send follows the field it sends) and Dispatch sizes its
 * own frame, so they're shot without the check. PR stats' Turn on sheet runs in `--only pr-stats-settings,dialog-fit`
 * (its seed). Writes `dialog-fit.json`: each shot's action box against the window.
 */
const DIALOG_FIT_SIZES = { landscape: { width: 844, height: 390 }, laptop: { width: 1280, height: 600 } };
const dialogFitSeen = {};
/** Adds this run's boxes to dialog-fit.json: the dialogs and PR stats' sheet render in separate runs (their CLIs differ). */
async function writeDialogFit() {
  const file = join(out, "dialog-fit.json");
  const before = await fs.readFile(file, "utf8").then(JSON.parse, () => ({}));
  await fs.writeFile(file, JSON.stringify({ ...before, ...dialogFitSeen }, null, 2));
}
async function footerInView(page, name, button) {
  const b = page.getByRole("button", { name: button }).filter({ visible: true }).last();
  await b.waitFor();
  const r = await b.evaluate(el => { const r = el.getBoundingClientRect(); const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return { top: r.top, bottom: r.bottom, hit: !!hit && (el === hit || el.contains(hit)), vh: innerHeight }; });
  dialogFitSeen[name] = r;
  if (r.top < 0 || r.bottom > r.vh || !r.hit) throw new Error(`dialog-fit ${name}: ${button} is out of view (${Math.round(r.top)}–${Math.round(r.bottom)} in ${r.vh})`);
}
async function optimise(path, tool) {
  if (tool === "pngquant") await exec("pngquant", ["--force", "--skip-if-larger", "--quality", "70-95", "--strip", "--output", path, path]).catch(e => { if (e.code !== 98 && e.code !== 99) throw e; });
  if (tool === "oxipng") await exec("oxipng", ["-o", "4", "--strip", "safe", path]);
  return (await fs.stat(path)).size;
}

async function findOptimiser() {
  for (const tool of ["pngquant", "oxipng"]) if (await exec(tool, ["--version"], { timeout: 10000 }).then(() => true, () => false)) return tool;
  log("neither pngquant nor oxipng is on PATH; desktop shots use deviceScaleFactor 1.25 and Playwright's own PNGs");
  return null;
}

// ---------- What's new ----------
/** What's new is shot as an update to the CHANGELOG's newest stable from the stable before it (`whatsNewStables`). */
let WHATS_NEW_FROM = "1.4.0-beta.32";
let WHATS_NEW_TO = "2.0.0";
/** A stand-in `## 2.0.0` section, used when the CHANGELOG has none yet. */
const SAMPLE_2_0 = `## 2.0.0

- Home is one list of every workspace: what needs you first, then what Follow-up is fixing, what's running and what waits on others.
- Questions from agents come with lettered options and a recommendation. Your answer goes straight into the agent's chat.
- Follow-up sends review comments, conflicts and failed checks to the workspace's agent in one batch, and asks you only for decisions.
- The composer pill shows what needs you in the chat you're in.
- Getting started checks GitHub and the helper agents, and shows what Follow-up does on its own.
`;
/**
 * Review evidence for "What's new after every update" (not README images): the sheet after a minor update (2.0.1 to
 * 2.1.0, this repo's own 2.1.0 section) on desktop and phone, and Settings → General's switch on and off, desktop and
 * phone. The off state is set the way an agent would, through set_updates.
 */
async function whatsNewReview({ shoot, seeded, plugin, home, cli, call }) {
  const FROM = "2.0.1", TO = "2.1.0";
  const installed = (await cli("plugin", "ls")).find(row => row.id === "follow-up")?.path ?? plugin;
  const pkgPath = join(installed, "package.json");
  const pkg = JSON.parse(await fs.readFile(pkgPath, "utf8"));
  await fs.writeFile(pkgPath, JSON.stringify({ ...pkg, version: TO }, null, 2));
  await fs.writeFile(join(installed, "CHANGELOG.md"), await fs.readFile("CHANGELOG.md", "utf8"));
  await fs.writeFile(join(home, "plugin-data/follow-up/versions.json"), JSON.stringify({ running: FROM, previous: null, startedAt: null, hostSeen: FROM }));
  await cli("plugin", "reload", "follow-up");
  let seenVersion = null;
  await until(() => `the ${TO} worker (it reports ${seenVersion})`, async () => (seenVersion = (await call("follow.release-notes", {}).catch(() => ({ version: null }))).version) === TO, { tries: 120, every: 500 });
  const sheet = phone => async page => {
    await openHome(page, { keepDialogs: true });
    if (phone) await page.setViewportSize(PHONE);
    await page.getByText("What's new in Follow-up", { exact: true }).last().waitFor();
    await page.waitForFunction(() => [...document.images].every(i => i.complete), null, { timeout: 30000 });
  };
  await shoot("whats-new-minor", DESKTOP, "dark", sheet(false), { seen: FROM });
  await shoot("whats-new-minor-phone", PHONE, "light", sheet(true), { seen: FROM });
  const serverId = (await fs.readFile(join(home, "server-id"), "utf8")).trim();
  const LABEL = "Show What's new after updates";
  const general = phone => async page => {
    await page.goto(`${new URL(page.url()).origin}/settings/hosts/${serverId}/plugins/follow-up/projects`);
    if (phone) {
      await page.setViewportSize(PHONE);
      const row = page.getByText("General", { exact: true }).filter({ visible: true });
      await row.or(page.getByText(LABEL)).first().waitFor({ state: "visible" });
      if (!(await page.getByText(LABEL).first().isVisible())) await row.first().click();
    }
    const label = page.getByText(LABEL).first();
    await label.waitFor();
    await label.evaluate(el => el.scrollIntoView({ block: "center" }));
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    if (overflow) throw new Error("horizontal overflow");
    return null;
  };
  await shoot("whats-new-setting-on", DESKTOP, "dark", general(false), { seen: TO });
  await shoot("whats-new-setting-on-phone", PHONE, "light", general(true), { seen: TO });
  await actPlanned(call, seeded.workspaces.find(w => w.key === "audit").agentId, "set_updates", { enable_whats_new: false });
  await shoot("whats-new-setting-off", DESKTOP, "dark", general(false), { seen: TO });
  await shoot("whats-new-setting-off-phone", PHONE, "light", general(true), { seen: TO });
}

/**
 * Invariant 198 (`install-scoped-reads-follow-the-installed-version`), end to end: a live update under an open web
 * client whose client code didn't change (an rc or beta becoming its stable). The app stays open across the update
 * (checked by a mark on window); What's new must open by itself on Home, and Settings → General → Release notes must
 * show the new version on top with its Installed tag. Invented versions and notes. Frames and `notes-after-update.json`
 * go to `--out`; fails when either surface still shows the old version's notes.
 */
async function notesAfterUpdate({ shoot, plugin, home, cli, call }) {
  const FROM = "9.1.0-beta.3", TO = "9.1.0";
  const CHANGELOG = `# Release notes

## 9.1.0 (2026-11-30)

Sample notes for a made-up minor.

- **Acme rows show their owner** next to the title, so you see who's on what at a glance.
- **Review asks wait for green checks** before they reach your reviewers.
- Plus many smaller fixes.

## 9.0.2 (2026-11-20)

A made-up patch.

- **The panel opens faster** on big workspaces.
`;
  const installed = (await cli("plugin", "ls")).find(row => row.id === "follow-up")?.path ?? plugin;
  const pkgPath = join(installed, "package.json");
  const pkg = JSON.parse(await fs.readFile(pkgPath, "utf8"));
  const install = async version => {
    await fs.writeFile(pkgPath, JSON.stringify({ ...pkg, version }, null, 2));
    await cli("plugin", "reload", "follow-up");
    let seen = null;
    await until(() => `the ${version} worker (it reports ${seen})`, async () => (seen = (await call("follow.release-notes", {}).catch(() => ({ version: null }))).version) === version, { tries: 240, every: 500 });
  };
  await fs.writeFile(join(installed, "CHANGELOG.md"), CHANGELOG);
  await fs.writeFile(join(home, "plugin-data/follow-up/versions.json"), JSON.stringify({ running: "9.0.2", previous: null, startedAt: null, hostSeen: "9.0.2" }));
  await install(FROM);
  const context = await browser.newContext({ viewport: DESKTOP, colorScheme: "dark", reducedMotion: "reduce", timezoneId: "UTC", locale: "en-US" });
  await context.addInitScript(INIT, { seen: "9.0.2" });
  // The app's connection drops while the update runs (2026-12-01 live: the relay connection dropped and came back
  // around the new worker's start), so the app learns of it from the reconnect, not from the catalog event.
  let blackout = false; const sockets = new Set();
  await context.routeWebSocket(/.*/, ws => {
    if (blackout) { ws.close(); return; }
    sockets.add(ws); ws.onClose(() => sockets.delete(ws));
    const server = ws.connectToServer();
    ws.onMessage(m => server.send(m));
    // What the app hears: the home feed's version, and every catalog change (diagnostics in the result).
    server.onMessage(m => {
      ws.send(m);
      const text = typeof m === "string" ? m : m.toString("utf8");
      if (text.includes("plugin_catalog_changed")) heard.push({ at: Date.now(), catalog: true });
      const v = text.includes('"usageLive"') ? [...text.matchAll(/"version":"([^"]+)"/g)].at(-1)?.[1] : null;
      if (v) heard.push({ at: Date.now(), version: v });
    });
  });
  const heard = [];
  const page = await context.newPage();
  page.setDefaultTimeout(30_000);
  const result = { from: FROM, to: TO, reloaded: null, homeOpened: false, homeTop: null, settingsTop: null };
  const sheetTitle = () => page.getByText(/^What's new in Follow-up/).filter({ visible: true }).first();
  // The first version header in the open sheet, as its accessibility label reads ("9.1.0, installed, November 30, 2026").
  const topHeader = () => page.evaluate(() => [...document.querySelectorAll('[role="heading"][aria-label]')].map(e => e.getAttribute("aria-label")).find(l => /^\d+\.\d+\.\d+/.test(l ?? "")) ?? null);
  const closeSheet = async () => { await page.keyboard.press("Escape"); await sheetTitle().waitFor({ state: "hidden", timeout: 5_000 }).catch(() => {}); };
  try {
    await openHome(page);
    await page.getByText(`v${FROM}`, { exact: true }).first().waitFor();
    await page.waitForTimeout(1_500); // the release notes and onboarding reads land
    await page.evaluate(() => { window.__notesMark = "same-session"; });
    await shoot.now("notes-update-1-home-before", page, "dark");
    result.dropAt = Date.now(); blackout = true; for (const ws of [...sockets]) await ws.close().catch(() => {});
    await install(TO);
    blackout = false; result.backAt = Date.now();
    result.homeOpened = await sheetTitle().waitFor({ timeout: 30_000 }).then(() => true, () => false);
    result.reloaded = await page.evaluate(() => window.__notesMark !== "same-session");
    if (result.homeOpened) result.homeTop = await topHeader();
    await shoot.now("notes-update-2-home-after", page, "dark");
    if (result.homeOpened) await closeSheet();
    // Settings → General through the app (Home's version line), never a page load, then Release notes' See all.
    await page.getByText(/^v9\.1\.0/).first().click();
    await page.getByText("Release notes", { exact: true }).first().waitFor();
    await page.getByText("See all", { exact: true }).first().click();
    await sheetTitle().waitFor();
    await page.waitForTimeout(500);
    result.settingsTop = await topHeader();
    await shoot.now("notes-update-3-settings-after", page, "dark");
  } finally {
    result.heard = heard.slice(-12);
    await fs.writeFile(join(out, "notes-after-update.json"), JSON.stringify(result, null, 2));
    log("notes-after-update:", JSON.stringify(result));
    await context.close();
  }
  const fresh = top => !!top && top.startsWith(`${TO}, installed`);
  if (result.reloaded) throw new Error("notes-after-update: the page reloaded during the update, so nothing was proved");
  if (!result.homeOpened || !fresh(result.homeTop)) throw new Error(`notes-after-update: What's new didn't open on Home with ${TO} on top (${result.homeTop})`);
  if (!fresh(result.settingsTop)) throw new Error(`notes-after-update: Settings' Release notes read ${result.settingsTop}, not ${TO} installed`);
}

/** The stable versions a CHANGELOG has sections for, newest first (betas ship none). */
function whatsNewStables(changelog) {
  const versions = [...changelog.matchAll(/^## v?(\d+)\.(\d+)\.(\d+)(?=[ \t(]|$)/gm)].map(m => [+m[1], +m[2], +m[3]]);
  versions.sort((a, b) => b[0] - a[0] || b[1] - a[1] || b[2] - a[2]);
  const out = [...new Set(versions.map(v => v.join(".")))];
  if (out.length < 2) out.push(WHATS_NEW_FROM);
  return out;
}

/** The CHANGELOG for the What's new shot: --whats-new-changelog, else this repo's with a `## 2.0.0` section in front if it has none. */
async function whatsNewChangelog() {
  if (changelogArg) return fs.readFile(changelogArg, "utf8");
  const current = await fs.readFile("CHANGELOG.md", "utf8").catch(() => "# Release notes\n");
  if (/^## 2\.0\.0\b/m.test(current)) return current;
  const at = current.search(/^## /m);
  return at < 0 ? `${current.trimEnd()}\n\n${SAMPLE_2_0}` : `${current.slice(0, at)}${SAMPLE_2_0}\n${current.slice(at)}`;
}

// ---------- main ----------
const root = await fs.mkdtemp(join(tmpdir(), "follow-shots-"));
const home = join(root, "home"); const plugin = join(root, "plugin"); const fixture = join(root, "fixture"); const bin = join(root, "bin");
const clockFile = join(root, "clock-offset");
const attachDir = only.includes("chat-images") ? await writeAttachmentFixture() : null;
/**
 * A real attached screenshot for `--only chat-images`, where Paseo keeps one: a `paseo-attachments-<random>` folder in
 * the OS temp dir (follow.attachment-image reads nothing else), `<sha256>.png`
 * (a small drawn PNG: a fictional checkout card whose Pay button overlaps its total), filled into CHAT_IMG_STATES.
 */
async function writeAttachmentFixture() {
  const { deflateSync } = await import("node:zlib");
  const W = 360, H = 220;
  const px = Buffer.alloc((W * 4 + 1) * H);
  const rect = (x0, y0, x1, y1, [r, g, b]) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const o = y * (W * 4 + 1) + 1 + x * 4; px[o] = r; px[o + 1] = g; px[o + 2] = b; px[o + 3] = 255; } };
  rect(0, 0, W, H, [236, 239, 244]); rect(24, 20, W - 24, H - 20, [255, 255, 255]);
  rect(44, 44, 220, 58, [60, 66, 80]); rect(44, 72, 160, 82, [170, 176, 188]); rect(44, 92, 190, 102, [170, 176, 188]);
  rect(196, 132, 316, 150, [60, 66, 80]); rect(176, 140, 316, 180, [37, 99, 235]); rect(216, 154, 276, 166, [255, 255, 255]);
  rect(170, 126, 322, 128, [220, 38, 38]); rect(170, 186, 322, 188, [220, 38, 38]); rect(170, 126, 172, 188, [220, 38, 38]); rect(320, 126, 322, 188, [220, 38, 38]);
  const crc = b => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return ~c >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 6;
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(px)), chunk("IEND", Buffer.alloc(0))]);
  const folder = await fs.mkdtemp(join(tmpdir(), "paseo-attachments-"));
  await fs.chmod(folder, 0o700);
  const file = join(folder, `${createHash("sha256").update(png).digest("hex")}.png`);
  await fs.writeFile(file, png, { mode: 0o600 });
  const gone = join(folder, `${createHash("sha256").update("cleared").digest("hex")}.png`);
  for (const s of CHAT_IMG_STATES) {
    s.prompt = s.prompt.replace("{{ATTACH}}", `file://${file}`);
    for (const step of s.steps) if (step.item?.text) step.item.text = step.item.text.replace("{{GONE}}", `file://${gone}`);
  }
  return folder;
}
/**
 * An agent tool, planned then confirmed. The worker reads a moved clock up to a beat late under load, so a plan made on
 * the old time can already read as expired on the new one: plan again (a fresh dry run), at most three times.
 */
async function actPlanned(call, agentId, tool, args) {
  for (let attempt = 1; ; attempt++) {
    const plan = await call("follow.agent-act", { agentId, tool, args });
    if (!plan.planId) return plan;
    try { return await call("follow.agent-act", { agentId, tool, args: { ...args, confirm: true, planId: plan.planId } }); }
    catch (error) { if (attempt >= 3 || !/plan expired/i.test(String(error?.message))) throw error; await new Promise(r => setTimeout(r, 500)); }
  }
}
/**
 * Moves the daemon's clock to `fakeMs` and waits until the worker has read it. From then on it crawls (1 ms per real
 * second, `rate`), so everything a phase creates or updates gets the same time to the second, however long it takes.
 */
async function setDaemonClock(fakeMs, rate = 0.001) {
  await fs.writeFile(clockFile, JSON.stringify({ fake: fakeMs, real: Date.now(), rate }));
  await new Promise(r => setTimeout(r, 300));
  // The daemon closes connections whose lease looks expired after the clock moves, so start a fresh one each time.
  if (daemonUrl) await connect();
}

let daemon; let client; let api; let browser; let daemonUrl = null;
/** Starts the isolated daemon again on the same home and port (the feeds check's daemon restart). */
let respawnDaemon = null;
/** The first worker crash in the harness daemon's log, or null (set once the daemon starts). */
let crashed = async () => null;
/** The fake GitHub's HTTPS server: closed in stopDaemon, or its listening socket keeps the run (and its harness slot) alive after "done". */
let github = null;
/** (Re)connects `client` and `api` to the isolated daemon. */
async function connect() {
  await api?.dispose?.()?.catch?.(() => {}); await client?.close().catch(() => {});
  client = new DaemonClient({ url: daemonUrl, clientId: "follow-shots", clientType: "cli", reconnect: { enabled: false }, suppressSendErrors: true });
  await client.connect();
  api = createPaseoApi(client);
}
const stopDaemon = async () => {
  await browser?.close().catch(() => {}); browser = null;
  await api?.dispose?.().catch?.(() => {}); await client?.close().catch(() => {}); client = null;
  await github?.close().catch(() => {}); github = null;
  if (daemon && daemon.exitCode === null) {
    daemon.kill("SIGTERM");
    for (let i = 0; i < 40 && daemon.exitCode === null; i++) await new Promise(r => setTimeout(r, 100));
    if (daemon.exitCode === null) daemon.kill("SIGKILL");
  }
};
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => { void stopDaemon().finally(() => Promise.all([fs.rm(root, { recursive: true, force: true }), attachDir ? fs.rm(attachDir, { recursive: true, force: true }) : null]).finally(() => process.exit(130))); });

const results = [];
// What the scenes in scripts/shots/ use from this script. Run state that changes (a respawned daemon, the fixture
// files) is a getter, so a scene always reads the current value. tests/screenshot-scenes.test.ts checks every name.
const kit = {
  ACT_TRUST,
  activityLinkBox,
  actPlanned,
  AF_NOW_MIN,
  AF_PINNED,
  AF_RECENT,
  agentTitleFor,
  arg,
  argv,
  at,
  AT_STATES,
  ATTENTION_STATES,
  BASE,
  BASE_DESKTOP,
  bash,
  BATCH_CHURN_STATES,
  briefSinceQueue,
  get browser() { return browser; }, set browser(v) { browser = v; },
  CARD_STATES,
  cardSpecs,
  CC_STATES,
  cdpRowChips,
  CHAT_IMG_STATES,
  checkNeedDot,
  CL_STATES,
  clearDock,
  clickWorkspaceTab,
  get client() { return client; }, set client(v) { client = v; },
  clockFile,
  CLOSED_SETTLED_STATES,
  get daemon() { return daemon; }, set daemon(v) { daemon = v; },
  DESKTOP,
  DIALOG_FIT_SIZES,
  fail,
  failures,
  footerInView,
  get GL_FIXTURE_FILE() { return GL_FIXTURE_FILE; }, set GL_FIXTURE_FILE(v) { GL_FIXTURE_FILE = v; },
  get GL_IMAGE_FILE() { return GL_IMAGE_FILE; }, set GL_IMAGE_FILE(v) { GL_IMAGE_FILE = v; },
  get GL_LOG() { return GL_LOG; }, set GL_LOG(v) { GL_LOG = v; },
  GL_REPO,
  GL_RERUN,
  GL_STATES,
  GROUP_ALIKE_STATES,
  home,
  inboxTicks,
  INIT,
  log,
  MD_LIST_STATES,
  MERGE_CLICK_STATES,
  MOVES,
  msg,
  nativeSettingsTabs,
  NEEDS_YOU_ROWS_BACKLOG,
  NEEDS_YOU_ROWS_STATES,
  NEEDS_YOU_STATES,
  NEW_NAME,
  newIssues,
  NOW_LINE_STATES,
  NT_STATES,
  ONE_ROW_STATES,
  only,
  openChat,
  openHome,
  openSettingsAt,
  get ORIGIN() { return ORIGIN; }, set ORIGIN(v) { ORIGIN = v; },
  out,
  OV_ENGINE,
  OV_HELD,
  OV_STATES,
  PA_STATES,
  PAGED_STATES,
  PASEO_ACTIONS,
  paseo016,
  paseoAtLeast,
  paseoVersion,
  PEEK_STATES,
  PERSON_PART_STATES,
  PH_STATES,
  PHONE,
  pick,
  PR_NOW_STATES,
  PR_SCALE,
  PR_SCALE_STATES,
  PROGRESS_STATES,
  PRS_FIXTURE,
  PRS_GL,
  PRS_KNOWN,
  get PRS_LIMIT_RESET() { return PRS_LIMIT_RESET; }, set PRS_LIMIT_RESET(v) { PRS_LIMIT_RESET = v; },
  PRS_LOAD_CASE,
  PRS_LOAD_HOLD,
  PRS_LOAD_LOG,
  PRS_PUSHED,
  PRS_REVIEWS_SENT,
  get PRS_SEARCH_LIMITED() { return PRS_SEARCH_LIMITED; }, set PRS_SEARCH_LIMITED(v) { PRS_SEARCH_LIMITED = v; },
  get PRS_SLOW_MS() { return PRS_SLOW_MS; }, set PRS_SLOW_MS(v) { PRS_SLOW_MS = v; },
  PRS_UNREAD,
  prsImagePng,
  prsSearchReply,
  PTR_STATES,
  QB_STATES,
  QL_LAYOUT_STATES,
  QL_PAGE,
  QL_STATES,
  QN_LONG,
  QN_STATES,
  R_CARDS,
  R_STATES,
  RC_STATES,
  READ_PILL_STATES,
  get respawnDaemon() { return respawnDaemon; }, set respawnDaemon(v) { respawnDaemon = v; },
  RESTACK_WAIT_STATES,
  REVIEW_MODE_STATES,
  REVIEWERS_CLICK_STATES,
  RL_STATES,
  rpc,
  RS_STATES,
  RUNNING_NEEDS_STATES,
  SCHEDULED_STATES,
  scrollsSideways,
  seedFullDay,
  sendAgentNote,
  SENDING_STATES,
  get SERVER_ID() { return SERVER_ID; }, set SERVER_ID(v) { SERVER_ID = v; },
  setDaemonClock,
  SETTINGS_SCREENS,
  SETTINGS_TITLES,
  settle,
  SI_STATES,
  SIDEBAR,
  STALE_ROWS_STATES,
  statsHeaderAligned,
  STEPS_MD_STATES,
  think,
  tool,
  UI_SIZE,
  until,
  UPDATES_SCENARIOS,
  UPDATES_STATES,
  UPDATES_VOLUME,
  V4_STATES,
  VIEW,
  WHO_MERGES_STATES,
  get widePass() { return widePass; }, set widePass(v) { widePass = v; },
  WORKSPACES,
  writeCardFixtures,
  writeDialogFit,
};
for (const scene of SCENES) scene.init(kit);

try {
  await Promise.all([home, plugin, fixture, bin, out].map(p => fs.mkdir(p, { recursive: true })));
  const port = await freePort();
  const url = `ws://127.0.0.1:${port}/ws`;
  // A stranger's Paseo has its defaults: the agent MCP on, and Claude and Codex on, found on PATH or not. Each points at
  // this run's own path (the stand-in, or nothing), so the host's real CLI is never found.
  // Claude and Codex stay on (`real`) because their command is this run's own, never the host's.
  const onboardingProviders = variant ? Object.keys(PROVIDER_TOOLS) : [];
  await fs.writeFile(join(home, "config.json"), JSON.stringify(harnessConfig({ port, webUi: true, mcp: !!variant, real: onboardingProviders,
    providers: Object.fromEntries(onboardingProviders.map(id => [id, { command: { mode: "replace", argv: [join(variant.providers.includes(id) ? bin : join(root, "not-installed"), id)] } }])) })));
  // One pack at a time per checkout: prepack writes the shipped client entry (index.client.ts) into the checkout and
  // postpack deletes it, so a run packing beside another lost it to the other's postpack. Its tarball then had only the
  // source entry, and Paseo 0.21.5's build refused shared/own-version.ts's package.json import (outside-runs, 2026-12-18).
  const packLock = join(tmpdir(), `follow-shots-pack-${createHash("sha1").update(process.cwd()).digest("hex").slice(0, 12)}.lock`);
  const packed = JSON.parse((await exec("flock", [packLock, "npm", "pack", "--json", "--pack-destination", root], { timeout: 300000 })).stdout)[0];
  await exec("tar", ["-xzf", join(root, packed.filename), "--strip-components=1", "-C", plugin]);
  await linkRuntimeDeps(plugin);
  if (argv.includes("--menus-before")) {
    // Only the isolated packed copy changes: preserve main's original UI for before evidence while developing the fix.
    const archive = join(root, "menus-baseline.tar");
    await exec("git", ["archive", "--format=tar", `--output=${archive}`, arg("--menus-baseline-ref", "origin/main"), "client"]);
    await exec("tar", ["-xf", archive, "-C", plugin]);
  }
  if (asVersion) {
    const pkgPath = join(plugin, "package.json");
    await fs.writeFile(pkgPath, JSON.stringify({ ...JSON.parse(await fs.readFile(pkgPath, "utf8")), version: asVersion }, null, 2));
  }
  await fs.writeFile(join(fixture, "paseo-plugin.json"), JSON.stringify({ id: "followup-fixture", requirements: { paseo: ">=0.11.0" } }));
  await fs.writeFile(join(fixture, "index.server.ts"), await fs.readFile("scripts/fixture-provider.ts", "utf8"));
  // send-setup: the send-to-paseo stand-in Setup's Install puts in (FOLLOW_UP_SEND_TO_PASEO_SOURCE below).
  if (only.includes("gitlab") || only.includes("prs-gitlab")) GL_FIXTURE_FILE = join(root, "glab-fixture.json");
  if (only.includes("gitlab")) await fs.writeFile(join(root, "glab-fixture.json"), JSON.stringify(glFixture()));
  if (only.includes("prs-gitlab")) { GL_IMAGE_FILE = join(root, "gl-delivery-log.png"); GL_LOG = join(root, "glab.log"); await fs.writeFile(join(root, "glab-fixture.json"), JSON.stringify(prsGlFixture())); }
  const sendStub = join(root, "send-to-paseo-stub");
  if (only.includes("send-setup") || only.includes("approvals")) {
    await fs.mkdir(sendStub, { recursive: true });
    await fs.writeFile(join(sendStub, "paseo-plugin.json"), JSON.stringify({ id: "send-to-paseo", name: "Send to Paseo", requirements: { paseo: ">=0.11.0" } }));
    await fs.writeFile(join(sendStub, "index.server.ts"), await fs.readFile("scripts/send-to-paseo-stub.ts", "utf8"));
  }
  await fs.writeFile(join(root, "clock.cjs"), CLOCK_PRELOAD);
  await writePrImages(join(root, "pr-images"));
  await fs.writeFile(join(home, "gh-fixture.json"), JSON.stringify({ ...pulls(), ...(only.includes("pr-scale") ? prScalePulls() : {}), ...(only.includes("pr-stats-settings") || only.includes("loading-pr") ? { _statsSearch: 1840 } : {}), ...(only.includes("prs-undo") || only.includes("prs-load") ? prsUndoPulls() : {}), ...(only.includes("prs-send-fix") ? prsSendFixPulls() : {}), ...(only.includes("rerun-checks") ? rerunChecksPulls() : {}), ...(only.includes("pr-hover") || only.includes("prs-load") ? prHoverPulls() : {}), ...Object.assign({}, ...SCENES.filter(sc => sc.names.some(n => only.includes(n))).map(sc => sc.pulls?.() ?? {})) }));
  if (only.includes("pr-stats-settings") || only.includes("loading-pr")) await seedPrStatsSettings(join(home, "plugin-data", "follow-up"));
  if (wants("pr-stats")) await seedPrStats(join(home, "plugin-data", "follow-up"));
  if (!variant || variant.gh) { await fs.writeFile(join(bin, "gh"), fakeGh(join(home, "gh-fixture.json"))); await fs.chmod(join(bin, "gh"), 0o700); }
  // Stand-ins Paseo finds on PATH (it only checks the binary resolves): never the host's real CLI, and they never run a model.
  for (const id of (variant?.providers ?? []).filter(p => p === "claude" || p === "codex")) { await fs.writeFile(join(bin, id), id === "codex" && variant.codexTrust ? codexHooksStandIn(variant.codexTrust) : `#!/bin/sh\ncase "$1" in --version|-v) echo "${id} 1.0.0 (stand-in)"; exit 0;; esac\nexec cat >/dev/null\n`); await fs.chmod(join(bin, id), 0o700); }
  // PR reads go over HTTPS (server/github-api.ts) to this fake, which answers with the same fixture gh.
  if (variant?.gh) {
    // A stranger's gh is signed in with an active account (gh auth token answers without --user) and knows who it is.
    await fs.rename(join(bin, "gh"), join(bin, "gh-fixture"));
    await fs.writeFile(join(bin, "gh"), `#!/bin/sh\nif [ "$1" = api ] && [ "$2" = user ]; then echo '{"login":"alice-example"}'; exit 0; fi\nexec ${JSON.stringify(join(bin, "gh-fixture"))} "$@"\n`); await fs.chmod(join(bin, "gh"), 0o700);
  }
  github = await fakeGithub({ dir: root, gh: join(bin, "gh"),
    // The workspace PR sheet reads the PR's detail (invariant 377): pr-sheet and gallery get that read only, and any
    // set below that brings its own handle keeps it.
    ...(only.includes("pr-sheet") || only.includes("gallery") ? { handle: prsDetailOnly, handleGraphql: true } : {}),
    ...(only.includes("own-repos") ? { owners: ["example", "acme", "dana-dev"], logins: ["dana-dev"] } : {}), ...(wants("fixture-owners") ? { owners: ["example", "acme", ...(only.includes("view-r") ? ["octo"] : [])] } : {}), ...(only.includes("brief-design") ? { owners: ["example", "acme"], logins: ["fixture-alice"] } : {}), ...(variant?.gh ? { handle: ({ path }) => path === "user" ? { status: 200, body: { login: "alice-example" } } : null } : {}),
    // overseer-setup: the day's GitHub read (review-requested:@me, as the active account) answers, with nothing asked.
    ...(only.includes("overseer-setup") ? { active: "fixture-example", handle: ({ path }) => path.startsWith("search/issues") ? { status: 200, body: { total_count: 0, items: [] } } : path === "user" ? { status: 200, body: { login: "alice-example" } } : null } : {}),
    ...(only.includes("prs-instant") ? { handle: prsSlowHandle, handleGraphql: true, logins: ["fixture-kai"] } : {}),
    ...(wants("prs-api") ? { handle: prsHandle, handleGraphql: true, logins: ["fixture-kai"] } : {}),
    ...(only.includes("prs-load") ? { handle: prsLoadHandle, handleGraphql: true, logins: ["fixture-kai"] } : {}),
    ...(only.includes("prs-steady") ? { handle: prsSteadyHandle, handleGraphql: true, logins: ["fixture-kai"] } : {}) });
  if (variant?.gh) await fs.writeFile(join(root, "gh-auth"), `#!/bin/sh\n[ "$1" = auth ] && [ "$2" = token ] && echo fixture-token-example && exit 0\nexit 1\n`);
  // No mcpproxy for a stranger: harnessEnv's stub, which exits like a missing tool. overseer-setup: a teammate's host,
  // where mcpproxy isn't installed at all (ENOENT, below), so the agent reader is the host and the invite shows.
  const noMcpproxy = !!variant || only.includes("overseer-setup");
  await fs.writeFile(join(home, "linear-fixture.json"), JSON.stringify(linearIssues()));
  await fs.writeFile(join(home, "linear-list.json"), JSON.stringify(wants("linear-new-issues") ? newIssues() : []));
  if (!noMcpproxy) {
    await fs.writeFile(join(bin, "mcpproxy"), fakeMcpproxy(join(home, "linear-fixture.json"), join(home, "linear-list.json"))); await fs.chmod(join(bin, "mcpproxy"), 0o700);
    // A slip in the fake's template (an escape that lands as a real newline) fails every tool call as "couldn't run the
    // read", far from its cause: check the fake parses before any shot uses it.
    await exec(process.execPath, ["--check", join(bin, "mcpproxy")]);
  }
  if (argv.includes("--rename-review")) { await fs.writeFile(join(bin, "claude"), fakeClaude(join(home, "claude-mode"))); await fs.chmod(join(bin, "claude"), 0o700); }
  else if (only.includes("morning-brief")) { await fs.writeFile(join(bin, "claude"), fakeAskClaude()); await fs.chmod(join(bin, "claude"), 0o700); }
  // overseer-setup: Claude Code with no MCP servers yet (`claude mcp list`), and nothing else it answers: no model runs.
  else if (only.includes("overseer-setup")) { await fs.writeFile(join(bin, "claude"), `#!/bin/sh\ncase "$1 $2" in "mcp list") echo "No MCP servers configured."; exit 0;; esac\ncase "$1" in --version|-v) echo "claude 1.0.0 (stand-in)"; exit 0;; esac\nexit 1\n`); await fs.chmod(join(bin, "claude"), 0o700); }
  else if (wants("compass-claude")) { await fs.writeFile(join(bin, "claude"), fakeCompassClaude()); await fs.chmod(join(bin, "claude"), 0o700); }
  // switches only: every mcpproxy and claude run is logged (real ms, its arguments), for the off-means-off count.
  if (only.includes("switches")) for (const name of ["mcpproxy", "claude"]) {
    await fs.rename(join(bin, name), join(bin, `${name}-logged`));
    await fs.writeFile(join(bin, name), `#!/bin/sh\nprintf '%s %s\\n' "$(date +%s%3N)" "$(printf '%s ' "$@" | cut -c1-240)" >> ${JSON.stringify(join(home, `calls-${name}.log`))}\nexec ${JSON.stringify(join(bin, `${name}-logged`))} "$@"\n`);
    await fs.chmod(join(bin, name), 0o700);
  }
  // Real speed while the daemon starts and the plugin installs; seeding and shooting crawl (setDaemonClock).
  // It starts ten minutes before BASE, so the clock only ever moves forward.
  await fs.writeFile(clockFile, JSON.stringify({ fake: at(-10), real: Date.now(), rate: 1 }));
  // sending only: a fake cgroup at 10% of memory.high from the start (the governor finds its cgroup once), raised later.
  if (wants("fake-cgroup")) { process.env.FOLLOW_SHOTS_CGROUP = join(root, "cgroup.json"); await fs.writeFile(process.env.FOLLOW_SHOTS_CGROUP, JSON.stringify({ high: 1000, current: 100 })); }
  // view-r: the same file, off (no meter, nothing held) until the ov-held-* shots put the host's CPU under load.
  if (only.includes("view-r") && !process.env.FOLLOW_SHOTS_CGROUP) { process.env.FOLLOW_SHOTS_CGROUP = join(root, "cgroup.json"); await fs.writeFile(process.env.FOLLOW_SHOTS_CGROUP, JSON.stringify({ high: 1000, current: 220, on: false })); }

  const env = harnessEnv(root, { home, strip: github.strip, set: { ...github.env, FOLLOW_UP_HOOKED_PROVIDERS: FIXTURE_PROVIDER, ...(process.env.FOLLOW_SHOTS_CGROUP ? { FOLLOW_SHOTS_CGROUP: process.env.FOLLOW_SHOTS_CGROUP } : {}), ...(argv.includes("--overseer-review") || PASTE_LIKE(only) || wants("overseer-provider") ? { FOLLOW_UP_OVERSEER_PROVIDER: "followup-fixture/fixture" } : {}), ...(PASTE_LIKE(only) || only.includes("your-questions") ? { FOLLOW_UP_HARNESS_IMAGE_PROVIDERS: "followup-fixture" } : {}), ...(only.includes("whats-new") ? { FOLLOW_UP_UPDATES_DEMO: "1" } : {}), ...(only.includes("send-setup") || only.includes("approvals") ? { FOLLOW_UP_SEND_TO_PASEO_SOURCE: join(root, "send-to-paseo-stub") } : {}), ...(only.includes("gitlab") || only.includes("prs-gitlab") ? { FOLLOW_UP_GLAB_BIN: fileURLToPath(new URL("../tests/fixtures/fake-glab.mjs", import.meta.url)), FAKE_GLAB_FIXTURE: join(root, "glab-fixture.json"), ...(GL_LOG ? { FAKE_GLAB_LOG: GL_LOG } : {}) } : {}), FOLLOW_SHOTS_IMAGES: join(root, "pr-images"), PASEO_DAEMON_URL: url, PASEO_SERVER_ID: "srv_followupshots", FIXTURE_MODEL_LABEL: "Agent", PASEO_RELAY_ENABLED: "false", PASEO_WEB_UI_ENABLED: "true", PATH: `${bin}:${process.env.PATH}`, ...((variant && !variant.gh) || (only.includes("prs-gitlab") && PRS_GL === "only") ? { FOLLOW_UP_GH_BIN: join(root, "no-such-dir", "gh") } : {}), FOLLOW_SHOTS_CLOCK: clockFile, NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --require ${join(root, "clock.cjs")}`.trim(), TZ: "UTC" } });
  // No gh at all: harnessEnv stubs it with an exit-127 script, and a stranger's host has none.
  if (variant && !variant.gh) await fs.rm(join(root, ".harness-stubs", "gh"), { force: true });
  // overseer-setup: no mcpproxy anywhere on PATH (spawning it is ENOENT, as on a host that never installed it): the stub
  // goes, and so does every directory outside the run that holds a real one (the stubs still shadow claude, gh and the rest).
  if (only.includes("overseer-setup")) {
    await fs.rm(join(root, ".harness-stubs", "mcpproxy"), { force: true });
    // A directory that holds one is replaced by a copy of its links without it, so paseo, node and the rest still resolve.
    const dirs = [];
    for (const [i, d] of env.PATH.split(":").entries()) {
      if (d.startsWith(root) || !existsSync(join(d, "mcpproxy"))) { dirs.push(d); continue; }
      const shadow = join(root, `path-without-mcpproxy-${i}`); await fs.mkdir(shadow, { recursive: true });
      for (const name of await fs.readdir(d)) if (name !== "mcpproxy") await fs.symlink(join(d, name), join(shadow, name)).catch(() => undefined);
      dirs.push(shadow);
    }
    env.PATH = dirs.join(":");
  }
  // A plugin install builds the plugin, which takes minutes on a busy machine; everything else answers in seconds.
  const cli = async (...args) => JSON.parse((await exec("paseo", ["--home", home, "--json", ...args], { env, timeout: args[1] === "install" || args[1] === "reload" ? 600000 : 120000, maxBuffer: 1 << 22 })).stdout);
  const daemonLog = openSync(join(root, "daemon.log"), "a");
  crashed = async () => daemonCrashes(await fs.readFile(join(root, "daemon.log"), "utf8").catch(() => ""))[0] ?? null;
  daemon = spawnDaemon(["daemon", "run", "--home", home], { env, stdio: ["ignore", daemonLog, daemonLog] });
  respawnDaemon = async () => {
    daemon = spawnDaemon(["daemon", "run", "--home", home], { env, stdio: ["ignore", daemonLog, daemonLog] });
    for (let i = 0; ; i++) {
      try { await cli("workspace", "ls"); break; }
      catch { if (daemon.exitCode !== null || i > 240) throw new Error(`the restarted daemon did not come up; see ${join(root, "daemon.log")}`); await new Promise(r => setTimeout(r, 250)); }
    }
    await connect();
  };
  for (let i = 0; ; i++) {
    try { await cli("workspace", "ls"); break; }
    catch { if (daemon.exitCode !== null) throw new Error(`isolated daemon exited; see ${join(root, "daemon.log")}`); if (i > 120) throw new Error("isolated daemon did not start"); await new Promise(r => setTimeout(r, 250)); }
  }
  if (!variant || variant.providers.includes("fixture")) await cli("plugin", "install", fixture);
  // outside-runs: Follow-up reads Progress's run files only while Paseo lists a `progress` plugin (an uninstalled owner's
  // runs show nowhere, server/outside-runs). An empty stand-in with that id, in before Follow-up so its worker's first
  // plugin-list read (cached PLUGIN_LIST_TTL_MS) already sees it.
  if (only.includes("outside-runs")) {
    const stand = join(root, "progress-stand-in"); await fs.mkdir(stand, { recursive: true });
    await fs.writeFile(join(stand, "paseo-plugin.json"), JSON.stringify({ id: "progress", name: "Progress (stand-in)", requirements: { paseo: ">=0.11.0" } }));
    await fs.writeFile(join(stand, "index.server.ts"), "export default function contribute() { return () => {}; }\n");
    await cli("plugin", "install", stand);
  }
  await cli("plugin", "install", plugin);
  // progress: Progress 1.17.1 beside Follow-up (packed with --ignore-scripts; its scripts never run).
  // progress: Progress beside Follow-up, from an unpacked package directory you give (its scripts never run).
  if (only.includes("progress")) { const pkg = arg("--progress-pkg", null); if (!pkg) fail("--only progress needs --progress-pkg <unpacked Progress package directory>"); await cli("plugin", "install", pkg); }
  daemonUrl = url; await connect();
  // A plugin reload (What's new) can drop the connection too: Follow-up RPCs reconnect once.
  const call = async (method, input) => {
    try { return await client.invokePluginRpc("follow-up", method, input); }
    catch (error) {
      if (!/clos|connect|socket|lease|transport/i.test(String(error?.message))) throw error;
      await connect();
      return client.invokePluginRpc("follow-up", method, input);
    }
  };
  ORIGIN = `http://127.0.0.1:${port}`; SERVER_ID = (await fs.readFile(join(home, "server-id"), "utf8")).trim();
  log(`isolated daemon on 127.0.0.1:${port} (${paseoVersion}), root ${root}`);

  const { chromium } = createRequire(join(process.env.PLAYWRIGHT_CORE, "package.json"))("playwright-core");
  // Headless Chromium hides scrollbars by default; the notes review shows them, as the notes' bar is part of the review.
  // dictation-boxes: a fake paseo-dictation engine on its socket, and a fake mic (Chromium's beep, no permission prompt).
  if (only.includes("dictation-boxes")) await fakeDictationEngine(home);
  browser = await launchBrowser(chromium, { executablePath: process.env.CHROMIUM, headless: true, ...(argv.includes("--notes-review") || argv.includes("--scrollbars") || only.includes("cards") && argv.includes("--shot") && /card-scrollbar/.test(argv[argv.indexOf("--shot") + 1]) ? { ignoreDefaultArgs: ["--hide-scrollbars"] } : {}), ...(only.includes("dictation-boxes") ? { args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] } : {}) });
  // A font without a bold face drew every semibold regular on the phone (invariant 120): refuse to render on one.
  const fontProblem = await fontWeightProblem(browser);
  if (fontProblem) throw new Error(fontProblem);
  const shoot = makeShooter({ browser, port, out, scheme, optimiser, results, crashed });

  // setup: setup's popup on this fresh install (its welcome page), before anything is seeded.
  if (only.includes("setup")) await shoot("setup", { width: 1440, height: 900 }, "dark", async page => {
    await openHome(page, { keepDialogs: true });
    // Under reduced motion (the context's) StepFade shows the page at once, so there is no fade to wait out.
    await page.getByText("Welcome to Follow-up").first().waitFor();
  });
  // setup-popup (invariants 435, 451): setup's popup on this fresh install, every page: Welcome, Connect, Choose (top and
  // end), In your sidebar, Send to Paseo (not installed here; send-setup shoots its other states), Close and Done (top
  // and end), on a phone (390x844), a narrow window (the side panel, 860), 1440, 1920 and 2560, light and dark.
  if (only.includes("setup-popup")) {
    // Closed before done: once setup is finished, Set up again closed half way goes back to finished (invariant 244).
    const frames = [["welcome", null], ["connect", "connect"], ["choose", "choose"], ["choose-end", "choose"], ["sidebar", "sidebar"], ["send", "send"], ["closed", "connect"], ["done", "send"], ["done-end", "send"]];
    const sizes = SETUP_SIZES;
    const pick = process.env.SETUP_POPUP_SIZES?.split(",");
    const only_frames = process.env.SETUP_POPUP_FRAMES?.split(",");
    for (const [frame, step] of frames.filter(([f]) => !only_frames || only_frames.includes(f))) for (const [device, vp] of sizes.filter(([d]) => !pick || pick.includes(d))) for (const theme of ["light", "dark"]) {
      await shoot(`setup-popup-${frame}-${device}-${theme}`, vp, theme, async page => {
        await call("follow.set-onboarding", { action: "restart" });
        if (step) await call("follow.set-onboarding", { action: "step", step });
        // The context opens at the 1440 desktop: the panel and wide sizes take theirs before Home loads.
        if (vp.width >= 768 && vp.width !== DESKTOP.width) await page.setViewportSize(vp);
        await openHome(page, { keepDialogs: true });
        if (vp.width < 768) await page.setViewportSize(vp);
        if (frame === "welcome") await page.getByText("Welcome to Follow-up").first().waitFor();
        else await page.getByRole("progressbar").first().waitFor();
        if (step === "connect") await page.getByText("Checking…").first().waitFor({ state: "hidden", timeout: 30000 }).catch(() => {});
        if (frame === "choose-end") { await page.getByText("Tell me first").filter({ visible: true }).last().waitFor(); await scrollStepToEnd(page, "Tell me first"); }
        // Close: the popup goes away and Home keeps its one Finish setup line.
        if (frame === "closed") { await page.getByLabel("Set up Follow-up").filter({ visible: true }).first().getByRole("button", { name: "Close", exact: true }).click(); await page.getByRole("button", { name: "Finish setup" }).filter({ visible: true }).first().waitFor(); }
        if (frame.startsWith("done")) { await page.getByRole("button", { name: "Finish" }).filter({ visible: true }).click(); await page.getByText("You're set up").first().waitFor(); }
        if (frame === "sidebar") { await page.getByLabel("Preview of the sidebar").filter({ visible: true }).first().waitFor(); await page.waitForTimeout(600); }
        if (frame === "send") { await page.getByText("Not installed", { exact: false }).filter({ visible: true }).first().waitFor({ timeout: 30000 }); await page.waitForTimeout(1200); }
        if (frame === "done-end") { await page.getByText("More you can turn on").filter({ visible: true }).last().waitFor(); await scrollStepToEnd(page, "Sources"); }
        await page.waitForTimeout(700);
      });
    }
    await call("follow.set-onboarding", { action: "restart" });
  }
  // sidebar-setup (invariants 289, 451): setup's In your sidebar page with "Or make Follow-up the whole sidebar".
  // First its picture, Paseo's Settings → Sidebar with Follow-up picked, cropped to the Sidebar view section at 2x
  // (follow-up-sidebar-setup-<theme>.png, copied to docs/screenshots for the raw URL the step loads). Then the step
  // with Paseo's default sidebar, desktop and 390x844, light and dark (the picture served from the fresh crop), and a
  // check that the group is gone once Follow-up is the sidebar.
  if (only.includes("sidebar-setup")) {
    const { SIDEBAR_SETUP_IMAGE } = await tsImport("../shared/sidebar-setup.ts", import.meta.url);
    const GROUP = "Or make Follow-up the whole sidebar";
    const pick = async page => {
      await page.goto(`${ORIGIN}/settings/sidebar`);
      await page.getByText("Default view", { exact: true }).first().click();
      await page.getByText("Follow-up: Needs you", { exact: true }).last().click();
      await page.getByText("Follow-up: Needs you", { exact: true }).first().waitFor();
      await page.waitForTimeout(400);
    };
    // The picture is for Paseo before 0.21 only (0.21 gets the one click): shot from an older host.
    if (!paseoAtLeast(paseoVersion, 0, 21)) for (const theme of ["light", "dark"]) await shoot(`sidebar-setup-picture-${theme}`, DESKTOP, theme, async page => {
      await pick(page);
      // The section's heading and its card, whole: the card is the first bordered box around the "View" row.
      const head = await page.getByText("Sidebar view", { exact: true }).first().boundingBox();
      const card = await page.getByText("View", { exact: true }).first().evaluate(el => {
        for (let n = el; n; n = n.parentElement) if (parseFloat(getComputedStyle(n).borderTopWidth) > 0) { const r = n.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; }
        throw new Error("no bordered card around View");
      });
      const pad = 16;
      const clip = { x: Math.round(card.x - pad), y: Math.round(head.y - pad), width: Math.round(card.width + 2 * pad), height: Math.round(card.y + card.height + pad - (head.y - pad)) };
      await page.screenshot({ clip, path: join(out, `follow-up-sidebar-setup-${theme}.png`) });
      log(`sidebar-setup: picture ${theme} ${clip.width * 2}x${clip.height * 2} (constant ${SIDEBAR_SETUP_IMAGE.width}x${SIDEBAR_SETUP_IMAGE.height})`);
    }, { scale: 2 });
    const serve = async page => { if (paseoAtLeast(paseoVersion, 0, 21)) return; for (const theme of ["light", "dark"]) await page.route(SIDEBAR_SETUP_IMAGE[theme], route => route.fulfill({ path: join(out, `follow-up-sidebar-setup-${theme}.png`), contentType: "image/png" })); };
    const inSetup = async (page, vp) => {
      await call("follow.set-onboarding", { action: "restart" });
      await call("follow.set-onboarding", { action: "step", step: "sidebar" });
      await openHome(page, { keepDialogs: true });
      if (vp.width !== DESKTOP.width) await page.setViewportSize(vp);
      await page.getByRole("progressbar").first().waitFor();
      await page.getByText("In your sidebar", { exact: true }).filter({ visible: true }).first().waitFor();
    };
    // Paseo 0.21+ (client.sidebarView, invariant 801): one click, Use Follow-up's view, in place of the picture.
    const oneClick = paseoAtLeast(paseoVersion, 0, 21);
    for (const [device, vp] of [["desktop", DESKTOP], ["2560", { width: 2560, height: 1440 }], ["phone", PHONE]]) for (const theme of ["light", "dark"]) {
      if (device === "2560" && !oneClick) continue;
      await shoot(`sidebar-setup-${device}-${theme}`, vp, theme, async page => {
        await serve(page);
        await inSetup(page, vp);
        const group = page.getByText(GROUP, { exact: true }).filter({ visible: true }).first();
        await group.waitFor({ timeout: 30000 });
        if (oneClick) {
          await page.getByTestId("sidebar-setup-use-view").filter({ visible: true }).first().waitFor();
          if (await page.getByText("Only Paseo can switch it", { exact: false }).filter({ visible: true }).count()) throw new Error("sidebar-setup: the picture's words beside the one click");
        } else await page.getByText("Only Paseo can switch it", { exact: false }).filter({ visible: true }).first().waitFor();
        await page.waitForTimeout(800);
        await group.evaluate(el => el.scrollIntoView({ block: "center" }));
        await page.waitForTimeout(300);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        if (overflow > 0) throw new Error(`sidebar-setup: ${device} ${theme} scrolls sideways by ${overflow}px`);
      });
    }
    // Follow-up as the sidebar: the group is gone. On 0.21+ the one click does it; before, Paseo's own picker.
    await shoot("sidebar-setup-chosen-desktop-light", DESKTOP, "light", async page => {
      await serve(page);
      if (!oneClick) await pick(page);
      await inSetup(page, DESKTOP);
      if (oneClick) await page.getByTestId("sidebar-setup-use-view").filter({ visible: true }).first().click();
      await page.getByTestId("plugin-sidebar-view").first().waitFor({ timeout: 60000 });
      await page.getByText("In your sidebar", { exact: true }).filter({ visible: true }).first().waitFor({ timeout: 30000 });
      await page.getByText(GROUP, { exact: true }).filter({ visible: true }).first().waitFor({ state: "hidden", timeout: 10000 }).catch(() => {});
      if (await page.getByText(GROUP, { exact: true }).filter({ visible: true }).count()) throw new Error("sidebar-setup: the group shows while Follow-up is the sidebar");
      log(`sidebar-setup: hidden while Follow-up is the sidebar${oneClick ? " (after Use Follow-up's view)" : ""}`);
    });
    await call("follow.set-onboarding", { action: "restart" });
  }
  // send-setup (invariant 260, send-to-paseo-setup-says-what-is-true): Send to Paseo's card in setup's step and in
  // Settings → Chats & display → On pull requests, in each detected state: not installed, Install clicked (the real
  // one-click path, installing scripts/send-to-paseo-stub.ts through FOLLOW_UP_SEND_TO_PASEO_SOURCE), installed and not
  // paired, working (the stub says paired) and installed but turned off in Paseo. Desktop and 390x844, light and dark.
  if (only.includes("send-setup")) {
    const stubFile = join(home, "send-to-paseo-stub.json");
    const words = { absent: "Not installed", unpaired: "Installed. Not paired with Chrome yet", working: "Working: paired with Chrome", off: "Installed, turned off in Paseo" };
    // The card re-renders while it polls: a locator found a moment ago can be detached, so retry the scroll.
    const settle = async (loc, fn) => { for (let i = 0; ; i++) { try { return await fn(loc()); } catch (e) { if (i >= 5 || !/not attached|detached/i.test(String(e))) throw e; await new Promise(r => setTimeout(r, 300)); } } };
    // Setup's own Send to Paseo page (invariant 451): the same card, set up in place.
    const inSetup = async (page, vp) => {
      await call("follow.set-onboarding", { action: "restart" });
      await call("follow.set-onboarding", { action: "step", step: "send" });
      if (vp.width >= 768 && vp.width !== DESKTOP.width) await page.setViewportSize(vp);
      await openHome(page, { keepDialogs: true });
      if (vp.width < 768) await page.setViewportSize(vp);
      await page.getByRole("progressbar").first().waitFor();
    };
    const inSettings = async (page, vp) => {
      // Open at desktop size, then narrow: the phone layout keeps the tab it opened on.
      await openSettingsAt(page, "display", DESKTOP);
      if (vp.width < 768) await page.setViewportSize(vp);
      await settle(() => page.getByText("On pull requests", { exact: true }).filter({ visible: true }).first(), l => l.scrollIntoViewIfNeeded());
    };
    const stage = async state => {
      await call("follow.send-to-paseo", { fresh: true });
      const places = [...[["desktop", DESKTOP], ["phone", PHONE]].map(([d, vp]) => ["settings", inSettings, d, vp]), ...SETUP_SIZES.map(([d, vp]) => ["setup", inSetup, d, vp])];
      for (const [where, go, device, vp] of places) for (const theme of ["light", "dark"]) {
        await shoot(`send-setup-${state}-${where}-${device}-${theme}`, vp, theme, async page => {
          await go(page, vp);
          await page.getByText(words[state], { exact: false }).filter({ visible: true }).first().waitFor({ timeout: 30000 });
          // The card's picture loads from GitHub: give it a moment, never fail the shot on it.
          await page.waitForTimeout(1500);
          // The status line in the middle of the frame: card above and the steps below it.
          // In setup, scroll only the step's own scroller (scrollIntoView would move Paseo's phone sheet off the page).
          await settle(() => page.getByText(words[state], { exact: false }).filter({ visible: true }).first(), l => where === "setup" ? l.evaluate(el => {
            let box = el.parentElement;
            while (box && !(box.scrollHeight > box.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
            if (box) box.scrollTop += el.getBoundingClientRect().top - box.getBoundingClientRect().top - box.clientHeight / 3;
          }) : l.evaluate(el => el.scrollIntoView({ block: "center" })));
          await page.waitForTimeout(300);
        });
      }
    };
    await fs.writeFile(stubFile, JSON.stringify({ state: "running", paired: false }));
    // Done names it only once it works (invariant 451): shot after the working stage below.
    await stage("absent");
    // The one-click Install, clicked: Paseo installs the stub and the card reads it back on its own.
    await shoot("send-setup-installed-settings-desktop-light", DESKTOP, "light", async page => {
      await inSettings(page, DESKTOP);
      await page.getByRole("button", { name: "Install", exact: true }).filter({ visible: true }).first().click();
      await page.getByText(words.unpaired).filter({ visible: true }).first().waitFor({ timeout: 600000 });
      await page.getByText(words.unpaired).filter({ visible: true }).first().evaluate(el => el.scrollIntoView({ block: "center" }));
      await page.waitForTimeout(1500);
    });
    const listed = await cli("plugin", "ls");
    if (!JSON.stringify(listed).includes("send-to-paseo")) throw new Error("send-setup: Install didn't install the stub");
    await stage("unpaired");
    await fs.writeFile(stubFile, JSON.stringify({ state: "running", paired: true }));
    await stage("working");
    for (const [device, vp] of SETUP_SIZES) for (const theme of ["light", "dark"]) await shoot(`send-setup-done-working-${device}-${theme}`, vp, theme, async page => {
      await inSetup(page, vp);
      await page.getByText(words.working, { exact: false }).filter({ visible: true }).first().waitFor({ timeout: 30000 });
      await page.getByRole("button", { name: "Finish" }).filter({ visible: true }).click();
      await page.getByText("You're set up").first().waitFor();
      await page.waitForTimeout(700);
    });
    await cli("plugin", "disable", "send-to-paseo");
    await stage("off");
    await call("follow.set-onboarding", { action: "restart" });
  }
  // setup-twice (setup-never-shows-twice, invariant 244): setup put away on the desktop, then Home loading on another
  // device (each shot is a fresh browser context, so a new device) must show Finish setup, never the popup; and a
  // finished setup must never pop on load, on either device.
  if (only.includes("setup-twice")) {
    for (const theme of ["light", "dark"]) await shoot(`setup-twice-closed-on-desktop-${theme}`, DESKTOP, theme, async page => {
      // Each shot reopens it: the last Close already put the host back to finished.
      await call("follow.set-onboarding", { action: "restart" });
      await openHome(page, { keepDialogs: true });
      // A finished setup reopened by Set up again (the setup-popup frames finished it), then closed on this device.
      await page.getByText("Welcome to Follow-up").first().waitFor();
      await page.getByRole("button", { name: "Close" }).filter({ visible: true }).first().click();
      await page.getByText("Welcome to Follow-up").first().waitFor({ state: "hidden" });
      await page.waitForTimeout(1500);
    });
    for (const [state, action] of [["closed", null], ["finished", "finish"]]) {
      if (action) await call("follow.set-onboarding", { action });
      for (const [device, vp] of [["phone", PHONE], ["desktop", DESKTOP]]) for (const theme of ["light", "dark"]) {
        await shoot(`setup-twice-${state}-next-load-${device}-${theme}`, vp, theme, async page => {
          await openHome(page, { keepDialogs: true });
          if (vp.width < 768) await page.setViewportSize(vp);
          // Long enough for the host's answer and the device document to arrive, and for a popup to open.
          await page.waitForTimeout(3000);
        });
      }
    }
    await call("follow.set-onboarding", { action: "restart" });
  }
  // The gallery's setup: the same welcome page, desktop light and phone dark.
  if (only.includes("gallery")) for (const [surface, vp, theme] of [["desktop-light", DESKTOP, "light"], ["phone-dark", PHONE, "dark"]]) await shoot(`gallery-setup-${surface}`, vp, theme, async page => {
    await openHome(page, { keepDialogs: true });
    if (vp.width < 768) await page.setViewportSize(vp);
    await page.getByText("Welcome to Follow-up").first().waitFor();
  });
  if (variant) await shootOnboarding({ shoot, call });
  else {
    await call("follow.set-onboarding", { action: "finish" });
    const seeded = await seed({ call, home });
    log(`seeded ${seeded.workspaces.length} synthetic workspaces`);
    if (keep) { console.log(JSON.stringify({ root, home, port, ...seeded })); log("--keep: daemon left running; Ctrl-C to stop it"); await new Promise(() => {}); }
    await setDaemonClock(BASE + VIEW);
    await shootAll({ shoot, seeded, call, plugin, home, cli });
  }
  if (failures.length) throw new Error(`${failures.length} shot(s) failed: ${failures.join(", ")}`);
  log(`done: ${results.length} image(s) in ${out}`);
} catch (error) {
  console.error(error?.stack ?? error);
  // Seeding against a crashed worker fails as a lost connection; name the crash.
  const crash = /the harness daemon crashed/.test(String(error?.message)) ? null : await crashed().catch(() => null);
  if (crash) console.error(`[shots] the harness daemon crashed: ${crash} (${join(root, "daemon.log")})`);
  process.exitCode = 1;
} finally {
  await stopDaemon();
  if (attachDir) await fs.rm(attachDir, { recursive: true, force: true });
  if (process.exitCode) log(`kept ${root} for the daemon log`); else await fs.rm(root, { recursive: true, force: true });
}
// Something (a held fixture turn's socket, the fake GitHub server) can keep the loop alive after the daemon is gone.
process.exit(process.exitCode ?? 0);

/** Menus at both sidebar edges, with host footer chrome present; --menus-before captures the regression. */
async function menuBoundsShots({ shoot }) {
  const results = [];
  for (const theme of ["light", "dark"]) for (const edge of ["bottom", "top"]) {
    await shoot(`menus-${argv.includes("--menus-before") ? "before" : "after"}-${edge}-${theme}`, { width: 1280, height: 720 }, theme, async page => {
      await page.setViewportSize({ width: 1280, height: 720 });
      await page.goto(`${ORIGIN}/settings/sidebar`);
      await page.getByText("Default view", { exact: true }).first().click();
      await page.getByText("Follow-up: Needs you", { exact: true }).last().click();
      await openHome(page);
      const view = page.getByTestId("plugin-sidebar-view");
      const row = view.getByRole("button", { name: /^Billing retries/ }).first();
      await row.waitFor();
      await view.getByPlaceholder("Filter workspaces").fill("billing");
      await row.waitFor();
      // A synthetic footer sibling reserves the same space as a plugin footer, without installing another plugin.
      await view.evaluate(el => {
        const footer = document.createElement("div"); footer.dataset.menuTestFooter = "1";
        footer.textContent = "CPU 24%     RAM 48%     Disk 32%";
        footer.style.cssText = "height:64px;flex-shrink:0;position:relative;z-index:1;display:flex;align-items:center;justify-content:center;background:var(--unused, #777);color:white;font:12px system-ui";
        el.parentElement.appendChild(footer);
      });
      if (edge === "bottom") {
        await row.click({ button: "right", position: { x: 40, y: 12 } });
        const first = page.getByRole("menu", { name: "Actions for Billing retries" });
        await first.waitFor();
        const height = (await first.boundingBox()).height;
        await page.keyboard.press("Escape");
        await first.waitFor({ state: "hidden" });
        // A fresh gesture: the row menu drops a second open within 700 ms as the same gesture (client/row-menu.tsx
        // SAME_GESTURE_MS), timed on the monotonic clock, which the harness's frozen Date doesn't hold.
        await page.waitForTimeout(750);
        await row.evaluate((el, height) => {
          const view = el.closest('[data-testid="plugin-sidebar-view"]').getBoundingClientRect();
          const r = el.getBoundingClientRect();
          // A real row click that fits in the window but whose old menu ran over the footer.
          const target = Math.min(view.bottom - 64, innerHeight - height - 24);
          el.style.marginTop = `${Math.max(0, target - r.y)}px`;
        }, height);
      }
      await row.scrollIntoViewIfNeeded();
      await row.click({ button: "right", position: { x: 40, y: 12 } });
      const menu = page.getByRole("menu", { name: "Actions for Billing retries" });
      await menu.waitFor();
      await page.waitForTimeout(200);
      const result = await menu.evaluate(el => {
        const r = el.getBoundingClientRect();
        const items = [...el.querySelectorAll('[role="menuitem"]')];
        return { rect: { x:r.x, y:r.y, right:r.right, bottom:r.bottom }, items: items.map(item => {
          const r = item.getBoundingClientRect(); const x = r.x + r.width/2, y = r.y + r.height/2;
          return { label:item.textContent, reachable: x >= 0 && y >= 0 && x < innerWidth && y < innerHeight && item.contains(document.elementFromPoint(x,y)) };
        }) };
      });
      results.push({ theme, edge, ...result });
      page.keepFocus = true;
    });
  }
  if (!argv.includes("--menus-before")) {
    const bounded = async (page, popup, name) => {
      await popup.waitFor();
      await page.waitForFunction(el => {
        const r = el.getBoundingClientRect();
        return getComputedStyle(el).opacity === "1" && r.x >= 0 && r.y >= 0 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1;
      }, await popup.elementHandle(), { timeout: 5000 });
      const r = await popup.boundingBox(); const vp = page.viewportSize();
      if (r.x < 0 || r.y < 0 || r.x + r.width > vp.width + 1 || r.y + r.height > vp.height + 1) throw new Error(`${name} overflows: ${JSON.stringify(r)}`);
      results.push({ name, rect: r });
    };
    await shoot("menus-resize-dark", { width: 1280, height: 720 }, "dark", async page => {
      await openHome(page);
      const row = await homeRow(page, "Billing retries");
      await row.click({ button: "right", position: { x: 40, y: 12 } });
      const menu = page.getByRole("menu", { name: "Actions for Billing retries" });
      await bounded(page, menu, "Home row");
      await menu.getByRole("menuitem", { name: "Later", exact: true }).click();
      await bounded(page, menu, "expanded Later");
      await page.setViewportSize({ width: 900, height: 300 });
      await page.waitForTimeout(200);
      await bounded(page, menu, "resized expanded menu");
      const archive = menu.getByRole("menuitem", { name: "Archive workspace…" });
      await archive.scrollIntoViewIfNeeded();
      await archive.click();
      const confirm = page.getByRole("alertdialog", { name: "Archive workspace" });
      await bounded(page, confirm, "archive confirm");
      await page.keyboard.press("Escape");
      await menu.waitFor(); // Escape backs out of confirmation, rather than dismissing the entire menu.
      await page.keyboard.press("Escape");
      await menu.waitFor({ state: "hidden" });
      await page.waitForTimeout(750); // a fresh gesture (SAME_GESTURE_MS, as above)
      await row.click({ button: "right", position: { x: 40, y: 12 } });
      await bounded(page, menu, "resized menu capture");
    });
    // Home's sort is the Display menu's Sort by page (client/home-chrome.tsx DisplayMenu): open it, then its Sort by.
    const homeSort = async (page, name) => {
      await page.getByRole("button", { name: /^Display: / }).filter({ visible: true }).first().click();
      const display = page.getByRole("menu", { name: "Display", exact: true });
      await bounded(page, display, `${name} (Display)`);
      await display.getByRole("menuitem", { name: /^Sort by/ }).click();
      await display.getByRole("menuitem", { name: "Back from Sort by" }).waitFor();
      await bounded(page, display, name);
      return display;
    };
    await shoot("menus-sort-light", { width: 1280, height: 720 }, "light", async page => {
      await openHome(page);
      const sort = await homeSort(page, "Home sort");
      await page.keyboard.press("Escape");
      await sort.waitFor({ state: "hidden" });
      const spec = WORKSPACES.find(w => w.key === "billing");
      await openChat(page, "Billing retries", spec.prompt);
      await page.getByRole("button", { name: "Follow-up", exact: true }).last().click();
      await page.getByRole("button", { name: "More actions for this workspace" }).first().click();
      await bounded(page, page.getByRole("menu", { name: "Actions for Billing retries" }), "panel More");
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: "More actions for this workspace" }).filter({ visible: true }).first().click();
      await bounded(page, page.getByRole("menu", { name: "Actions for Billing retries" }), "main tab More");
      await page.keyboard.press("Escape");
      await openHome(page);
      await homeSort(page, "Home sort capture");
    });
    await shoot("menus-catch-up-dark", DESKTOP, "dark", async page => {
      await openHome(page);
      await openCatchUp(page);
      await page.getByRole("button", { name: "More context", exact: true }).filter({ visible: true }).first().click();
      await bounded(page, page.getByRole("dialog", { name: "More context", exact: true }), "Catch up More context");
      await page.keyboard.press("2");
      await page.waitForFunction(el => el.value === "Why does this matter, and what happens if it waits?",
        await page.getByLabel("What do you want to know?").elementHandle(), { timeout: 5000 });
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: "Later (L)", exact: true }).click();
      await bounded(page, page.getByRole("dialog", { name: "Later", exact: true }), "Catch up Later");
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: "Show the keys (S)", exact: true }).click();
      await bounded(page, page.getByRole("dialog", { name: "Catch up keys", exact: true }), "Catch up keys");
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: "More context", exact: true }).filter({ visible: true }).first().click();
      await bounded(page, page.getByRole("dialog", { name: "More context", exact: true }), "Catch up More context capture");
    });
    await shoot("menus-review-light", DESKTOP, "light", async page => {
      await openSettingsAt(page, "following", DESKTOP);
      const header = page.getByRole("button", { name: /^example\/app, / }).filter({ visible: true }).first();
      await header.waitFor();
      if (await header.getAttribute("aria-expanded") !== "true") await header.click();
      await page.getByRole("button", { name: /^Review for example\/app/ }).filter({ visible: true }).first().click();
      await bounded(page, page.getByRole("menu", { name: "Review for example/app" }), "settings review");
    });
  }
  await fs.writeFile(join(out, "menu-bounds.json"), JSON.stringify(results, null, 2));
  if (!argv.includes("--menus-before") && results.some(r => r.items?.some(i => !i.reachable))) throw new Error("a menu item is hidden by host chrome or outside the viewport; see menu-bounds.json");
}


