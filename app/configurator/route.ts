import html from "./html";

// Hidden soft-launch page: not linked from the site, not in the sitemap, and marked noindex.
export const dynamic = "force-static";

export function GET() {
  return new Response(html, {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "x-robots-tag": "noindex, nofollow",
    },
  });
}
