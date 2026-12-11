import { useMemo, useState, type ReactNode } from "react";
import { BarChart3, ChevronsUpDown, FileText, FolderKanban, LayoutGrid, ListChecks, Settings, Upload, AlertTriangle } from "lucide-react";
import { useApp, type Page } from "./state";
import { cx, Badge } from "./components/ui";
import { fmtRelativeTimestamp } from "../domain/dates";
import { computeOverview } from "../db/portfolio";
import { platform } from "../platform";

const PRIMARY: { page: Page; label: string; icon: typeof LayoutGrid; match: Page[] }[] = [
  { page: "overview", label: "Overview", icon: LayoutGrid, match: ["overview", "findings"] },
  { page: "projects", label: "Projects", icon: FolderKanban, match: ["projects", "project"] },
  { page: "actions", label: "Actions", icon: ListChecks, match: ["actions"] },
  { page: "reports", label: "Reports", icon: FileText, match: ["reports", "report"] },
];
const SECONDARY: { page: Page; label: string; icon: typeof LayoutGrid }[] = [
  { page: "import", label: "Import data", icon: Upload },
  { page: "settings", label: "Settings", icon: Settings },
];

function NavButton({ active, onClick, icon: Icon, children }: { active: boolean; onClick: () => void; icon: typeof LayoutGrid; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      className={cx(
        "flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors",
        active ? "bg-brand text-white shadow-sm" : "text-slate hover:bg-slate-900/5 hover:text-ink",
      )}
    >
      <Icon size={17} strokeWidth={1.9} aria-hidden />
      {children}
    </button>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const { route, go, settings, entry, registry, switchWorkspace, info, today, db, version, saveError } = useApp();
  const [menu, setMenu] = useState(false);
  const overview = useMemo(() => computeOverview(db, today), [db, version, today]);
  const initials = (settings.userName || "Signal user").split(/\s+/).map((p) => p[0]).slice(0, 2).join("").toUpperCase();

  return (
    <div className="flex h-full flex-col">
      {platform.kind === "browser" && (
        <div className="bg-slate-900 px-4 py-1 text-center text-xs text-white/90" role="note">
          Browser preview — data is stored only in this browser, and the frosted backdrop is simulated. Use the Windows desktop build for real workspaces.
        </div>
      )}
      <div className="flex min-h-0 flex-1">
        <aside className="glass-sidebar flex w-60 shrink-0 flex-col border-r border-white/60 px-3 py-5" aria-label="Main navigation">
          <div className="px-3 pb-6">
            <div className="flex items-center gap-2">
              <BarChart3 size={20} className="text-brand" aria-hidden />
              <span className="text-xl font-semibold tracking-tight text-ink">Signal</span>
            </div>
            <div className="mt-0.5 pl-7 text-xs text-slate">by FirstLight AI</div>
          </div>
          <nav className="flex flex-col gap-1">
            {PRIMARY.map((n) => (
              <NavButton key={n.page} active={n.match.includes(route.page)} onClick={() => go({ page: n.page })} icon={n.icon}>
                {n.label}
              </NavButton>
            ))}
          </nav>
          <div className="mt-auto flex flex-col gap-1 border-t border-slate-900/5 pt-3">
            {SECONDARY.map((n) => (
              <NavButton key={n.page} active={route.page === n.page} onClick={() => go({ page: n.page })} icon={n.icon}>
                {n.label}
              </NavButton>
            ))}
            <div className="relative mt-2">
              <button
                type="button"
                onClick={() => setMenu((m) => !m)}
                aria-expanded={menu}
                aria-haspopup="menu"
                className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-slate-900/5"
              >
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand/10 text-xs font-semibold text-brand">{initials}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-ink">{settings.userName || "Set up your profile"}</span>
                  <span className="block truncate text-xs text-slate">{entry.name}</span>
                </span>
                <ChevronsUpDown size={15} className="text-slate" aria-hidden />
              </button>
              {menu && (
                <div role="menu" className="absolute bottom-12 left-0 z-40 w-64 rounded-xl border border-line bg-white p-1.5 shadow-xl">
                  <p className="px-2.5 py-1.5 text-xs font-medium text-slate">Workspaces</p>
                  {registry.map((w) => (
                    <button
                      key={w.id}
                      role="menuitemradio"
                      aria-checked={w.id === entry.id}
                      type="button"
                      onClick={() => {
                        setMenu(false);
                        if (w.id !== entry.id) switchWorkspace(w.id);
                      }}
                      className={cx("flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-sm hover:bg-slate-50", w.id === entry.id && "font-semibold")}
                    >
                      <span className="truncate">{w.name}</span>
                      <Badge tone={w.kind === "demo" ? "amber" : "blue"}>{w.kind === "demo" ? "Demo" : "Customer"}</Badge>
                    </button>
                  ))}
                  <div className="my-1 border-t border-line" />
                  <button role="menuitem" type="button" className="w-full rounded-lg px-2.5 py-2 text-left text-sm text-brand hover:bg-slate-50" onClick={() => { setMenu(false); go({ page: "settings", tab: "workspaces" }); }}>
                    Manage workspaces…
                  </button>
                  <button role="menuitem" type="button" className="w-full rounded-lg px-2.5 py-2 text-left text-sm hover:bg-slate-50" onClick={() => { setMenu(false); go({ page: "settings", tab: "profile" }); }}>
                    Profile and company
                  </button>
                </div>
              )}
            </div>
          </div>
        </aside>

        <div className="glass-shell flex min-w-0 flex-1 flex-col">
          <main id="main" className="scroll-thin min-h-0 flex-1 overflow-y-auto" tabIndex={-1}>
            {children}
          </main>
          <footer className="flex flex-wrap items-center gap-x-5 gap-y-1 border-t border-slate-900/5 px-8 py-2.5 text-xs text-slate" aria-label="Data status">
            <span>
              Source: <span className="text-ink">{info.lastRefreshSource ?? "No data imported yet"}</span>
            </span>
            <span title="Time of the last confirmed import or data refresh. Opening Signal does not count as a refresh.">
              Last successful refresh: <span className="text-ink">{fmtRelativeTimestamp(info.lastRefreshAt, today)}</span>
            </span>
            {overview.dataQualityCount > 0 ? (
              <button type="button" onClick={() => go({ page: "findings", tab: "data-quality" })} className="inline-flex items-center gap-1.5 text-warn hover:underline">
                <AlertTriangle size={13} aria-hidden />
                {overview.dataQualityCount} record{overview.dataQualityCount === 1 ? " needs" : "s need"} updating · Review
              </button>
            ) : (
              <span className="text-ok">No outstanding data-quality warnings</span>
            )}
            {saveError && (
              <span role="alert" className="ml-auto text-bad">
                Not saved: {saveError}. Your changes are kept in memory and will be retried.
              </span>
            )}
          </footer>
        </div>
      </div>
    </div>
  );
}

export function PageHeader({ title, subtitle, actions, kicker }: { title: string; subtitle?: ReactNode; actions?: ReactNode; kicker?: ReactNode }) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-4 px-8 pb-6 pt-7">
      <div className="min-w-0">
        {kicker && <div className="mb-1 text-xs font-medium text-slate">{kicker}</div>}
        <h1 className="text-[26px] font-semibold tracking-tight text-ink">{title}</h1>
        {subtitle && <div className="mt-1 text-sm text-slate">{subtitle}</div>}
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </header>
  );
}
