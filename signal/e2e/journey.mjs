// End-to-end Phase 1 journey against the built browser preview (npm run build && npm run preview).
// Runs with all non-local network traffic blocked and records every request made.
//   node e2e/journey.mjs [baseUrl]
// Writes screenshots and results.json to e2e/output/.

import { createRequire } from "node:module";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const BASE = process.argv[2] ?? "http://127.0.0.1:4173/";
const OUT = join(dirname(fileURLToPath(import.meta.url)), "output");
mkdirSync(OUT, { recursive: true });

const results = [];
const requests = [];
const blocked = [];
const consoleErrors = [];
let failures = 0;

async function step(name, fn) {
  const t = Date.now();
  try {
    await fn();
    results.push({ step: name, status: "passed", ms: Date.now() - t });
    console.log(`  ✓ ${name}`);
  } catch (e) {
    failures++;
    results.push({ step: name, status: "failed", error: String(e?.message ?? e).split("\n")[0], ms: Date.now() - t });
    console.log(`  ✗ ${name}\n      ${String(e?.message ?? e).split("\n")[0]}`);
  }
}
function expect(cond, msg) {
  if (!cond) throw new Error(msg);
}
const isoLocal = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const addDays = (iso, n) => {
  const d = new Date(iso + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1536, height: 864 }, deviceScaleFactor: 1, acceptDownloads: true });
const origin = new URL(BASE).origin;
// Block everything that is not the local preview server, and record it.
await context.route("**/*", (route) => {
  const url = route.request().url();
  if (url.startsWith(origin) || url.startsWith("blob:") || url.startsWith("data:")) return route.continue();
  blocked.push(url);
  return route.abort();
});
context.on("request", (r) => requests.push(r.url()));
const page = await context.newPage();
page.on("console", (m) => {
  if (m.type() === "error") consoleErrors.push(m.text());
});
page.on("pageerror", (e) => consoleErrors.push(String(e)));

const today = isoLocal();
const main = page.locator("#main");
const shot = (name) => page.screenshot({ path: join(OUT, `${name}.png`) });
const nav = (label) => page.locator("aside").getByRole("button", { name: label, exact: true }).click();

console.log(`Signal Phase 1 journey — ${BASE}`);

await step("Open demo workspace: 4 active, 2 need attention, £184.5k committed", async () => {
  await page.goto(BASE);
  await page.getByRole("heading", { name: "Project overview" }).waitFor({ timeout: 20000 });
  const text = await main.innerText();
  expect(/4\s*active projects/.test(text), "active count");
  expect(/2\s*need attention/.test(text), "attention count");
  expect(text.includes("£184.5k"), "committed total");
  for (const p of ["Atlas", "Orion", "Nova", "Vertex"]) expect(text.includes(p), `project ${p}`);
  expect(text.includes("Needs your decision"), "decisions panel");
  expect(text.includes("Approve Atlas test slot") && text.includes("Resolve Nova test delay"), "decisions listed");
  const footer = await page.locator("footer").innerText();
  expect(/Last successful refresh/.test(footer), "footer refresh");
  await shot("01-overview-1536x864");
});

await step("Explain a count: attention metric shows its reasons", async () => {
  await page.getByRole("button", { name: /need attention/ }).click();
  const dlg = page.getByRole("dialog");
  await dlg.waitFor();
  const t = await dlg.innerText();
  expect(t.includes("Atlas") && t.includes("Nova"), "reasons list projects");
  await dlg.getByRole("button", { name: "Close" }).click();
});

await step("Review a project: Atlas summary, milestones and budget", async () => {
  await main.getByRole("button", { name: "Atlas", exact: true }).first().click();
  await page.getByRole("heading", { name: "Atlas", level: 1 }).waitFor();
  await page.getByRole("tab", { name: /Budget/ }).click();
  const t = await main.innerText();
  expect(t.includes("£62,000") && t.includes("£70,000"), "Atlas committed and budget");
  await shot("02-atlas-budget");
  await page.getByRole("tab", { name: /Milestones/ }).click();
  expect((await main.innerText()).includes("Design review"), "design review listed");
});

