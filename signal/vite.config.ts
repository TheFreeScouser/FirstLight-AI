import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import type { Plugin } from "vite";
import pkg from "./package.json" with { type: "json" };

// Content Security Policy for built output (the desktop build applies the same policy from
// tauri.conf.json). No remote origins; WebAssembly is allowed for the local SQLite engine.
// It is injected only into production builds because the dev server needs an inline script.
export const CSP =
  "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' ipc: http://ipc.localhost; object-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'";

// Tauri builds get the policy from tauri.conf.json instead: Tauri adds nonces for its own
// bootstrap scripts, which a second (meta) policy would block.
const cspPlugin: Plugin = {
  name: "signal-csp",
  apply: (_config, env) => env.command === "build" && !process.env.TAURI_ENV_PLATFORM,
  transformIndexHtml: () => [{ tag: "meta", attrs: { "http-equiv": "Content-Security-Policy", content: CSP }, injectTo: "head-prepend" }],
};

// Tauri expects a fixed port and no clearing of its own output.
export default defineConfig({
  plugins: [react(), tailwindcss(), cspPlugin],
  clearScreen: false,
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  server: { port: 1420, strictPort: true, host: "127.0.0.1" },
  envPrefix: ["VITE_", "TAURI_ENV_"],
  build: {
    target: "es2022",
    sourcemap: false,
    chunkSizeWarningLimit: 4000,
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    testTimeout: 30000,
  },
});
