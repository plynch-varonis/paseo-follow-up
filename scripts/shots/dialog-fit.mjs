// --only dialog-fit: moved from scripts/screenshots.mjs (one file per scene, AGENTS.md "Screenshots and the gallery").
import { openQuestion } from "../ui-question-card.mjs";
import { homeRow } from "../ui-home.mjs";

/** The screenshot script's helpers and run state (scripts/screenshots.mjs `kit`), set before the scene runs. */
let kit;

export default {
  names: ["dialog-fit"],
  review: true,
  init: k => { kit = k; },
  run: ({ shoot, billing }) => dialogFitShots({ shoot, billing }),
};

async function dialogFitShots({ shoot, billing }) {
  const { DESKTOP, DIALOG_FIT_SIZES, NEW_NAME, footerInView, openChat, openHome, writeDialogFit } = kit;
  const openPanel = async page => {
    await openChat(page, "Billing retries", billing.prompt);
    await page.getByRole("button", { name: "Follow-up", exact: true }).last().click();
    await page.getByRole("button", { name: /^Pull request #?142: / }).first().waitFor();
  };
  const settle = async (page, vp) => { await page.setViewportSize(vp); await page.waitForTimeout(700); };
  const dialogs = [
    ["pr-sheet", /^Open .* (in Graphite|on GitHub)$/, async page => {
      await openPanel(page);
      await page.getByRole("button", { name: /^Pull request #?142: / }).filter({ visible: true }).first().click();
      await page.getByText(/check.*failed.*test/i).filter({ visible: true }).first().waitFor();
    }],
    // The form's one primary: Start report (it starts the report workspace and sends; client/report-issue.tsx), or Open on
    // GitHub where no workspace can take it. Start report carries its quiet send key after the title on desktop.
    ["report", /^(Start report|Open on GitHub)\b/, async page => {
      await openPanel(page);
      await page.getByRole("button", { name: "More actions for this workspace" }).first().click();
      await page.getByRole("menuitem", { name: "Report an issue…" }).filter({ visible: true }).first().click();
      await page.getByText("About Billing retries", { exact: true }).last().waitFor();
    }],
    ["rename", /^(Rename|Try again)$/, async page => {
      await openHome(page);
      await (await homeRow(page, "Billing retries")).click({ button: "right", position: { x: 160, y: 18 } });
      await page.getByRole("menu", { name: "Actions for Billing retries" }).getByRole("menuitem", { name: "Rename title with AI…" }).click();
      await page.getByRole("textbox", { name: "New name" }).last().waitFor();
    }],
    ["question", null, async page => {
      await openPanel(page);
      // Q1 opens wherever the view draws it (Needs you; there is no Questions tab), by its reference.
      await openQuestion(page, "Q1", page.getByText("Should charges that fail with card_declined retry").last());
    }],
    ["dispatch", null, async page => {
      await openHome(page);
      await page.getByRole("button", { name: new RegExp(`^${NEW_NAME}( \\(.+\\))?$`) }).filter({ visible: true }).last().click();
      await page.locator(`[role="dialog"][aria-label="${NEW_NAME}"]`).filter({ visible: true }).first().waitFor();
    }],
  ];
  for (const [size, vp] of Object.entries(DIALOG_FIT_SIZES)) for (const theme of ["light", "dark"]) for (const [key, button, open] of dialogs) {
    const name = `df-${key}-${size}-${theme}`;
    await shoot(name, vp, theme, async page => { await page.setViewportSize(DESKTOP); await open(page); await settle(page, vp); if (button) await footerInView(page, name, button); });
  }
  await writeDialogFit();
}