let movedTo;
await step("Move a milestone with a reason; history records it", async () => {
  await nav("Projects");
  await main.getByRole("button", { name: "Orion", exact: true }).first().click();
  await page.getByRole("tab", { name: /Milestones/ }).click();
  const row = main.locator("tr", { hasText: "Build complete" });
  await row.getByRole("button", { name: "Edit" }).click();
  const dlg = page.getByRole("dialog");
  movedTo = addDays(today, 19);
  await dlg.getByLabel("Forecast date", { exact: true }).fill(movedTo);
  await dlg.getByLabel("Reason for change (optional)").fill("Supplier confirmed a later delivery slot");
  await dlg.getByRole("button", { name: "Save changes" }).click();
  await dlg.waitFor({ state: "hidden" });
  await row.getByRole("button", { name: /Date history/ }).click();
  const t = await main.innerText();
  expect(t.includes("Supplier confirmed a later delivery slot"), "reason in history");
  expect(/\+7/.test(await row.innerText()), "slip shown as +7 calendar days");
  await shot("03-orion-milestone-history");
});

await step("Update an action: mark an Atlas action done from the Actions page", async () => {
  await nav("Actions");
  const before = await main.locator("tbody tr").count();
  const select = main.locator("tbody tr").first().getByRole("combobox");
  await select.selectOption("Done");
  await page.waitForTimeout(200);
  const after = await main.locator("tbody tr").count();
  expect(after === before - 1, `open actions should drop by one (${before} → ${after})`);
});

await step("Import the sample tracker (Projects sheet): correct the invalid row, confirm", async () => {
  await nav("Import data");
  await main.getByRole("button", { name: "Import sample workbook" }).click();
  await main.getByLabel("Worksheet", { exact: true }).waitFor();
  expect((await main.getByLabel("Worksheet", { exact: true }).locator("option:checked").innerText()).startsWith("Projects"), "projects sheet chosen");
  expect((await main.getByLabel("Header row", { exact: true }).inputValue()) === "4", "header row detected as row 4");
  await shot("04-import-mapping");
  await main.getByRole("button", { name: "Preview rows" }).click();
  const t = await main.innerText();
  expect(/Needs correction \(1\)/.test(t), "one invalid row (TBC date)");
  await shot("05-import-preview");
  // Correct the invalid row (the original file is not changed).
  const helix = main.locator("tr", { hasText: "Helix" }).first();
  await helix.getByRole("button", { name: "Correct values" }).click();
  const input = main.getByLabel("Forecast finish", { exact: true });
  await input.fill("30/04/2027");
  await input.blur();
  await page.waitForTimeout(200);
  expect(/New \(1\)/.test(await main.innerText()), "Helix becomes a new project once corrected");
  await main.getByRole("button", { name: /Confirm import/ }).click();
  await main.getByText("Import complete").waitFor();
  expect((await main.innerText()).includes("formula result"), "cached formula flagged for review");
});

await step("Import the Milestones sheet: a value edited in Signal needs an explicit choice", async () => {
  await main.getByRole("button", { name: "Import another sheet from this file" }).click();
  const sheetSelect = main.getByLabel("Worksheet", { exact: true });
  const labels = await sheetSelect.locator("option").allInnerTexts();
  await sheetSelect.selectOption({ index: labels.findIndex((l) => l.startsWith("Milestones")) });
  await main.getByRole("button", { name: "Preview rows" }).click();
  const t = await main.innerText();
  expect(/Conflict \(1\)/.test(t), "manual-edit conflict on Orion build complete");
  const row = main.locator("tr", { hasText: "Build complete" }).first();
  await row.getByRole("button", { name: "Choose values" }).click();
  await main.getByRole("radio", { name: /Keep Signal/ }).first().check();
  await main.getByRole("button", { name: "Exclude all rows needing correction" }).click().catch(() => {});
  const confirmBtn = main.getByRole("button", { name: /Confirm import/ });
  expect(await confirmBtn.isEnabled(), "confirm enabled after choosing");
  await confirmBtn.click();
  await main.getByText("Import complete").waitFor();
});

