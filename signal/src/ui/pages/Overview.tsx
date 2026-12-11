import { useMemo, useState } from "react";
import { ArrowRight, ChevronRight, Sparkles } from "lucide-react";
import { useApp } from "../state";
import { PageHeader } from "../Shell";
import { Badge, Button, Card, Empty, Modal, SectionHeading, StatusPill, cx, td, th, Table } from "../components/ui";
import { computeOverview, type OverviewRow } from "../../db/portfolio";
import { describeDue, diffDays, fmtDate, fmtLong, fmtShort } from "../../domain/dates";
import { fmtMoney, fmtTotals } from "../../domain/money";
import { buildSnapshot } from "../../report/snapshot";
import { latestApprovedReport } from "../../db/reports";
import { listPurchaseOrders } from "../../db/repo";
import { DecisionReview } from "../components/DecisionReview";
import { CreateReport } from "./Reports";

type Explain = "active" | "attention" | "committed" | null;

export function Overview() {
  const { db, version, today, go, info, entry } = useApp();
  const o = useMemo(() => computeOverview(db, today), [db, version, today]);
  const [explain, setExplain] = useState<Explain>(null);
  const [decision, setDecision] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const changes = useMemo(() => {
    const prev = latestApprovedReport(db);
    if (!prev) return null;
    const ids = o.rows.map((r) => r.project.id);
    const snap = buildSnapshot(o.data, {
      reportId: "live",
      sequence: 0,
      title: "Live",
      periodStart: today,
      periodEnd: today,
      projectIds: ids,
      commentary: { summary: "", nextPeriod: "", projectNotes: {} },
      generatedAt: new Date().toISOString(),
      workspace: { name: "", kind: entry.kind, companyName: "" },
      source: { lastRefreshAt: null, lastRefreshSource: null },
      previous: prev,
    });
    return { prev, items: snap.changes };
  }, [o, db, today, entry.kind]);

  const active = o.rows.filter((r) => r.active);
  const critical = o.openFindings.filter((f) => f.severity !== "info").slice(0, 4);
  const empty = o.rows.length === 0;

  return (
    <div className="pb-10">
      <PageHeader
        kicker={<span className="inline-flex items-center gap-2">{info.name}{entry.kind === "demo" && <Badge tone="amber">Demo</Badge>}</span>}
        title="Project overview"
        subtitle={fmtLong(today)}
        actions={
          <Button variant="primary" onClick={() => setCreating(true)} disabled={empty}>
            Create report
          </Button>
        }
      />

      <div className="px-8">
        {empty ? (
          <Card>
            <Empty
              title="This workspace has no projects yet"
              action={
                <div className="flex justify-center gap-2">
                  <Button variant="primary" onClick={() => go({ page: "import" })}>Import a tracker</Button>
                  <Button onClick={() => go({ page: "projects", tab: "new" })}>Add a project</Button>
                </div>
              }
            >
              Import your existing Excel or CSV tracker, or add projects by hand. Figures on this page are calculated only from this workspace.
            </Empty>
          </Card>
        ) : (
          <>
            <div className="mb-7 flex flex-wrap gap-x-12 gap-y-3" role="group" aria-label="Summary">
              <Metric value={String(o.activeCount)} label={o.activeCount === 1 ? "active project" : "active projects"} onClick={() => setExplain("active")} />
              <Metric value={String(o.attentionCount)} label={o.attentionCount === 1 ? "needs attention" : "need attention"} tone={o.attentionCount ? "warn" : undefined} onClick={() => setExplain("attention")} />
              <Metric value={fmtTotals(o.committed, true)} label="committed" onClick={() => setExplain("committed")} />
            </div>

            <Card className="mb-8 overflow-hidden">
              <Table label="Projects">
                <thead className="border-b border-line">
                  <tr>
                    <th className={th}>Project</th>
                    <th className={th}>Status</th>
                    <th className={th}>Next milestone</th>
                    <th className={cx(th, "text-right")}>Committed expenditure</th>
                  </tr>
                </thead>
                <tbody>
                  {o.rows.map((r) => (
                    <ProjectRow key={r.project.id} r={r} today={today} onOpen={() => go({ page: "project", id: r.project.id })} />
                  ))}
                </tbody>
              </Table>
            </Card>

            <div className="grid grid-cols-1 gap-8 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
              <section aria-labelledby="decisions-h">
                <SectionHeading id="decisions-h">Needs your decision</SectionHeading>
                <Card>
                  {o.decisions.length === 0 ? (
                    <Empty title="No decisions outstanding" />
                  ) : (
                    <ul className="divide-y divide-line">
                      {o.decisions.map((d) => {
                        const overdue = d.requiredBy ? diffDays(today, d.requiredBy) < 0 : false;
                        return (
                          <li key={d.id} className="flex items-center gap-4 px-4 py-3">
                            <div className="min-w-0 flex-1">
                              <p className="truncate font-medium text-ink">{d.title}</p>
                              <p className="truncate text-sm text-slate">
                                {d.projectName} · {d.owner ?? "No owner recorded"}
                              </p>
                              {d.context && <p className="truncate text-xs text-slate">{d.context}{d.requiredBy ? ` on ${fmtShort(d.requiredBy)}` : ""}</p>}
                            </div>
                            <div className="text-right text-sm">
                              <p className={cx("font-medium", overdue ? "text-bad" : "text-ink")}>{describeDue(d.requiredBy, today).replace(/^due /, "Due ")}</p>
                              <p className="text-xs text-slate">{d.requiredBy ? fmtDate(d.requiredBy) : "No date"}</p>
                            </div>
                            <Button size="sm" variant="ghost" className="text-brand" onClick={() => setDecision(d.id)} aria-label={`Review: ${d.title}`}>
                              Review <ArrowRight size={14} aria-hidden />
                            </Button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </Card>
              </section>

              <section aria-labelledby="changes-h">
                <SectionHeading
                  id="changes-h"
                  action={
                    <button type="button" className="text-sm font-medium text-brand hover:underline" onClick={() => go({ page: "findings" })}>
                      All findings ({o.openFindings.length})
                    </button>
                  }
                >
                  Since the last report
                </SectionHeading>
                <Card className="px-4 py-3">
                  {!changes ? (
                    <p className="text-sm text-slate">No report has been approved yet. Changes will be tracked from the first approved report.</p>
                  ) : (
                    <>
                      <p className="mb-2 text-xs text-slate">Compared with {changes.prev.title.replace(/^Weekly management report — /, "")}, approved {fmtShort(changes.prev.approvedAt!.slice(0, 10))}</p>
                      {changes.items.length === 0 ? (
                        <p className="text-sm text-slate">No changes to status, milestones or costs.</p>
                      ) : (
                        <ul className="space-y-1.5 text-sm">
                          {changes.items.slice(0, 6).map((c, i) => (
                            <li key={i} className="flex gap-2">
                              <span className="w-14 shrink-0 font-medium text-ink">{c.project}</span>
                              <span className="text-slate">{c.text}</span>
                            </li>
                          ))}
                          {changes.items.length > 6 && <li className="text-xs text-slate">and {changes.items.length - 6} more in the report preview</li>}
                        </ul>
                      )}
                    </>
                  )}
                  {critical.length > 0 && (
                    <div className="mt-3 border-t border-line pt-3">
                      <p className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-slate">
                        <Sparkles size={13} aria-hidden /> Detected by Signal
                      </p>
                      <ul className="space-y-1 text-sm">
                        {critical.map((f) => (
                          <li key={f.key}>
                            <button type="button" className="text-left text-ink hover:text-brand hover:underline" onClick={() => go({ page: "findings", focus: f.key })}>
                              {f.title}
                            </button>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </Card>
              </section>
            </div>
          </>
        )}
      </div>

      <ExplainModal which={explain} rows={o.rows} active={active} onClose={() => setExplain(null)} onOpen={(id) => { setExplain(null); go({ page: "project", id }); }} committed={o.committed} />
      {decision && <DecisionReview id={decision} onClose={() => setDecision(null)} />}
      {creating && <CreateReport onClose={() => setCreating(false)} />}
    </div>
  );
}

function Metric({ value, label, onClick, tone }: { value: string; label: string; onClick: () => void; tone?: "warn" }) {
  return (
    <button type="button" onClick={onClick} className="group text-left" title="Show the records behind this figure">
      <span className={cx("tnum text-[28px] font-semibold tracking-tight", tone === "warn" ? "text-warn" : "text-ink")}>{value}</span>{" "}
      <span className="text-base text-slate group-hover:text-ink group-hover:underline">{label}</span>
    </button>
  );
}

function ProjectRow({ r, today, onOpen }: { r: OverviewRow; today: string; onOpen: () => void }) {
  const p = r.project;
  const m = r.nextMilestone;
  const slip = m?.baselineDate && m.forecastDate ? diffDays(m.baselineDate, m.forecastDate) : 0;
  const detected = r.attention.filter((a) => a.source === "detected");
  return (
    <tr className="cursor-pointer border-b border-line last:border-0 hover:bg-slate-50/70" onClick={onOpen}>
      <td className={td}>
        <button type="button" onClick={(e) => { e.stopPropagation(); onOpen(); }} className="text-left font-semibold text-ink hover:text-brand">
          {p.name}
        </button>
        <div className="text-sm text-slate">{p.description ?? p.customer ?? p.reference}</div>
      </td>
      <td className={td}>
        <StatusPill status={p.status} />
        {detected.length > 0 && <div className="mt-1 text-xs text-bad" title="Detected automatically from the records — separate from the recorded status">Signal: {detected.map((d) => d.label).join("; ")}</div>}
        {!r.active && <div className="mt-1 text-xs text-slate">Not counted as active</div>}
      </td>
      <td className={td}>
        {m ? (
          <>
            <div className="tnum font-medium text-ink">
              {fmtShort(m.forecastDate)}
              {slip > 0 && <span className="ml-2 text-xs font-medium text-warn">+{slip} days</span>}
            </div>
            <div className="text-sm text-slate">{m.name}{m.forecastDate! < today && <span className="text-bad"> · past due</span>}</div>
          </>
        ) : (
          <span className="text-sm text-slate">No upcoming milestone</span>
        )}
      </td>
      <td className={cx(td, "tnum text-right font-medium text-ink")}>
        {r.finance ? fmtMoney(r.finance.committedMinor, p.currency) : "—"}
        <ChevronRight size={15} className="ml-2 inline text-slate/60" aria-hidden />
      </td>
    </tr>
  );
}

function ExplainModal({ which, rows, active, onClose, onOpen, committed }: { which: Explain; rows: OverviewRow[]; active: OverviewRow[]; onClose: () => void; onOpen: (id: string) => void; committed: Record<string, number> }) {
  const { db, settings } = useApp();
  if (!which) return null;
  const title = which === "active" ? "Active projects" : which === "attention" ? "Projects needing attention" : "Committed expenditure";
  return (
    <Modal open onClose={onClose} title={title} wide>
      {which === "active" && (
        <>
          <p className="mb-3 text-sm text-slate">A project is active when it is not archived and its recorded status is On track, At risk or Delayed. On hold and Completed projects are not counted.</p>
          <ul className="divide-y divide-line text-sm">
            {rows.map((r) => (
              <li key={r.project.id} className="flex items-center justify-between py-2">
                <button className="font-medium hover:text-brand" onClick={() => onOpen(r.project.id)}>{r.project.name}</button>
                <span className="flex items-center gap-3"><StatusPill status={r.project.status} />{r.active ? "Counted" : <span className="text-slate">Not counted</span>}</span>
              </li>
            ))}
          </ul>
        </>
      )}
      {which === "attention" && (
        <>
          <p className="mb-3 text-sm text-slate">An active project needs attention when its recorded status is At risk or Delayed, or when Signal detects a forecast overspend or a milestone slip of {settings.thresholds.criticalSlipDays} days or more.</p>
          <ul className="divide-y divide-line text-sm">
            {rows.filter((r) => r.attention.length).map((r) => (
              <li key={r.project.id} className="py-2">
                <button className="font-medium hover:text-brand" onClick={() => onOpen(r.project.id)}>{r.project.name}</button>
                <ul className="mt-1 space-y-0.5">
                  {r.attention.map((a, i) => (
                    <li key={i} className="flex items-center gap-2 text-slate">
                      <Badge tone={a.source === "detected" ? "red" : "neutral"}>{a.source === "detected" ? "Detected by Signal" : "Recorded status"}</Badge>
                      {a.label}
                    </li>
                  ))}
                </ul>
              </li>
            ))}
            {rows.every((r) => !r.attention.length) && <li className="py-2 text-slate">No projects need attention.</li>}
          </ul>
        </>
      )}
      {which === "committed" && (
        <>
          <p className="mb-3 text-sm text-slate">Total value of approved purchase orders on active projects, including amounts already invoiced. Draft and cancelled orders are excluded. Different currencies are shown separately.</p>
          {active.map((r) => {
            const pos = listPurchaseOrders(db, r.project.id).filter((p) => p.status === "Approved" && p.currency === r.project.currency);
            return (
              <div key={r.project.id} className="mb-3">
                <div className="flex justify-between border-b border-line pb-1 text-sm font-semibold">
                  <button className="hover:text-brand" onClick={() => onOpen(r.project.id)}>{r.project.name}</button>
                  <span className="tnum">{fmtMoney(r.finance?.committedMinor ?? 0, r.project.currency)}</span>
                </div>
                <ul className="text-sm text-slate">
                  {pos.map((p) => (
                    <li key={p.id} className="flex justify-between py-0.5">
                      <span>{p.poNumber} · {p.supplier ?? "Supplier not recorded"}</span>
                      <span className="tnum">{fmtMoney(p.valueMinor, p.currency)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
          <div className="flex justify-between border-t border-line pt-2 text-sm font-semibold"><span>Total</span><span className="tnum">{fmtTotals(committed)}</span></div>
        </>
      )}
    </Modal>
  );
}
