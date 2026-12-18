// --only your-questions: moved from scripts/screenshots.mjs (one file per scene, AGENTS.md "Screenshots and the gallery").
import * as fs from "node:fs/promises";
import { join } from "node:path";
import { openCatchUp } from "../ui-home.mjs";
import { openHomeRow } from "../ui-home.mjs";

/** The screenshot script's helpers and run state (scripts/screenshots.mjs `kit`), set before the scene runs. */
let kit;

export default {
  names: ["your-questions"],
  review: true,
  init: k => { kit = k; },
  run: ({ shoot, call, seeded, home, cli }) => yourQuestionsShots({ shoot, call, seeded, home, cli }),
};

/**
 * your-questions (docs/needs-you.md#your-questions): the Your questions card in the panel and Home's detail pane (an
 * answer to read, one still asking, the history), Reply's field, the history (in the card on desktop, a sheet on a
 * phone), Catch up's answer card and the chat's "Your question" chip, desktop and 390×844, light and dark. Seeded through
 * follow.context-ask as the developer and follow.context-reply as the asked agent: three answered and closed (two Done,
 * one a task), one to read, and one still asking.
 */
async function yourQuestionsShots({ shoot, call, seeded, home, cli }) {
  const { DESKTOP, PHONE, WORKSPACES, openChat, openHome } = kit;
  const billing = seeded.workspaces.find(w => w.key === "billing");
  const spec = WORKSPACES.find(w => w.key === "billing");
  const TALL = { width: DESKTOP.width, height: 1100 };
  const scriptsFile = join(home, "fixture-scripts.json");
  const agentSays = async steps => { const scripts = JSON.parse(await fs.readFile(scriptsFile, "utf8")); scripts[`agent:${billing.agentId}`] = steps; await fs.writeFile(scriptsFile, JSON.stringify(scripts)); };
  const question = async id => (await call("follow.context-list", { workspaceId: billing.workspaceId })).requests.find(r => r.id === id);
  const ask = async text => (await call("follow.context-ask", { workspaceId: billing.workspaceId, ask: text, via: "field" })).request;
  // The harness's crawling clock holds the queue's send, so each answer comes as the asked agent's context_reply (the
  // path a real agent takes), and the chat gets the question's own message straight from the CLI (what the queue sends).
  const answer = (r, text) => call("follow.context-reply", { agentId: r.askedOf, requestId: r.id, text });
  for (const [text, reply, then] of [
    ["Is the dead-letter queue shared with refunds?", "No. Refunds have their own queue (refunds-dlq); billing retries only ever write to charges-dlq.", "done"],
    ["What happens to a charge that fails after the third try?", "It stays declined, the dunning email goes out, and the charge moves to charges-dlq for a person to look at.", "task"],
    ["Which alert fires if the retry worker stops?", "RetryWorkerStalled, after 10 minutes without a heartbeat. It pages the billing on-call.", "done"],
  ]) {
    const r = await ask(text);
    await answer(r, reply);
    await call("follow.question-action", { id: r.id, action: then });
  }
  const A1 = "Because the payment gateway already retries for 60 s on its side. A fixed 30 s gap keeps us inside its idempotency window; exponential backoff would push the third try to 120 s, after the key expires, and could charge twice.\n\nIf you want exponential anyway, cap it at 45 s. That's a one-line change in `retry-policy.ts`.";
  const q1 = await ask("Why does the retry use a fixed 30 s gap instead of exponential backoff?");
  // The message agentQuestionPrompt writes for a developer's first question (shared/your-questions.ts; this script runs
  // under plain node, so it mirrors the one format here: keep the two in step).
  const prompt = r => `Your question (${r.id}) · answer with context_reply:\n${r.ask}`;
  await agentSays([{ item: { type: "assistant_message", text: A1 } }]);
  const promptFile = join(home, "yq-prompt.txt");
  await fs.writeFile(promptFile, prompt(q1));
  await cli("send", billing.agentId, "--prompt-file", promptFile, "--no-wait");
  await answer(q1, A1);
  // A question delivered while a turn runs settles when that turn ends (server/context-requests.ts turnEnded), so the
  // next one waits for A1's turn to end, and its own turn is held: the agent stays mid-turn on it, and it stays asking
  // (queued, then sent) for every shot, the midturn ones last. Without the hold the scripted agent said A1 again and the question
  // settled as "Answered · from its chat".
  const history = join(home, `fixture-history-${billing.agentId}.jsonl`);
  await kit.until("billing's A1 turn ends", async () => (await fs.readFile(history, "utf8").catch(() => "")).includes("fixed 30 s gap keeps us")
    && (await kit.client.fetchAgent(billing.agentId)).agent?.status === "idle");
  await agentSays([{ hold: true }]);
  const still = await ask("Does #143 need a data migration, or is the new column nullable?");
  // The harness's crawling clock holds the queue's send for a while (queued in the first shots, sent during them);
  // whenever it goes, the held turn keeps it asking.
  if ((await question(still.id)).state !== "asking") throw new Error("your-questions: the #143 question settled before the shots");
  const visible = l => l.filter({ visible: true }).first();
  const card = page => visible(page.locator("[data-your-questions]"));
  const ready = async page => { await visible(page.getByText(/fixed 30 s gap keeps us/)).waitFor({ timeout: 60_000 }); };
  const askField = page => visible(card(page).getByLabel("Ask the main agent", { exact: true }).and(page.locator("textarea, input")));
  /** A fake alert screenshot drawn on a canvas in the page, as the file the chooser hands over (fictional names only). */
  const alertShot = async page => ({ name: "retry-alert.png", mimeType: "image/png", buffer: Buffer.from(await page.evaluate(() => {
    const c = document.createElement("canvas"); c.width = 640; c.height = 400; const g = c.getContext("2d");
    g.fillStyle = "#f6f7f9"; g.fillRect(0, 0, 640, 400); g.fillStyle = "hsl(4 70% 46%)"; g.fillRect(0, 0, 640, 44);
    g.fillStyle = "#fff"; g.font = "600 18px sans-serif"; g.fillText("acme · RetryWorkerStalled", 18, 28);
    for (let b = 0; b < 14; b++) { const h = 20 + ((b * 41) % 160); g.fillStyle = `hsl(4 60% ${48 + (b % 3) * 8}%)`; g.fillRect(120 + b * 34, 356 - h, 22, h); }
    return c.toDataURL("image/png").split(",")[1];
  }), "base64") });
  const panel = async page => { await page.setViewportSize(TALL); await openChat(page, spec.title, spec.prompt); await page.getByRole("button", { name: "Follow-up", exact: true }).last().click(); await ready(page); await card(page).scrollIntoViewIfNeeded(); };
  const panelPhone = async page => { await openChat(page, spec.title, spec.prompt); await page.getByRole("button", { name: "Follow-up", exact: true }).last().click(); await page.setViewportSize(PHONE); await ready(page); await card(page).evaluate(el => el.scrollIntoView({ block: "start" })); };
  // `top`: Needs you's end above the card's start, so the pane's order shows (the workspace's own Needs you first).
  const homeAt = async (page, vp, { top = false } = {}) => { await openHome(page); if (vp !== DESKTOP) await page.setViewportSize(vp); await openHomeRow(page, spec.title); await ready(page); await card(page).evaluate((el, top) => { el.scrollIntoView({ block: "start" }); if (!top) return; let p = el.parentElement; while (p && p.scrollHeight <= p.clientHeight) p = p.parentElement; if (p) p.scrollTop -= 360; }, top); };
  const noOverflow = async (page, name) => { const o = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth); if (o > 1) throw new Error(`${name} scrolls sideways (${o}px)`); };
  // keepFocus: the reply field keeps its focus for the shot, so the pane shows what typing looks like (the dock steps
  // aside and the field with its Send scrolls into view, invariant 43).
  const reply = async page => { page.keepFocus = true; await visible(page.getByRole("button", { name: "Reply", exact: true })).click(); await visible(page.getByLabel("Your reply")).fill("Cap it at 45 s and open a PR"); await page.waitForTimeout(800); };
  // Desktop unfolds the history in the card: scroll so its row is at the top and the opened list shows under it.
  // The row's click can land on an agent's hover card instead (2026-12-17, desktop light w2000): Esc and click again.
  const openHistory = async page => {
    const row = visible(page.getByRole("button", { name: /^History, \d+ questions?/ }));
    for (let i = 0; ; i++) {
      await row.click();
      try { await visible(page.getByLabel("Search questions and answers")).waitFor({ timeout: 8000 }); return row; }
      catch (error) { if (i >= 2) throw error; await page.keyboard.press("Escape"); }
    }
  };
  const historyOf = async page => { const row = await openHistory(page); if (page.viewportSize().width > PHONE.width) await row.evaluate(el => el.scrollIntoView({ block: "start" })); await page.waitForTimeout(400); };
  // Catch up deals one card per Needs-you row (shared/catch-up.ts rowCards): Billing retries' answer to read is the
  // row's last card, after its decision question and the #141/#142 PR items. The developer removes those (each one's
  // Remove, the x's own follow.dismiss call; in the UI a second press within the double-click window is ignored), so
  // the answer is the row's card, and skips every other row. Undo puts each back after the Catch up shots, in reverse,
  // so every other shot has them again.
  const undos = [];
  const clearRowAhead = async () => {
    for (let i = 0; i < 12; i++) {
      const card = (await call("follow.catch-up-deck", {})).cards.find(c => c.workspaceId === billing.workspaceId || c.agentId === billing.agentId);
      if (!card) throw new Error("your-questions: Billing retries has no Catch up card");
      if (card.kind === "answer") return;
      const target = card.questionId ? { workspaceId: billing.workspaceId, key: `question:${card.questionId}` }
        : card.kind === "item" ? { workspaceId: billing.workspaceId, key: card.key.slice(card.key.indexOf("|") + 1) } : { agentId: card.agentId ?? billing.agentId };
      await call("follow.dismiss", target);
      undos.unshift(target);
    }
    throw new Error("your-questions: Billing retries' answer never became its Catch up card");
  };
  const restoreRow = async () => { for (const t of undos.splice(0)) await call("follow.dismiss", { ...t, undo: true }).catch(error => console.error(`[shots] your-questions: undo ${JSON.stringify(t)} failed: ${error.message}`)); };
  const catchUp = async (page, vp) => {
    await openHome(page); if (vp === PHONE) await page.setViewportSize(PHONE);
    await openCatchUp(page);
    const shown = visible(page.locator("[data-catch-up-card]"));
    for (let i = 0; !(await shown.getByText(/fixed 30 s gap keeps us/).isVisible()); i++) {
      if (i > 40) throw new Error("your-questions: no Catch up card shows the answer");
      await page.getByRole("button", { name: /^Skip this (?!workspace)/ }).filter({ visible: true }).first().click();
      await page.waitForTimeout(250);
    }
    await page.waitForTimeout(400);
  };
  // The question's message stays Paseo's own user row, so it starts its own turn and shows under "Collapse turns".
  const chat = async (page, vp) => { await openChat(page, spec.title, spec.prompt); if (vp === PHONE) await page.setViewportSize(PHONE); const msg = visible(page.getByText(/^Your question \(ctx-[0-9a-f]{8}\) · answer with context_reply:/)); await msg.waitFor({ timeout: 60_000 }); await msg.evaluate(el => el.scrollIntoView({ block: "center" })); await page.waitForTimeout(400); };
  // The history's search typed on the Hebrew layout (invariant 283): רקארט is "retry".
  const historyLayout = async page => {
    await historyOf(page);
    const field = visible(page.getByLabel("Search questions and answers"));
    await field.click(); await field.pressSequentially("רקארט", { delay: 15 }); await page.waitForTimeout(500);
    if (!await visible(page.getByText("Showing results for “\u2068retry\u2069”")).isVisible()) throw new Error("your-questions: no Showing results for retry");
    if (await page.getByText("No question or answer has those words.").filter({ visible: true }).count()) throw new Error("your-questions: רקארט found nothing");
    await field.evaluate(el => el.scrollIntoView({ block: "start" })); await page.waitForTimeout(300);
  };
  for (const theme of ["light", "dark"]) {
    const each = async (name, vp, drive) => shoot(`yq-${name}-${theme}`, vp, theme, async page => { await drive(page); await noOverflow(page, name); });
    // The row's click can land on an agent's hover card instead of the row (2026-12-06, desktop light): Esc and try again.
    await each("history-layout-desktop", TALL, async page => { for (let i = 0; ; i++) { try { await homeAt(page, TALL); break; } catch (error) { if (i >= 2) throw error; await page.keyboard.press("Escape"); } } await historyLayout(page); });
    await each("history-layout-phone", PHONE, async page => { await homeAt(page, PHONE); await historyLayout(page); });
  }
  if (process.env.LAYOUT_SHOTS_ONLY) return;
  for (const theme of ["light", "dark"]) {
    const each = async (name, vp, drive) => shoot(`yq-${name}-${theme}`, vp, theme, async page => { await drive(page); await noOverflow(page, name); });
    await each("panel-desktop", TALL, panel);
    await each("panel-phone", PHONE, panelPhone);
    await each("home-desktop", TALL, page => homeAt(page, TALL, { top: true }));
    await each("home-phone", PHONE, page => homeAt(page, PHONE));
    await each("reply-desktop", TALL, async page => { await panel(page); await reply(page); });
    await each("reply-phone", PHONE, async page => { await homeAt(page, PHONE); await reply(page); });
    await each("history-desktop", TALL, async page => { await panel(page); await historyOf(page); });
    await each("history-phone", PHONE, async page => { await homeAt(page, PHONE); await historyOf(page); });
    // A failed clear fails the Catch up shots alone, never the rest of the scene.
    const cleared = await clearRowAhead().then(() => null, error => error);
    try {
      await each("catchup-desktop", DESKTOP, page => { if (cleared) throw cleared; return catchUp(page, DESKTOP); });
      await each("catchup-phone", PHONE, page => { if (cleared) throw cleared; return catchUp(page, PHONE); });
    } finally { await restoreRow(); }
    await each("chat-desktop", DESKTOP, page => chat(page, DESKTOP));
    await each("chat-phone", PHONE, page => chat(page, PHONE));
    // The compact field (2026-11-27): Add image is an icon inside the field and the hint is behind the header's ?.
    for (const [dev, vp, open] of [["desktop", TALL, panel], ["phone", PHONE, panelPhone]]) {
      await each(`empty-${dev}`, vp, async page => { await open(page); await askField(page).evaluate(el => el.scrollIntoView({ block: "center" })); await page.waitForTimeout(300); });
      await each(`typing-${dev}`, vp, async page => { await open(page); page.keepFocus = true; await askField(page).fill("Does the retry worker log the gateway's request id?"); await page.waitForTimeout(500); });
      await each(`image-${dev}`, vp, async page => {
        await open(page); await askField(page).fill("Is this the alert you meant?");
        const add = visible(card(page).getByRole("button", { name: "Add image" }));
        const [chooser] = await Promise.all([page.waitForEvent("filechooser"), add.click()]);
        await chooser.setFiles(await alertShot(page));
        await visible(card(page).getByRole("button", { name: /^Remove .+\.png$/ })).waitFor();
        await askField(page).evaluate(el => el.scrollIntoView({ block: "center" })); await page.waitForTimeout(400);
      });
      await each(`hint-${dev}`, vp, async page => {
        await open(page);
        const q = visible(card(page).getByRole("button", { name: "About Your questions" }));
        await q.evaluate(el => el.scrollIntoView({ block: "center" }));
        page.keepFocus = true; await q.click();
        await visible(page.getByText(/^The answer lands here\./)).waitFor();
        // Scrolled again after the tap: the card's header mid-screen, the bubble above it and the ask field below in view.
        await q.evaluate(el => el.scrollIntoView({ block: "center" })); await page.waitForTimeout(400);
        const box = async l => (await l.boundingBox()) ?? { y: -1, height: 0 };
        const vh = page.viewportSize().height, bubble = await box(visible(page.getByText(/^The answer lands here\./))), field = await box(askField(page));
        if (bubble.y < 0 || field.y + field.height > vh) throw new Error(`yq-hint-${dev}: the bubble or the ask field is off screen`);
        if (bubble.y + bubble.height > field.y) throw new Error(`yq-hint-${dev}: the bubble covers the ask field`);
      });
    }
  }
  // The main agent mid-turn (the #143 question's held turn, set up above), so Paseo's directory has the workspace
  // running and the question still asking says why no answer has come.
  for (const theme of ["light", "dark"]) await shoot(`yq-midturn-phone-${theme}`, PHONE, theme, async page => {
    await panelPhone(page);
    await visible(page.getByText(/· the agent is mid-turn$/)).waitFor({ timeout: 90_000 });
    await visible(page.getByText(/· the agent is mid-turn$/)).evaluate(el => el.scrollIntoView({ block: "center" }));
    await noOverflow(page, "midturn-phone");
  });
}
