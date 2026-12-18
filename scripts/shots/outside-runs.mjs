// --only outside-runs: moved from scripts/screenshots.mjs (one file per scene, AGENTS.md "Screenshots and the gallery").
import * as fs from "node:fs/promises";
import { basename } from "node:path";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { tmpdir } from "node:os";

/** The screenshot script's helpers and run state (scripts/screenshots.mjs `kit`), set before the scene runs. */
let kit;

export default {
  names: ["outside-runs"],
  review: true,
  init: k => { kit = k; },
  run: ({ shoot, call, home }) => outsideRunsShots({ shoot, call, home }),
};

/**
 * outside-runs only (docs/outside-runs.md): a Progress run in the app repository's folder under the harness HOME, read
 * by the real worker; then Settings → Agents → Show Progress runs (shown once a Progress file was seen), both sizes and
 * themes, and the switch off and on. Fictional data only; Follow-up only reads the file.
 */
async function outsideRunsShots({ shoot, call, home }) {
  const { DESKTOP, PHONE, openSettingsAt } = kit;
  const repo = join(tmpdir(), "follow-up-shots-fixture", "app");
  await fs.mkdir(join(repo, ".git"), { recursive: true });
  const real = await fs.realpath(repo);
  const folder = join(home, ".local", "state", "paseo-progress", `${basename(real)}-${createHash("sha1").update(real).digest("hex").slice(0, 8)}`);
  await fs.mkdir(folder, { recursive: true });
  const ev = (type, fields) => JSON.stringify({ v: 1, ts: new Date().toISOString(), by: "fixture-agent", type, ...fields });
  await fs.writeFile(join(folder, "progress.jsonl"), [ev("run.start", { title: "Checkout coupons" }), ev("ticket.add", { id: "T01", title: "Ticket 01: Coupon model", estimateMin: 30, status: "done" }),
    ev("ticket.add", { id: "T02", title: "Ticket 02: Coupon field", estimateMin: 30, status: "working" }), ev("ticket.add", { id: "T03", title: "Ticket 03: Payment retries", estimateMin: 30 }),
    ev("question.ask", { id: "Q1", title: "Coupon stacking", question: "Can two coupons stack on one order?", options: [{ letter: "A", label: "No" }, { letter: "B", label: "Yes" }], recommend: "A", mode: "work-around" })].join("\n") + "\n");
  const before = await fs.readFile(join(folder, "progress.jsonl"), "utf8");
  let status = null;
  for (let i = 0; i < 120 && !status?.seen; i++) { await call("follow.refresh", {}).catch(() => null); status = (await call("follow.agent-settings", {}))?.outsideRuns; if (!status?.seen) await new Promise(r => setTimeout(r, 1000)); }
  if (!status?.seen) throw new Error(`outside-runs: the worker never saw the Progress file: ${JSON.stringify(status)}`);
  const sw = page => page.getByRole("switch", { name: "Show Progress runs" }).filter({ visible: true }).first();
  for (const theme of ["light", "dark"]) {
    for (const [device, vp] of [["desktop", DESKTOP], ["phone", PHONE]]) {
      await shoot(`outside-runs-settings-${device}-${theme}`, vp, theme, async page => {
        await page.setViewportSize(vp); await openSettingsAt(page, "agents", vp);
        await sw(page).waitFor({ timeout: 30_000 }); await sw(page).scrollIntoViewIfNeeded();
        if (await sw(page).getAttribute("aria-checked") !== "true") throw new Error("outside-runs: the switch isn't on by default");
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
        if (overflow) throw new Error(`outside-runs: horizontal overflow on ${device}`);
      });
    }
  }
  // One-shot: the click turns the switch off, so a w2000 copy re-running the drive would turn it back on (noWide).
  await shoot("outside-runs-off-desktop-light", DESKTOP, "light", async page => {
    await openSettingsAt(page, "agents", DESKTOP);
    await sw(page).waitFor({ timeout: 30_000 }); await sw(page).click();
    await page.waitForFunction(() => document.querySelector('[role="switch"][aria-label="Show Progress runs"][aria-checked="false"]'), null, { timeout: 15_000 }).catch(() => undefined);
    if ((await call("follow.agent-settings", {}))?.outsideRuns?.enabled !== false) throw new Error("outside-runs: the switch didn't save off");
    await sw(page).scrollIntoViewIfNeeded();
  }, { noWide: true });
  await call("follow.set-outside-runs", { progress: true });
  if (await fs.readFile(join(folder, "progress.jsonl"), "utf8") !== before) throw new Error("outside-runs: Progress's file changed (an-outside-run-is-read-only)");
}
