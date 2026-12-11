import html from "./html";

// Public configurator page, linked from the homepage and listed in the sitemap.
export const dynamic = "force-static";

export function GET() {
  return new Response(html, {
    headers: {
      "content-type": "text/html; charset=utf-8",
    },
  });
}
