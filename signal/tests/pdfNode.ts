// Node-side PDF rendering and text extraction for tests.
import { createRequire } from "node:module";
import { PDF_FONT_FILES, reportDocument } from "../src/report/pdf";
import type { ReportSnapshot } from "../src/report/snapshot";

const require = createRequire(import.meta.url);
const pdfmake = require("pdfmake");
const dir = require.resolve("@fontsource/inter/package.json").replace(/package\.json$/, "files/");
pdfmake.addFonts({
  Inter: {
    normal: dir + "inter-latin-400-normal.woff",
    bold: dir + "inter-latin-600-normal.woff",
    italics: dir + "inter-latin-400-italic.woff",
    bolditalics: dir + "inter-latin-600-italic.woff",
  },
});
pdfmake.setUrlAccessPolicy(() => false);
pdfmake.setLocalAccessPolicy((p: string) => p.startsWith(dir));
void PDF_FONT_FILES;

export async function renderPdfNode(s: ReportSnapshot): Promise<Uint8Array> {
  const buf = await pdfmake.createPdf(reportDocument(s)).getBuffer();
  return new Uint8Array(buf);
}

export async function pdfText(bytes: Uint8Array): Promise<string> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const doc = await pdfjs.getDocument({ data: bytes.slice(), useSystemFonts: false }).promise;
  let out = "";
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const tc = await page.getTextContent();
    out += tc.items.map((it) => ("str" in it ? it.str : "")).join(" ") + "\n";
  }
  return out.replace(/\s+/g, " ");
}
