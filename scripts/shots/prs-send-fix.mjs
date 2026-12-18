// --only prs-send-fix: moved from scripts/screenshots.mjs (one file per scene, AGENTS.md "Screenshots and the gallery").
import * as fs from "node:fs/promises";
import { join } from "node:path";

/** The screenshot script's helpers and run state (scripts/screenshots.mjs `kit`), set before the scene runs. */
let kit;

export default {
  names: ["prs-send-fix"],
  review: true,
  traits: ["pr-stats", "prs-api"],
  init: k => { kit = k; },
  run: ({ shoot }) => prsSendFixShots({ shoot }),
};

/**
 * prs-send-fix (invariant 397, a-tracked-pr-sends-its-fix-from-the-page): #2201 is tracked in a workspace with its repair
 * queued, so its row offers Send fix and its pane "Send fix to its agent". The list at 1440, 2560 and 390 and the pane at
 * 1440, light and dark; then one click on the row's Send fix (1440 light, last). Before the change the same shots show
 * the row without it. Writes prs-send-fix.json (no sideways scroll; after: the button is there).
 */
async function prsSendFixShots({ shoot }) {
  const { PHONE, argv, fail, openHome, out } = kit;
  const results = [];
  const url = () => `${kit.ORIGIN.replace(/\/$/, "")}/h/${kit.SERVER_ID}/plugin/follow-up/surface/prs?param.n=${Date.now()}`;
  const visible = l => l.filter({ visible: true }).first();
  const overflow = page => page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  const row = page => page.locator('[data-pr-key="example/app#2201"]').first();
  const open = async (page, vp) => {
    await page.setViewportSize(vp); await openHome(page); await page.goto(url());
    await visible(page.getByText("Move the audit log writes off the request path")).waitFor({ timeout: 60_000 });
    // The repair is queued on the engine's first read of #2201; the page shows it on its next view.
    for (let i = 0; i < 20 && !(await row(page).getByRole("button", { name: /^Send fix/ }).count()); i++) { await page.waitForTimeout(3000); await page.goto(url()); await visible(page.getByText("Move the audit log writes off the request path")).waitFor({ timeout: 60_000 }); }
    await page.waitForTimeout(600);
  };
  for (const theme of ["light", "dark"]) {
    for (const [size, vp] of [["1440", { width: 1440, height: 900 }], ["2560", { width: 2560, height: 1440 }], ["390", PHONE]]) {
      await shoot(`prs-send-fix-row-${size}-${theme}`, vp, theme, async page => {
        await open(page, vp); await row(page).scrollIntoViewIfNeeded();
        const send = await row(page).getByRole("button", { name: /^Send fix/ }).count();
        results.push({ shot: `prs-send-fix-row-${size}-${theme}`, send, ok: send >= 1 && !(await overflow(page)) });
      });
    }
    await shoot(`prs-send-fix-pane-1440-${theme}`, { width: 1440, height: 900 }, theme, async page => {
      await open(page, { width: 1440, height: 900 });
      await row(page).getByText("Move the audit log writes off the request path").first().click();
      await page.waitForTimeout(1500);
      const pane = await page.getByRole("button", { name: "Send fix to its agent" }).filter({ visible: true }).count();
      results.push({ shot: `prs-send-fix-pane-1440-${theme}`, pane, ok: pane >= 1 && !(await overflow(page)) });
    });
  }
  // One-shot: the click sends the fix, so a w2000 copy re-running the drive finds no Send fix button (noWide).
  await shoot("prs-send-fix-sent-1440-light", { width: 1440, height: 900 }, "light", async page => {
    await open(page, { width: 1440, height: 900 });
    const button = visible(row(page).getByRole("button", { name: /^Send fix/ }));
    let text = "";
    if (await button.count()) {
      await button.click();
      for (let i = 0; i < 40; i++) { text = await page.evaluate(() => document.body.innerText); if (/on the way to|Fix sent to its agent/.test(text)) break; await page.waitForTimeout(500); }
    }
    const sent = /on the way to|Fix sent to its agent/.test(text);
    results.push({ shot: "prs-send-fix-sent-1440-light", sent, ok: sent && !(await overflow(page)) });
  }, { noWide: true });
  await fs.writeFile(join(out, "prs-send-fix.json"), JSON.stringify(results, null, 2));
  const bad = results.filter(r => !r.ok);
  if (bad.length && !argv.includes("--before")) fail(`prs-send-fix: ${JSON.stringify(bad)}`);
}
