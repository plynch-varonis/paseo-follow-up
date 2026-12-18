// --only peek: moved from scripts/screenshots.mjs (one file per scene, AGENTS.md "Screenshots and the gallery").
import { homeRow } from "../ui-home.mjs";
import { openHomeRow } from "../ui-home.mjs";

/** The screenshot script's helpers and run state (scripts/screenshots.mjs `kit`), set before the scene runs. */
let kit;

export default {
  names: ["peek"],
  review: true,
  init: k => { kit = k; },
  run: ({ shoot }) => peekShots({ shoot }),
};

/**
 * The agent peek (`--only peek`, invariant 137): the panel's agent line and Home's row, hovered for the 350 ms intent,
 * show the agent's turn; a permission shows Deny and Allow; a finished turn reads Idle; Home's selected row has no peek
 * (its pane shows the turn); a phone's tap opens the sheet with one Open chat. Light and dark.
 */
async function peekShots({ shoot }) {
  const { DESKTOP, PEEK_STATES, PHONE, failures, log, openChat, openHome } = kit;
  const TALL = { width: DESKTOP.width, height: 1000 };
  const peek = page => page.locator("[data-follow-peek]").first();
  const hoverOpen = async (page, target) => {
    await target.waitFor({ timeout: 60_000 });
    // The pointer rests once: a line still moving under it (a permission's Needs you card laying out above it) reads as
    // the pointer leaving, which rightly drops the open (shared/peek.ts). Hover once the line holds still; one that never
    // does is a real fault, not a timing one.
    let last = null, still = 0;
    for (const end = Date.now() + 15_000; still < 3; await page.waitForTimeout(250)) {
      const b = await target.boundingBox();
      still = b && last && Math.abs(b.x - last.x) < 0.5 && Math.abs(b.y - last.y) < 0.5 ? still + 1 : 0; last = b;
      if (Date.now() > end) throw new Error(`the line kept moving for 15 s (last at ${JSON.stringify(last)})`);
    }
    page.keepPointer = true; // the peek closes when the pointer leaves its line, as it should
    await target.hover();
    await peek(page).waitFor({ timeout: 15_000 }).catch(async error => {
      const seen = await page.evaluate(() => ({ floating: document.querySelectorAll("[data-floating-owner]").length, peek: document.querySelectorAll("[data-follow-peek]").length }));
      throw new Error(`no peek after hovering (${JSON.stringify(seen)}): ${error.message}`);
    });
    await page.waitForTimeout(1200);
    if (!await peek(page).isVisible()) throw new Error("the peek closed by itself while the pointer rested on its line");
  };
  const line = (page, text) => page.getByText(text).filter({ visible: true }).first();
  // The side panel, beside the agent's chat. On Paseo 0.17+ the header's Follow-up button opens the Follow-up tab,
  // whose agent card shows the turn and marks the agent on screen app-wide, so it rightly never peeks while that tab is
  // open (shared/peek.ts timelineOnScreen). The side panel is its own ⌘K command there and marks nothing; open only it.
  // Older hosts have no such command: their header button opens the side panel.
  const sideView = page => page.locator('[data-testid="follow-up-view-panel"]').filter({ visible: true }).first();
  const panel = async (page, spec) => {
    await openChat(page, spec.title, spec.prompt);
    await page.keyboard.press("Control+k"); await page.keyboard.type("Follow-up: open in the side panel");
    const command = page.getByText("Follow-up: open in the side panel").first();
    if (await command.waitFor({ timeout: 5000 }).then(() => true, () => false)) await page.keyboard.press("Enter");
    else { await page.keyboard.press("Escape"); await page.getByRole("button", { name: "Follow-up", exact: true }).last().click(); }
    await sideView(page).waitFor({ timeout: 60_000 });
  };
  const sideLine = (page, text) => sideView(page).getByText(text).filter({ visible: true }).first();
  for (const theme of ["light", "dark"]) {
    await shoot(`peek-panel-live-${theme}`, TALL, theme, async page => { await panel(page, PEEK_STATES[0]); await hoverOpen(page, sideLine(page, "Capping the retry gap")); });
    await shoot(`peek-panel-permission-${theme}`, TALL, theme, async page => {
      await panel(page, PEEK_STATES[1]); await hoverOpen(page, sideLine(page, "Rebuilding the bundle"));
      // The peek holds a second, hidden "Allow" (one shows): wait for the visible one.
      await peek(page).getByText("Allow", { exact: true }).filter({ visible: true }).first().waitFor({ timeout: 30_000 });
    });
    await shoot(`peek-panel-done-${theme}`, TALL, theme, async page => { await panel(page, PEEK_STATES[2]); await hoverOpen(page, sideLine(page, "Fixing the flaky test")); });
    await shoot(`peek-home-${theme}`, DESKTOP, theme, async page => {
      await openHome(page);
      await hoverOpen(page, await homeRow(page, PEEK_STATES[0].title));
    });
    await shoot(`peek-panel-phone-${theme}`, PHONE, theme, async page => {
      // A phone's tap on a side-panel line opens the peek as a sheet. On 0.17+ the side panel opened by command
      // doesn't come along to the phone width: reopen it with Paseo's panel toggle (the Follow-up tab would show the
      // turn itself, so no sheet there). 0.15/0.16: the side panel's larger view.
      await panel(page, PEEK_STATES[0]);
      const larger = page.getByRole("button", { name: "Open the larger view", exact: true }).last();
      if (await larger.isVisible()) await larger.click();
      await page.setViewportSize(PHONE); await page.waitForTimeout(800);
      const toggle = page.locator('[data-testid="workspace-explorer-toggle"]').filter({ visible: true }).first();
      if (!await sideView(page).isVisible() && await toggle.isVisible()) await toggle.click();
      const onPanel = await sideView(page).waitFor({ timeout: 30_000 }).then(() => true, () => false);
      const target = onPanel ? sideLine(page, "Capping the retry gap") : line(page, "Capping the retry gap");
      await target.waitFor({ timeout: 60_000 });
      // Only the sheet's Open chat counts: the chat header has a button of the same name, and Paseo's phone sheet carries
      // no role="dialog" to scope by (2026-11-29: the sheet opened and a dialog-scoped wait still timed out). So the tap
      // must add an Open chat that wasn't on screen before it.
      const openChats = page.getByRole("button", { name: "Open chat" }).filter({ visible: true });
      const before = await openChats.count();
      await target.click();
      // Fails while the agent card's row select wins over the phone peek tap (`linePress`, invariant 183).
      const deadline = Date.now() + 30_000;
      while (await openChats.count() <= before) {
        if (Date.now() > deadline) throw new Error(`tapping the side panel's agent line opened no peek sheet (no new Open chat; ${before} before the tap)`);
        await page.waitForTimeout(250);
      }
      await page.waitForTimeout(1200);
      if (await openChats.count() !== before + 1) throw new Error("the phone sheet shows Open chat more than once");
    });
  }
  // Invariant 151 (an-open-peek-closes-when-the-pointer-is-away): open, then the pointer up to the Home title: closed within
  // a second. This harness freezes the page's clock (page.clock), which hides the early-timer race the invariant
  // guards; tests/agent-peek.test.ts holds the race, and the live-sized replay is described there.
  const away = async page => { const b = await (await homeRow(page, PEEK_STATES[0].title)).boundingBox(); const t = await page.getByText("Home", { exact: true }).first().boundingBox(); await page.mouse.move(b.x + 80, b.y - 4, { steps: 2 }); await page.mouse.move(t.x + 8, t.y + t.height / 2, { steps: 12 }); };
  const closedAfter = async (page, what) => {
    await page.waitForTimeout(1000);
    const open = await page.locator("[data-follow-peek]").count();
    log(`peek-close check ${open ? "FAILED" : "ok"}: ${what}`);
    if (open) failures.push(`peek-close: ${what}: the peek stayed open 1 s after the pointer left the row and the peek`);
  };
  for (const theme of ["light", "dark"]) {
    await shoot(`peek-close-open-${theme}`, DESKTOP, theme, async page => { await openHome(page); await hoverOpen(page, await homeRow(page, PEEK_STATES[0].title)); });
    await shoot(`peek-close-left-${theme}`, DESKTOP, theme, async page => {
      await openHome(page); await hoverOpen(page, await homeRow(page, PEEK_STATES[0].title));
      await away(page); page.keepPointer = true; await closedAfter(page, `left (${theme})`);
    });
  }
  // Q180 A: the selected row's pane already draws its turn, so hovering it opens nothing.
  await shoot("peek-home-selected-light", DESKTOP, "light", async page => {
    await openHome(page);
    const row = await openHomeRow(page, PEEK_STATES[0].title);
    await page.waitForTimeout(800); await row.hover(); await page.waitForTimeout(1200);
    if (await page.locator("[data-follow-peek]").count()) throw new Error("the selected row peeked although its pane shows its turn");
  });
}