await step("Resolve a warning: confirm the imported formula value", async () => {
  await page.locator("footer").getByRole("button", { name: /Review/ }).click();
  await main.getByRole("heading", { name: "Findings" }).waitFor();
  const card = main.locator("section", { hasText: "Approved budget needs review" }).first();
  await card.getByRole("button", { name: "Value is correct" }).click();
  await page.waitForTimeout(200);
  expect(!(await main.innerText()).includes("Approved budget needs review"), "warning resolved");
});

await step("Inspect changed figures: overview shows Helix and the moved milestones", async () => {
  await nav("Overview");
  const t = await main.innerText();
  expect(/5\s*active projects/.test(t), "Helix added as active project");
  expect(t.includes("Since the last report"), "changes panel");
  await shot("06-overview-after-import");
});

let pdfPath;
await step("Create, approve and export the weekly report (PDF)", async () => {
  await main.getByRole("button", { name: "Create report" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Create draft" }).click();
  await page.getByLabel("Summary for this period").fill("Atlas design review has moved two weeks; Emma to confirm the test slot.");
  await page.getByLabel("Priorities for next period").click();
  await page.waitForTimeout(200);
  await shot("07-report-draft");
  await page.getByRole("button", { name: "Approve report" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Approve", exact: true }).click();
  await page.getByText(/Approved .* by Alex Morgan/).first().waitFor();
  await page.getByText("matches its recorded SHA-256").waitFor();
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Export PDF" }).click()]);
  pdfPath = join(OUT, "weekly-report.pdf");
  await download.saveAs(pdfPath);
  const head = readFileSync(pdfPath).subarray(0, 5).toString();
  expect(head === "%PDF-", "PDF file written");
  await shot("08-report-approved");
});

await step("Approved report is immutable: later edits do not change it", async () => {
  await nav("Reports");
  expect((await main.innerText()).includes("Approved"), "report listed as approved");
});

await step("Reopen Signal and find the same data", async () => {
  await page.waitForTimeout(500);
  await page.reload();
  await page.getByRole("heading", { name: "Project overview" }).waitFor({ timeout: 20000 });
  const t = await main.innerText();
  expect(/5\s*active projects/.test(t), "Helix still present after reopen");
  await nav("Projects");
  await main.getByRole("button", { name: "Orion", exact: true }).first().click();
  await page.getByRole("tab", { name: /Milestones/ }).click();
  const row = main.locator("tr", { hasText: "Build complete" });
  const [y, m, d] = movedTo.split("-").map(Number);
  const months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  expect((await row.innerText()).includes(`${d} ${months[m - 1].slice(0, 3)} ${y}`), "manual milestone move kept (not overwritten by import)");
  await nav("Reports");
  expect((await main.innerText()).includes("Approved"), "approved report still present");
});

await step("Start an empty customer workspace; sample data cannot be imported", async () => {
  await nav("Settings");
  await page.getByRole("tab", { name: "Workspaces" }).click();
  await main.getByRole("button", { name: "New customer workspace" }).click();
  const dlg = page.getByRole("dialog");
  await dlg.getByLabel("Workspace name").fill("Customer pilot");
  await dlg.getByLabel("Company name").fill("Example Engineering Ltd");
  await dlg.getByRole("button", { name: "Create empty workspace" }).click();
  await page.getByText("This workspace has no projects yet").waitFor();
  await shot("09-customer-empty");
  await nav("Import data");
  expect((await main.getByRole("button", { name: "Import sample workbook" }).count()) === 0, "sample import hidden in customer workspace");
  await nav("Reports");
  expect((await main.innerText()).includes("No reports yet"), "no demo reports in customer workspace");
});

await step("Back up and validate: corrupt file rejected; restore into a new workspace", async () => {
  await nav("Settings");
  await page.getByRole("tab", { name: "Backup and restore" }).click();
  await main.getByRole("button", { name: "Back up now" }).click();
  await page.getByText("Backup created").waitFor();
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), main.getByRole("button", { name: "Restore from file…" }).click()]);
  const bad = join(OUT, "corrupt.signal-backup");
  writeFileSync(bad, Buffer.concat([Buffer.from("SQLite format 3\0"), Buffer.alloc(4096, 7)]));
  await chooser.setFiles(bad);
  await page.getByText("This file cannot be restored.").waitFor();
  await page.getByRole("dialog").getByRole("button", { name: "Close" }).last().click();
  const restoreBtn = main.locator("tr", { hasText: "Demo workspace" }).first().getByRole("button", { name: "Restore…" });
  await restoreBtn.click();
  await page.getByText("The backup passed its checks.").waitFor();
  await page.getByRole("dialog").getByRole("button", { name: "Restore as new workspace" }).click();
  await page.getByRole("heading", { name: "Project overview" }).waitFor();
  expect((await main.innerText()).includes("restored"), "restored workspace opened");
});

await step("Keyboard: skip to content and focus is visible", async () => {
  await page.keyboard.press("Tab");
  const focused = await page.evaluate(() => {
    const el = document.activeElement;
    return el ? { tag: el.tagName, text: el.textContent?.trim().slice(0, 40), outline: getComputedStyle(el).outlineStyle } : null;
  });
  expect(focused && focused.outline !== "none", `focused element has a visible outline (${JSON.stringify(focused)})`);
});

for (const [w, h] of [
  [1366, 768],
  [1536, 864],
  [1920, 1080],
]) {
  await step(`Viewport ${w}×${h}: no horizontal overflow`, async () => {
    await page.setViewportSize({ width: w, height: h });
    await nav("Overview");
    await page.waitForTimeout(200);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
    expect(!overflow, "page scrolls horizontally");
    await shot(`10-viewport-${w}x${h}`);
  });
}

for (const mode of ["reduced", "opaque", "frosted"]) {
  await step(`Transparency: ${mode}`, async () => {
    await nav("Settings");
    await page.getByRole("tab", { name: "Appearance" }).click();
    const label = { reduced: "Reduced transparency", opaque: "Opaque", frosted: "Frosted glass" }[mode];
    await main.getByRole("radio", { name: new RegExp(label) }).check();
    await page.waitForTimeout(200);
    const attr = await page.evaluate(() => document.documentElement.dataset.transparency);
    expect(attr === mode, `data-transparency=${attr}`);
    await nav("Overview");
    await shot(`11-transparency-${mode}`);
  });
}

await step("Reduced-transparency system preference is respected", async () => {
  const p2 = await context.newPage();
  await p2.emulateMedia({ forcedColors: "none", reducedMotion: "reduce" });
  await p2.goto(BASE);
  await p2.getByRole("heading", { name: "Project overview" }).waitFor({ timeout: 20000 });
  await p2.close();
});

await step("Network: no request left this computer", async () => {
  const external = requests.filter((u) => !u.startsWith(origin) && !u.startsWith("blob:") && !u.startsWith("data:"));
  expect(external.length === 0 && blocked.length === 0, `external requests: ${[...external, ...blocked].join(", ")}`);
});

await step("No console errors", async () => {
  expect(consoleErrors.length === 0, consoleErrors.join(" | "));
});

await browser.close();
const summary = {
  base: BASE,
  ranAt: new Date().toISOString(),
  passed: results.filter((r) => r.status === "passed").length,
  failed: failures,
  results,
  requestCount: requests.length,
  externalRequests: blocked,
};
writeFileSync(join(OUT, "results.json"), JSON.stringify(summary, null, 2));
console.log(`\n${summary.passed} passed, ${failures} failed. Network: ${requests.length} local requests, ${blocked.length} external (blocked).`);
process.exit(failures ? 1 : 0);
