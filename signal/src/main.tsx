import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import initSqlJs from "sql.js";
import wasmUrl from "sql.js/dist/sql-wasm.wasm?url";
import "@fontsource-variable/inter";
import "./index.css";
import { setSqlEngineFactory } from "./db/db";
import { AppProvider } from "./ui/state";
import { Shell } from "./ui/Shell";
import { App } from "./App";

// The SQLite engine (WebAssembly) is bundled with the app and loaded locally — no network.
setSqlEngineFactory(() => initSqlJs({ locateFile: () => wasmUrl }));

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AppProvider>
      <Shell>
        <App />
      </Shell>
    </AppProvider>
  </StrictMode>,
);
