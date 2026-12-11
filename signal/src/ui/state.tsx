import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Db } from "../db/db";
import { actorName, getSettings, getWorkspaceInfo, type WorkspaceInfo } from "../db/repo";
import { localToday } from "../domain/dates";
import type { WorkspaceSettings } from "../domain/types";
import { platform } from "../platform";
import type { WorkspaceEntry } from "../storage/types";
import { ensureWorkspaces, maybeAutoBackup, openWorkspace, WorkspaceSession } from "../storage/workspaces";

export type Page = "overview" | "projects" | "project" | "actions" | "reports" | "report" | "import" | "settings" | "findings";
export interface Route {
  page: Page;
  id?: string;
  tab?: string;
  focus?: string;
}

interface Toast {
  id: number;
  text: string;
  tone: "ok" | "error" | "info";
}

interface AppCtx {
  registry: WorkspaceEntry[];
  entry: WorkspaceEntry;
  db: Db;
  info: WorkspaceInfo;
  version: number;
  today: string;
  settings: WorkspaceSettings;
  actor: string;
  route: Route;
  go: (r: Route) => void;
  toast: (text: string, tone?: Toast["tone"]) => void;
  switchWorkspace: (id: string) => Promise<void>;
  reloadRegistry: () => Promise<WorkspaceEntry[]>;
  reopen: () => Promise<void>;
  session: WorkspaceSession;
  saveError: string | null;
  backdropSupported: boolean;
  systemReducedTransparency: boolean;
}

const Ctx = createContext<AppCtx | null>(null);

export function useApp(): AppCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error("useApp outside provider");
  return c;
}

const LAST_KEY = "signal.lastWorkspace";

export function AppProvider({ children }: { children: ReactNode }) {
  const [registry, setRegistry] = useState<WorkspaceEntry[]>([]);
  const [state, setState] = useState<{ entry: WorkspaceEntry; db: Db; session: WorkspaceSession } | null>(null);
  const [version, setVersion] = useState(0);
  const [today, setToday] = useState(localToday());
  const [route, setRoute] = useState<Route>({ page: "overview" });
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [backdropSupported, setBackdropSupported] = useState(false);
  const [sysReduced, setSysReduced] = useState(false);
  const toastId = useRef(0);

  const toast = useCallback((text: string, tone: Toast["tone"] = "ok") => {
    const id = ++toastId.current;
    setToasts((t) => [...t, { id, text, tone }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), tone === "error" ? 8000 : 4000);
  }, []);

  const open = useCallback(
    async (entry: WorkspaceEntry) => {
      const db = await openWorkspace(platform.storage, entry.id);
      const session = new WorkspaceSession(platform.storage, entry.id, db, () => setSaveError(session.lastError));
      db.onCommit(() => setVersion((v) => v + 1));
      setState((prev) => {
        prev?.session.close();
        return { entry, db, session };
      });
      setVersion((v) => v + 1);
      try {
        localStorage.setItem(LAST_KEY, entry.id);
      } catch {
        /* storage may be unavailable */
      }
      maybeAutoBackup(platform.storage, entry, db).catch((e) => toast(`Automatic backup failed: ${e.message}`, "error"));
    },
    [toast],
  );

  const reloadRegistry = useCallback(async () => {
    const reg = await platform.storage.readRegistry();
    setRegistry(reg);
    return reg;
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const reg = await ensureWorkspaces(platform.storage);
        setRegistry(reg);
        let last: string | null = null;
        try {
          last = localStorage.getItem(LAST_KEY);
        } catch {
          /* ignore */
        }
        await open(reg.find((r) => r.id === last) ?? reg[0]);
        setSysReduced(await platform.systemPrefersReducedTransparency());
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    })();
  }, [open]);

  useEffect(() => {
    const t = setInterval(() => setToday(localToday()), 60_000);
    return () => clearInterval(t);
  }, []);

  // Flush pending saves when the window is hidden or closed.
  useEffect(() => {
    const flush = () => {
      state?.session.flush().catch(() => {});
    };
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", flush);
    };
  }, [state]);

  const settings = useMemo(() => (state ? getSettings(state.db) : null), [state, version]);
  const info = useMemo(() => (state ? getWorkspaceInfo(state.db) : null), [state, version]);

  // Apply transparency: native backdrop on Windows 11, simulated wallpaper in the browser preview.
  useEffect(() => {
    if (!settings) return;
    const mode = sysReduced && settings.transparency === "frosted" ? "reduced" : settings.transparency;
    const root = document.documentElement;
    root.dataset.transparency = mode;
    const level = settings.transparencyLevel / 100;
    root.style.setProperty("--shell-alpha", (0.94 - level * 0.42).toFixed(3));
    root.style.setProperty("--sidebar-alpha", (0.9 - level * 0.5).toFixed(3));
    root.style.setProperty("--panel-alpha", (0.97 - level * 0.14).toFixed(3));
    platform.setBackdrop(mode).then(({ supported }) => {
      setBackdropSupported(supported);
      root.dataset.backdrop = mode === "opaque" ? "opaque" : supported ? "native" : platform.kind === "browser" ? "simulated" : "opaque";
    });
  }, [settings, sysReduced]);

  if (error) {
    return (
      <div className="flex h-full items-center justify-center p-8">
        <div className="max-w-lg rounded-xl border border-red-200 bg-white p-6">
          <h1 className="text-lg font-semibold text-bad">Signal could not open its workspace</h1>
          <p className="mt-2 text-sm text-slate">{error}</p>
          <p className="mt-2 text-sm text-slate">Your files have not been changed. Restart Signal; if the problem continues, restore a backup from Settings.</p>
        </div>
      </div>
    );
  }
  if (!state || !settings || !info) {
    return <div className="flex h-full items-center justify-center text-slate">Opening Signal…</div>;
  }

  const value: AppCtx = {
    registry,
    entry: state.entry,
    db: state.db,
    info,
    version,
    today,
    settings,
    actor: actorName(state.db),
    route,
    go: (r) => {
      setRoute(r);
      document.getElementById("main")?.scrollTo({ top: 0 });
    },
    toast,
    switchWorkspace: async (id) => {
      await state.session.flush().catch(() => {});
      const reg = await reloadRegistry();
      const e = reg.find((r) => r.id === id);
      if (e) await open(e);
      setRoute({ page: "overview" });
    },
    reloadRegistry,
    reopen: async () => {
      const reg = await reloadRegistry();
      const e = reg.find((r) => r.id === state.entry.id) ?? reg[0];
      await open(e);
    },
    session: state.session,
    saveError,
    backdropSupported,
    systemReducedTransparency: sysReduced,
  };

  return (
    <Ctx.Provider value={value}>
      {children}
      <div aria-live="polite" className="pointer-events-none fixed bottom-14 right-5 z-50 flex flex-col gap-2">
        {toasts.map((t) => (
          <div
            key={t.id}
            role={t.tone === "error" ? "alert" : "status"}
            className={
              "pointer-events-auto max-w-sm rounded-lg border px-4 py-2.5 text-sm shadow-lg " +
              (t.tone === "error" ? "border-red-200 bg-white text-bad" : "border-line bg-white text-ink")
            }
          >
            {t.text}
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}
