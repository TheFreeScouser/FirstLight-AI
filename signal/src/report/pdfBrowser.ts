// Renders the report PDF in the webview with locally bundled fonts. No network access: pdfmake's
// URL resolver is set to refuse every URL, and fonts are loaded from the application bundle.

import interRegular from "@fontsource/inter/files/inter-latin-400-normal.woff?url";
import interSemi from "@fontsource/inter/files/inter-latin-600-normal.woff?url";
import interItalic from "@fontsource/inter/files/inter-latin-400-italic.woff?url";
import interSemiItalic from "@fontsource/inter/files/inter-latin-600-italic.woff?url";
import { PDF_FONT_FILES, reportDocument } from "./pdf";
import type { ReportSnapshot } from "./snapshot";

/* eslint-disable @typescript-eslint/no-explicit-any */
let enginePromise: Promise<any> | null = null;

function toBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

async function engine(): Promise<any> {
  if (!enginePromise) {
    enginePromise = (async () => {
      const mod: any = await import("pdfmake/build/pdfmake");
      const pdfMake = mod.default ?? mod;
      const [r, b, i, bi] = await Promise.all(
        [interRegular, interSemi, interItalic, interSemiItalic].map((u) => fetch(u).then((res) => res.arrayBuffer())),
      );
      pdfMake.addVirtualFileSystem({
        [PDF_FONT_FILES.normal]: toBase64(r),
        [PDF_FONT_FILES.bold]: toBase64(b),
        [PDF_FONT_FILES.italics]: toBase64(i),
        [PDF_FONT_FILES.bolditalics]: toBase64(bi),
      });
      pdfMake.addFonts({ Inter: PDF_FONT_FILES });
      pdfMake.setUrlAccessPolicy(() => false);
      return pdfMake;
    })();
  }
  return enginePromise;
}

export async function renderReportPdf(snapshot: ReportSnapshot): Promise<Uint8Array> {
  const pdfMake = await engine();
  const buf = await pdfMake.createPdf(reportDocument(snapshot)).getBuffer();
  return new Uint8Array(buf);
}
