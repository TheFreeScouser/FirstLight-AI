import { useEffect, useMemo, useState } from "react";
import { Download, Plus, Search } from "lucide-react";
import { useApp } from "../state";
import { PageHeader } from "../Shell";
import { Button, Card, Empty, StatusPill, Table, cx, inputCls, td, th } from "../components/ui";
import { computeOverview } from "../../db/portfolio";
import { fmtMoney } from "../../domain/money";
import { fmtShort, fmtRelativeTimestamp } from "../../domain/dates";
import { PROJECT_STATUSES, type ProjectStatus } from "../../domain/types";
import { useEditor } from "../components/editors";
import { toCsv } from "../../import/xlsxWriter";
import { platform } from "../../platform";
import { listProjects } from "../../db/repo";

export function Projects() {
  const { db, version, today, go, route, toast, entry } = useApp();
  const o = useMemo(() => computeOverview(db, today), [db, version, today]);
  const [q, setQ] = useState("");
  const [status, setStatus] = useState<ProjectStatus | "all" | "attention">("all");
  const [archived, setArchived] = useState(false);
  const editor = useEditor((type, id) => type === "project" && go({ page: "project", id }));

  useEffect(() => {
    if (route.tab === "new") editor.openNew("project", null);
  }, [route.tab]); // eslint-disable-line react-hooks/exhaustive-deps

  const all = useMemo(() => listProjects(db), [db, version]);
  const rowsById = new Map(o.rows.map((r) => [r.project.id, r]));
  const visible = all.filter((p) => {
    if (!archived && p.archivedAt) return false;
    if (archived && !p.archivedAt) return false;
    if (status === "attention" && !(rowsById.get(p.id)?.attention.length)) return false;
    if (status !== "all" && status !== "attention" && p.status !== status) return false;
    const s = q.trim().toLowerCase();
    return !s || [p.name, p.reference, p.customer, p.manager, p.description].some((v) => v?.toLowerCase().includes(s));
  });

  const exportCsv = async () => {
    const rows = [
      ["Reference", "Project", "Description", "Customer", "Project manager", "Engineering lead", "Status", "Completion %", "Currency", "Approved budget", "Committed", "Forecast final cost", "Start", "Planned finish", "Forecast finish", "Last update"],
      ...visible.map((p) => {
        const f = rowsById.get(p.id)?.finance;
        return [
          p.reference, p.name, p.description, p.customer, p.manager, p.engineeringLead, p.status, p.completionPct, p.currency,
          p.approvedBudgetMinor === null ? null : p.approvedBudgetMinor / 100, f ? f.committedMinor / 100 : null, f ? f.forecastFinalCostMinor / 100 : null,
          p.startDate, p.plannedFinish, p.forecastFinish, p.lastUpdateAt?.slice(0, 10) ?? null,
        ];
      }),
    ];
    const where = await platform.saveFile(new TextEncoder().encode("﻿" + toCsv(rows)), `Signal projects - ${entry.name} - ${today}.csv`, "csv");
    if (where) toast(`Exported ${visible.length} projects`);
  };

  return (
    <div className="pb-10">
      <PageHeader
        title="Projects"
        subtitle={`${o.activeCount} active · ${all.filter((p) => p.archivedAt).length} archived`}
        actions={
          <>
            <Button onClick={exportCsv} disabled={!visible.length}>
              <Download size={15} aria-hidden /> Export CSV
            </Button>
            <Button variant="primary" onClick={() => editor.openNew("project", null)}>
              <Plus size={15} aria-hidden /> New project
            </Button>
          </>
        }
      />
      <div className="px-8">
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <label className="relative">
            <span className="sr-only">Search projects</span>
            <Search size={15} className="absolute left-3 top-2.5 text-slate" aria-hidden />
            <input className={cx(inputCls, "w-72 pl-9")} placeholder="Search name, reference, customer or manager" value={q} onChange={(e) => setQ(e.target.value)} />
          </label>
          <label className="text-sm">
            <span className="sr-only">Filter by status</span>
            <select className={cx(inputCls, "w-48")} value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
              <option value="all">All statuses</option>
              <option value="attention">Needs attention</option>
              {PROJECT_STATUSES.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-2 text-sm text-slate">
            <input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} /> Show archived only
          </label>
        </div>
        <Card className="overflow-hidden">
          {visible.length === 0 ? (
            <Empty title={all.length ? "No projects match" : "No projects yet"} action={!all.length && <Button variant="primary" onClick={() => go({ page: "import" })}>Import a tracker</Button>}>
              {all.length ? "Try a different search or filter." : "Add a project or import an existing tracker."}
            </Empty>
          ) : (
            <Table label="Projects">
              <thead className="border-b border-line">
                <tr>
                  <th className={th}>Project</th>
                  <th className={th}>Status</th>
                  <th className={th}>Manager</th>
                  <th className={th}>Next milestone</th>
                  <th className={cx(th, "text-right")}>Budget</th>
                  <th className={cx(th, "text-right")}>Committed</th>
                  <th className={th}>Last update</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((p) => {
                  const r = rowsById.get(p.id);
                  return (
                    <tr key={p.id} className="cursor-pointer border-b border-line last:border-0 hover:bg-slate-50/70" onClick={() => go({ page: "project", id: p.id })}>
                      <td className={td}>
                        <button type="button" className="text-left font-semibold hover:text-brand" onClick={(e) => { e.stopPropagation(); go({ page: "project", id: p.id }); }}>{p.name}</button>
                        <div className="text-xs text-slate">{p.reference}{p.customer ? ` · ${p.customer}` : ""}</div>
                      </td>
                      <td className={td}><StatusPill status={p.status} />{p.archivedAt && <div className="mt-1 text-xs text-slate">Archived</div>}</td>
                      <td className={cx(td, "text-sm")}>{p.manager ?? <span className="text-slate">Not recorded</span>}</td>
                      <td className={cx(td, "text-sm")}>{r?.nextMilestone ? `${fmtShort(r.nextMilestone.forecastDate)} · ${r.nextMilestone.name}` : <span className="text-slate">—</span>}</td>
                      <td className={cx(td, "tnum text-right text-sm")}>{fmtMoney(p.approvedBudgetMinor, p.currency)}</td>
                      <td className={cx(td, "tnum text-right text-sm font-medium")}>{r?.finance ? fmtMoney(r.finance.committedMinor, p.currency) : "—"}</td>
                      <td className={cx(td, "text-sm text-slate")}>{fmtRelativeTimestamp(p.lastUpdateAt, today)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </Table>
          )}
        </Card>
      </div>
      {editor.element}
    </div>
  );
}
