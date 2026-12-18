// --only quota-wait: moved from scripts/screenshots.mjs (one file per scene, AGENTS.md "Screenshots and the gallery").
import * as fs from "node:fs/promises";
import { homeRow } from "../ui-home.mjs";
import { join } from "node:path";

/** The screenshot script's helpers and run state (scripts/screenshots.mjs `kit`), set before the scene runs. */
let kit;

export default {
  names: ["quota-wait"],
  review: true,
  init: k => { kit = k; },
  run: ({ shoot, call, home }) => quotaWaitShots({ shoot, call, home }),
};

/**
 * Running and needs you at once (`--only running-needs`, invariant 240 running-and-needs-you-are-separate), review only:
 * acme-refunds asks for a review while its main agent and a second root agent run, so its Needs-you row says
 * "· 2 running" and the second agent's Working row folds into it; acme-invoices' PR is ready to merge while its agent
 * runs ("· 1 running"); acme-tax-rates needs you and is idle (no mark); acme-search is a plain Working row and
 * acme-webhooks waits. Home at 1440, Follow-up's sidebar view, the workspace view as the side panel and as a tab for
 * acme-refunds, and Home on a 390 phone, light and dark, each in the full Paseo window. Logs each surface's marks
 * ("N running" after a row's line); fails only on sideways scroll, so the same shot records main's UI as "before".
 */
async function quotaWaitShots({ shoot: shootAny, call, home }) {
  const { DESKTOP, PHONE, clockFile, inboxTicks, log, openHome, until } = kit;
  const shoot = (name, vp, theme, drive) => shootAny(name, vp, theme, drive, { init: () => { try { localStorage.setItem("@paseo:plugin-execution-approval-bypass", "true"); } catch { /* none */ } } });
  // One Claude account at its 5-hour limit, read by the worker's usage file watch; the reset is 95 minutes from the
  // daemon's clock, so the Claude row says when.
  const smart = join(home, "plugin-data", "smart-session"); await fs.mkdir(smart, { recursive: true });
  const c = JSON.parse(await fs.readFile(clockFile, "utf8")); const now = new Date(c.fake + (Date.now() - c.real) * c.rate);
  const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  await fs.writeFile(join(smart, `accounts-${month}.jsonl`), JSON.stringify({ accountId: "claude-main", family: "claude", fetchedAt: now.toISOString(),
    windows: { five_hour: { pct: 100, resetsAt: new Date(now.getTime() + 95 * 60_000).toISOString() }, seven_day: { pct: 64, resetsAt: new Date(now.getTime() + 3 * 86400_000).toISOString() } } }) + "\n");
  // The worker caches its usage read for USAGE_TTL_MS (60 s, server/usage.ts) and arms its directory watch only when the
  // smart-session directory existed at Home's first subscribe; the harness makes the directory just now, so the file is
  // read on the first refresh after the cache ages out: wait past one whole TTL, not up to it.
  let seen = null;
  await until(() => `quota rows (last: ${JSON.stringify(seen)})`, async () => {
    const rows = (await call("follow.inbox-list", {})).rows.filter(r => r.quota);
    seen = rows.map(r => ({ title: r.workspaceTitle, quota: r.quota, needs: r.needs?.reasons.map(x => x.reason) ?? null }));
    return rows.length === 2 && rows.some(r => r.quota.resetsAt) && rows.every(r => !r.needs);
  }, { tries: 200, every: 500 });
  log(`quota-wait rows: ${JSON.stringify(seen)}`);
  await inboxTicks(null, 1);
  const park = async (page, vp) => { page.keepPointer = true; await page.mouse.move(Math.round(vp.width / 2), 6); await page.waitForTimeout(500); };
  const check = async (page, name) => {
    const body = await page.evaluate(() => document.body.innerText);
    for (const want of ["Waiting for provider quota · resets", "Waiting for provider quota · reset time unknown", "Pause at the limit"]) if (!body.includes(want)) throw new Error(`${name}: no "${want}" on Home`);
    if (await page.evaluate(() => document.documentElement.scrollWidth) > page.viewportSize().width) throw new Error(`${name} scrolls sideways`);
  };
  for (const [name, vp, theme] of [["qw-home-1440-light", { ...DESKTOP, height: 1000 }, "light"], ["qw-home-1440-dark", { ...DESKTOP, height: 1000 }, "dark"], ["qw-home-2560-light", { width: 2560, height: 1300 }, "light"], ["qw-phone-390-dark", PHONE, "dark"], ["qw-phone-390-light", PHONE, "light"]]) {
    await shoot(name, vp, theme, async page => {
      await openHome(page); await page.setViewportSize(vp);
      await (await homeRow(page, "acme-loyalty")).waitFor(); const last = await homeRow(page, "acme-wishlist"); await last.waitFor();
      // The rows sit under Waiting on others, below the fold: bring both into view.
      await last.evaluate(el => el.scrollIntoView({ block: "center" })); await page.waitForTimeout(400);
      if (vp.width > 500) await park(page, vp); else await page.waitForTimeout(600);
      await check(page, name);
    });
  }
}
