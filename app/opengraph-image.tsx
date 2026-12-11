import { ImageResponse } from "next/og";

export const alt = "FirstLight AI: practical AI systems for messy workflows";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function Image() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "72px 80px",
          background: "linear-gradient(135deg, #18140d 0%, #2b2316 60%, #4a3a1c 100%)",
          color: "#fbfaf7",
          fontFamily: "sans-serif",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 20 }}>
          <div
            style={{
              width: 28,
              height: 28,
              borderRadius: 999,
              background: "#d4af37",
              boxShadow: "0 0 60px 20px rgba(212,175,55,0.45)",
            }}
          />
          <div style={{ fontSize: 40, fontWeight: 600, letterSpacing: -0.5 }}>FirstLight AI</div>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 24 }}>
          <div style={{ fontSize: 72, fontWeight: 700, lineHeight: 1.05, letterSpacing: -1.5, maxWidth: 1000 }}>
            Clean process first. Useful AI second.
          </div>
          <div style={{ fontSize: 32, color: "#eadfca", maxWidth: 980 }}>
            Practical AI and automation for UK small businesses with messy workflows.
          </div>
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", fontSize: 26, color: "#d4af37" }}>
          <div>Audit · Build · Support</div>
          <div>firstlightai.co.uk</div>
        </div>
      </div>
    ),
    size,
  );
}
