import { useMemo, useState, type ReactNode } from "react";
import { Bar, BarChart, CartesianGrid, LabelList, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Archive, ArchiveRestore, ChevronLeft, Copy, History, Pencil, Plus, RefreshCw, Trash2 } from "lucide-react";
import { useApp } from "../state";
import { PageHeader } from "../Shell";
import { Badge, Button, Card, Confirm, Empty, Field, Pill, StatusPill, Table, Tabs, cx, inputCls, td, th } from "../components/ui";
import {
  deleteRecord,
  duplicateProject,
  getProvenance,
  getRecord,
  listActions,
  listActivity,
  listActuals,
  listBudgetRevisions,
  listDateChanges,
  listDecisions,
  listForecasts,
  listMilestones,
  listPurchaseOrders,
  listRisks,
  updateRecord,
  FIELD_LABELS,
  type EntityType,
} from "../../db/repo";
import { computeOverview } from "../../db/portfolio";
import { describeDue, diffDays, fmtDate, fmtRelativeTimestamp, fmtShort, fmtTimestamp } from "../../domain/dates";
import { fmtMoney, fmtMoneyCompact } from "../../domain/money";
import { riskBand, riskScore } from "../../domain/risk";
import { computeProjectFinance } from "../../domain/finance";
import { ACTION_STATUSES, type Action, type Milestone, type Project } from "../../domain/types";
import { useEditor } from "../components/editors";
import { DecisionReview } from "../components/DecisionReview";
import { FindingCard } from "./Findings";

type Tab = "summary" | "milestones" | "budget" | "actions" | "decisions" | "risks" | "activity";

export function ProjectDetail({ id }: { id: string }) {
  const { db, version, today, go, route, actor, toast } = useApp();
  const [tab, setTab] = useState<Tab>((route.tab as Tab) ?? "summary");
  const [confirm, setConfirm] = useState<"delete" | null>(null);
  const [typed, setTyped] = useState("");
  const editor = useEditor();
  const p = getRecord<Project>(db, "project", id);
  const o = useMemo(() => computeOverview(db, today), [db, version, today]);
  if (!p) {
    return (
      <div className="p-8">
        <Empty title="This project no longer exists" action={<Button onClick={() => go({ page: "projects" })}>Back to projects</Button>} />
      </div>
    );
  }
  const row = o.rows.find((r) => r.project.id === id);
  const findings = o.openFindings.filter((x) => x.projectId === id);
  const counts = {
    milestones: listMilestones(db, id).length,
    actions: listActions(db, id).filter((a) => a.status === "Open" || a.status === "In progress").length,
    decisions: listDecisions(db, id).filter((d) => d.status === "Open").length,
    risks: listRisks(db, id).filter((r) => r.status === "Open").length,
  };
  const ctx = { actor, origin: "manual" as const };

  return (
    <div className="pb-10">
      <div className="px-8 pt-5">
        <button type="button" onClick={() => go({ page: "projects" })} className="inline-flex items-center gap-1 text-sm text-slate hover:text-ink">
          <ChevronLeft size={15} aria-hidden /> Projects
        </button>
      </div>
      <PageHeader
        kicker={`${p.reference}${p.customer ? ` · ${p.customer}` : ""}`}
        title={p.name}
        subtitle={
          <span className="flex flex-wrap items-center gap-3">
            <StatusPill status={p.status} />
            {p.archivedAt && <Badge>Archived {fmtShort(p.archivedAt.slice(0, 10))}</Badge>}
            <span>{p.description}</span>
            <span>Last update {fmtRelativeTimestamp(p.lastUpdateAt, today)}</span>
          </span>
        }
        actions={
          <>
            <Button size="sm" onClick={() => { updateRecord(db, "project", id, { lastUpdateAt: new Date().toISOString() }, ctx); toast("Update recorded — the project is marked as current"); }} title="Confirm that the project's status, dates and costs are current">
              <RefreshCw size={14} aria-hidden /> Confirm current
            </Button>
            <Button size="sm" onClick={() => editor.openEdit("project", p as unknown as Record<string, unknown> & { id: string })}>
              <Pencil size={14} aria-hidden /> Edit
            </Button>
            <Button size="sm" onClick={() => { const nid = duplicateProject(db, id, actor); toast("Project duplicated with new IDs"); go({ page: "project", id: nid }); }}>
              <Copy size={14} aria-hidden /> Duplicate
            </Button>
            <Button size="sm" onClick={() => { updateRecord(db, "project", id, { archivedAt: p.archivedAt ? null : new Date().toISOString() }, ctx); toast(p.archivedAt ? "Project restored" : "Project archived"); }}>
              {p.archivedAt ? <ArchiveRestore size={14} aria-hidden /> : <Archive size={14} aria-hidden />} {p.archivedAt ? "Restore" : "Archive"}
            </Button>
            <Button size="sm" variant="danger" onClick={() => { setTyped(""); setConfirm("delete"); }} aria-label="Delete project">
              <Trash2 size={14} aria-hidden />
            </Button>
          </>
        }
      />
      <div className="px-8">
        <Tabs<Tab>
          label="Project views"
          value={tab}
          onChange={setTab}
          tabs={[
            { id: "summary", label: "Summary" },
            { id: "milestones", label: "Milestones", count: counts.milestones },
            { id: "budget", label: "Budget" },
            { id: "actions", label: "Actions", count: counts.actions },
            { id: "decisions", label: "Decisions", count: counts.decisions },
            { id: "risks", label: "Risks", count: counts.risks },
            { id: "activity", label: "Activity" },
          ]}
        />
        <div className="pt-6">
          {tab === "summary" && <Summary p={p} attention={row?.attention ?? []} findings={findings} />}
          {tab === "milestones" && <Milestones projectId={id} editor={editor} />}
          {tab === "budget" && <Budget p={p} editor={editor} />}
          {tab === "actions" && <ActionsList projectId={id} editor={editor} />}
          {tab === "decisions" && <Decisions projectId={id} editor={editor} />}
          {tab === "risks" && <Risks projectId={id} editor={editor} />}
          {tab === "activity" && <Activity projectId={id} />}
        </div>
      </div>
      {editor.element}
      <Confirm
        open={confirm === "delete"}
        title={`Delete ${p.name}?`}
        confirmLabel="Delete permanently"
        danger
        busy={typed.trim().toUpperCase() !== p.reference.toUpperCase()}
        onCancel={() => setConfirm(null)}
        onConfirm={() => {
          deleteRecord(db, "project", id, ctx);
          setConfirm(null);
          toast(`${p.name} deleted`);
          go({ page: "projects" });
        }}
      >
        <p>This permanently removes the project and its milestones, actions, decisions, risks, orders, invoices and forecasts. Approved reports keep their snapshot. Consider archiving instead.</p>
        <Field label={`Type the reference ${p.reference} to confirm`} className="mt-4">
          {(fid) => <input id={fid} className={inputCls} value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />}
        </Field>
      </Confirm>
    </div>
  );
}

type Editor = ReturnType<typeof useEditor>;

function Summary({ p, attention, findings }: { p: Project; attention: { source: string; label: string }[]; findings: ReturnType<typeof computeOverview>["openFindings"] }) {
  const { db, version } = useApp();
  const prov = useMemo(() => getProvenance(db, "project", p.id), [db, version, p.id]);
  const item = (label: string, value: ReactNode) => (
    <div>
      <dt className="text-xs text-slate">{label}</dt>
      <dd className="mt-0.5 text-sm text-ink">{value ?? <span className="text-slate">Not recorded</span>}</dd>
    </div>
  );
  return (
    <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <div className="space-y-6">
        <Card className="p-5">
          <dl className="grid grid-cols-2 gap-x-6 gap-y-4 md:grid-cols-3">
            {item("Project manager", p.manager)}
            {item("Engineering lead", p.engineeringLead)}
            {item("Customer", p.customer)}
            {item("Start", p.startDate ? fmtDate(p.startDate) : null)}
            {item("Planned finish", p.plannedFinish ? fmtDate(p.plannedFinish) : null)}
            {item(
              "Forecast finish",
              p.forecastFinish ? (
                <>
                  {fmtDate(p.forecastFinish)}
                  {p.plannedFinish && diffDays(p.plannedFinish, p.forecastFinish) > 0 && <span className="ml-1 text-warn">(+{diffDays(p.plannedFinish, p.forecastFinish)} days)</span>}
                </>
              ) : null,
            )}
            {item("Approved budget", fmtMoney(p.approvedBudgetMinor, p.currency))}
            {item("Completion", p.completionPct === null ? null : `${p.completionPct}%`)}
            {item("Reporting", p.reportingFrequency)}
          </dl>
          {p.notes && <p className="mt-4 border-t border-line pt-3 text-sm text-slate">{p.notes}</p>}
        </Card>
        <section>
          <h2 className="mb-2 text-[15px] font-semibold">Findings</h2>
          {findings.length === 0 ? <Card className="p-4 text-sm text-slate">Nothing detected for this project.</Card> : <div className="space-y-3">{findings.map((f) => <FindingCard key={f.key} f={f} />)}</div>}
        </section>
      </div>
      <div className="space-y-6">
        <Card className="p-5">
          <h2 className="mb-2 text-sm font-semibold">Attention</h2>
          {attention.length === 0 ? (
            <p className="text-sm text-slate">Not on the attention list.</p>
          ) : (
            <ul className="space-y-1.5 text-sm">
              {attention.map((a, i) => (
                <li key={i} className="flex items-center gap-2">
                  <Badge tone={a.source === "detected" ? "red" : "neutral"}>{a.source === "detected" ? "Detected by Signal" : "Recorded status"}</Badge>
                  {a.label}
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card className="p-5">
          <h2 className="mb-1 text-sm font-semibold">Where these figures came from</h2>
          <p className="mb-3 text-xs text-slate">Origin and time of each project field's current value.</p>
          <ul className="space-y-1 text-sm">
            {prov
              .filter((x) => x.field !== "lastUpdateAt" && x.field !== "archivedAt")
              .map((x) => (
                <li key={x.field} className="flex justify-between gap-3">
                  <span className="text-slate">{FIELD_LABELS[x.field] ?? x.field}</span>
                  <span className="text-right">
                    {x.origin === "import" ? `${x.sourceFile} › ${x.sourceSheet} row ${x.sourceRow}` : x.origin === "manual" ? "Edited in Signal" : x.origin === "seed" ? "Demo data" : "Restored by rollback"}
                    <span className="text-slate"> · {fmtTimestamp(x.updatedAt)}</span>
                    {x.reviewStatus === "pending" && <span className="ml-1 text-warn">· cached formula, needs review</span>}
                  </span>
                </li>
              ))}
          </ul>
        </Card>
      </div>
    </div>
  );
}

function Milestones({ projectId, editor }: { projectId: string; editor: Editor }) {
  const { db, version, today } = useApp();
  const [history, setHistory] = useState<string | null>(null);
  const ms = useMemo(() => listMilestones(db, projectId), [db, version, projectId]);
  return (
    <>
      <div className="mb-3 flex justify-end">
        <Button size="sm" variant="primary" onClick={() => editor.openNew("milestone", projectId, { sortOrder: ms.length + 1 })}>
          <Plus size={14} aria-hidden /> Add milestone
        </Button>
      </div>
      <Card className="overflow-hidden">
        {ms.length === 0 ? (
          <Empty title="No milestones yet" />
        ) : (
          <Table label="Milestones">
            <thead className="border-b border-line">
              <tr>
                <th className={th}>Milestone</th>
                <th className={th}>Baseline</th>
                <th className={th}>Forecast</th>
                <th className={th}>Actual</th>
                <th className={th}>Slip (calendar days)</th>
                <th className={th}>Status</th>
                <th className={th}><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {ms.map((m) => {
                const end = m.actualDate ?? m.forecastDate;
                const slip = m.baselineDate && end ? diffDays(m.baselineDate, end) : null;
                const changes = history === m.id ? listDateChanges(db, m.id) : [];
                return [
                  <tr key={m.id} className="border-b border-line last:border-0">
                    <td className={td}>
                      <div className="font-medium">{m.name}</div>
                      <div className="text-xs text-slate">{m.owner ?? "No owner"}</div>
                    </td>
                    <td className={cx(td, "tnum text-sm")}>{fmtDate(m.baselineDate)}</td>
                    <td className={cx(td, "tnum text-sm")}>
                      {fmtDate(m.forecastDate)}
                      {!m.actualDate && m.forecastDate && m.forecastDate < today && <div className="text-xs text-bad">Past forecast date</div>}
                    </td>
                    <td className={cx(td, "tnum text-sm")}>{fmtDate(m.actualDate)}</td>
                    <td className={cx(td, "tnum text-sm")}>
                      {slip === null ? <span className="text-slate">Unknown</span> : slip > 0 ? <span className="font-medium text-warn">+{slip}</span> : slip < 0 ? <span className="text-ok">{slip}</span> : "0"}
                    </td>
                    <td className={td}>
                      <Pill tone={m.status === "Complete" ? "green" : m.status === "Cancelled" ? "neutral" : slip && slip > 0 ? "amber" : "blue"}>{m.status}</Pill>
                    </td>
                    <td className={cx(td, "whitespace-nowrap text-right")}>
                      <Button size="sm" variant="ghost" onClick={() => setHistory(history === m.id ? null : m.id)} aria-expanded={history === m.id} aria-label={`Date history for ${m.name}`}>
                        <History size={14} aria-hidden />
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => editor.openEdit("milestone", m as unknown as Record<string, unknown> & { id: string })}>
                        Edit
                      </Button>
                    </td>
                  </tr>,
                  history === m.id && (
                    <tr key={m.id + "h"} className="border-b border-line bg-slate-50/60">
                      <td colSpan={7} className="px-4 py-3">
                        <p className="mb-1 text-xs font-medium text-slate">Date history (newest first)</p>
                        <ul className="space-y-0.5 text-sm">
                          {changes.map((c) => (
                            <li key={c.id}>
                              <span className="text-slate">{fmtTimestamp(c.changedAt)} · {c.changedBy} ({c.changeSource}):</span> {c.field} date {c.oldDate ? fmtDate(c.oldDate) : "not set"} → {c.newDate ? fmtDate(c.newDate) : "cleared"}
                              {c.reason ? ` — ${c.reason}` : ""}
                            </li>
                          ))}
                        </ul>
                      </td>
                    </tr>
                  ),
                ];
              })}
            </tbody>
          </Table>
        )}
      </Card>
    </>
  );
}

function Budget({ p, editor }: { p: Project; editor: Editor }) {
  const { db } = useApp();
  const pos = listPurchaseOrders(db, p.id);
  const invs = listActuals(db, p.id);
  const fcs = listForecasts(db, p.id);
  const revisions = listBudgetRevisions(db, p.id);
  const f = computeProjectFinance(p, pos, invs, fcs);
  const posById = new Map(pos.map((x) => [x.id, x]));
  const exceptionsFor = (id: string) => f.exceptions.filter((e) => e.entityId === id);
  const data = [
    { name: "Approved budget", value: (f.approvedBudgetMinor ?? 0) / 100 },
    { name: "Committed", value: f.committedMinor / 100 },
    { name: "Actual", value: f.actualMinor / 100 },
    { name: "Forecast final cost", value: f.forecastFinalCostMinor / 100 },
  ];
  const stat = (label: string, value: string, tone?: "bad") => (
    <div>
      <div className="text-xs text-slate">{label}</div>
      <div className={cx("tnum text-lg font-semibold", tone === "bad" ? "text-bad" : "text-ink")}>{value}</div>
    </div>
  );
  return (
    <div className="space-y-6">
      <Card className="p-5">
        <div className="grid grid-cols-2 gap-4 md:grid-cols-4 xl:grid-cols-7">
          {stat("Approved budget", fmtMoney(f.approvedBudgetMinor, p.currency))}
          {stat("Committed", fmtMoney(f.committedMinor, p.currency))}
          {stat("Actual", fmtMoney(f.actualMinor, p.currency))}
          {stat("Outstanding commitments", fmtMoney(f.outstandingMinor, p.currency))}
          {stat("Uncommitted forecast", fmtMoney(f.uncommittedForecastMinor, p.currency))}
          {stat("Forecast final cost", fmtMoney(f.forecastFinalCostMinor, p.currency))}
          {stat(f.varianceMinor !== null && f.varianceMinor < 0 ? "Forecast overspend" : "Forecast variance", f.varianceMinor === null ? "Not recorded" : fmtMoney(f.varianceMinor, p.currency), f.varianceMinor !== null && f.varianceMinor < 0 ? "bad" : undefined)}
        </div>
        <p className="mt-3 text-xs text-slate">
          Forecast final cost = actual + outstanding commitments + uncommitted forecast. Variance = budget − forecast final cost (negative is an overspend).
        </p>
        {f.approvedBudgetMinor !== null && (
          <figure className="mt-4" aria-label="Budget compared with committed, actual and forecast final cost">
            <div className="h-44">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data} layout="vertical" margin={{ left: 10, right: 70, top: 4, bottom: 4 }} barCategoryGap={8}>
                  <CartesianGrid horizontal={false} stroke="#EEF2F7" />
                  <XAxis type="number" tickFormatter={(v: number) => fmtMoneyCompact(v * 100, p.currency)} tick={{ fontSize: 11, fill: "#64748B" }} axisLine={false} tickLine={false} />
                  <YAxis type="category" dataKey="name" width={130} tick={{ fontSize: 12, fill: "#111827" }} axisLine={false} tickLine={false} />
                  <Tooltip isAnimationActive={false} cursor={{ fill: "rgba(37,99,235,0.06)" }} formatter={(v) => [fmtMoney(Math.round(Number(v) * 100), p.currency), ""]} separator="" />
                  <ReferenceLine x={(f.approvedBudgetMinor ?? 0) / 100} stroke="#64748B" strokeDasharray="3 3" />
                  <Bar dataKey="value" fill="#2563EB" radius={[0, 4, 4, 0]} barSize={14} isAnimationActive={false}>
                    <LabelList dataKey="value" position="right" formatter={(v) => fmtMoney(Math.round(Number(v) * 100), p.currency)} style={{ fontSize: 11, fill: "#111827" }} />
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
            <figcaption className="text-xs text-slate">Dashed line: approved budget. Figures are also listed above.</figcaption>
          </figure>
        )}
      </Card>

      <section>
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-[15px] font-semibold">Purchase orders</h2>
          <Button size="sm" onClick={() => editor.openNew("purchase_order", p.id)}><Plus size={14} aria-hidden /> Add order</Button>
        </div>
        <Card className="overflow-hidden">
          {pos.length === 0 ? <Empty title="No purchase orders" /> : (
            <Table label="Purchase orders">
              <thead className="border-b border-line"><tr><th className={th}>Order</th><th className={th}>Status</th><th className={cx(th, "text-right")}>Value</th><th className={cx(th, "text-right")}>Invoiced</th><th className={cx(th, "text-right")}>Outstanding</th><th className={th}><span className="sr-only">Edit</span></th></tr></thead>
              <tbody>
                {f.orders.map(({ po, matchedActualMinor, outstandingMinor }) => (
                  <tr key={po.id} className="border-b border-line last:border-0">
                    <td className={td}><div className="font-medium">{po.poNumber}</div><div className="text-xs text-slate">{[po.supplier, po.description].filter(Boolean).join(" · ")}</div>
                      {exceptionsFor(po.id).map((e, i) => <div key={i} className="mt-1 text-xs text-bad">{e.message}</div>)}</td>
                    <td className={td}><Pill tone={po.status === "Approved" ? "green" : po.status === "Draft" ? "amber" : "neutral"}>{po.status}</Pill></td>
                    <td className={cx(td, "tnum text-right")}>{fmtMoney(po.valueMinor, po.currency)}</td>
                    <td className={cx(td, "tnum text-right")}>{fmtMoney(matchedActualMinor, po.currency)}</td>
                    <td className={cx(td, "tnum text-right")}>{fmtMoney(outstandingMinor, po.currency)}</td>
                    <td className={cx(td, "text-right")}><Button size="sm" variant="ghost" onClick={() => editor.openEdit("purchase_order", po as unknown as Record<string, unknown> & { id: string })}>Edit</Button></td>
                  </tr>
                ))}
                {pos.filter((x) => !f.orders.some((o2) => o2.po.id === x.id)).map((po) => (
                  <tr key={po.id} className="border-b border-line"><td className={td} colSpan={5}><span className="font-medium">{po.poNumber}</span> <span className="text-xs text-bad">excluded: {exceptionsFor(po.id)[0]?.message}</span></td><td className={cx(td, "text-right")}><Button size="sm" variant="ghost" onClick={() => editor.openEdit("purchase_order", po as unknown as Record<string, unknown> & { id: string })}>Edit</Button></td></tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>
      </section>

      <section>
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-[15px] font-semibold">Invoices and actual costs</h2>
          <Button size="sm" onClick={() => editor.openNew("actual", p.id)}><Plus size={14} aria-hidden /> Add invoice</Button>
        </div>
        <Card className="overflow-hidden">
          {invs.length === 0 ? <Empty title="No invoices recorded" /> : (
            <Table label="Invoices">
              <thead className="border-b border-line"><tr><th className={th}>Invoice</th><th className={th}>Order</th><th className={th}>Date</th><th className={cx(th, "text-right")}>Amount</th><th className={th}><span className="sr-only">Edit</span></th></tr></thead>
              <tbody>
                {invs.map((a) => (
                  <tr key={a.id} className="border-b border-line last:border-0">
                    <td className={td}><div className="font-medium">{a.invoiceRef}</div><div className="text-xs text-slate">{a.supplier}</div>{exceptionsFor(a.id).map((e, i) => <div key={i} className="mt-1 text-xs text-bad">{e.message}</div>)}</td>
                    <td className={cx(td, "text-sm")}>{a.poId ? posById.get(a.poId)?.poNumber : <span className="text-warn">Not matched</span>}</td>
                    <td className={cx(td, "text-sm")}>{fmtDate(a.invoiceDate)}</td>
                    <td className={cx(td, "tnum text-right")}>{fmtMoney(a.amountMinor, a.currency)}</td>
                    <td className={cx(td, "text-right")}><Button size="sm" variant="ghost" onClick={() => editor.openEdit("actual", a as unknown as Record<string, unknown> & { id: string })}>Edit</Button></td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>
      </section>

      <section>
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-[15px] font-semibold">Remaining uncommitted forecast</h2>
          <Button size="sm" onClick={() => editor.openNew("forecast", p.id)}><Plus size={14} aria-hidden /> Add forecast</Button>
        </div>
        <Card className="overflow-hidden">
          {fcs.length === 0 ? <Empty title="No uncommitted forecast recorded" /> : (
            <Table label="Forecasts">
              <tbody>
                {fcs.map((x) => (
                  <tr key={x.id} className="border-b border-line last:border-0">
                    <td className={td}>{x.description}<div className="text-xs text-slate">{[x.category, x.expectedMonth].filter(Boolean).join(" · ")}</div></td>
                    <td className={cx(td, "tnum text-right")}>{fmtMoney(x.amountMinor, x.currency)}</td>
                    <td className={cx(td, "w-20 text-right")}><Button size="sm" variant="ghost" onClick={() => editor.openEdit("forecast", x as unknown as Record<string, unknown> & { id: string })}>Edit</Button></td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>
      </section>

      {revisions.length > 0 && (
        <section>
          <h2 className="mb-2 text-[15px] font-semibold">Budget revisions</h2>
          <Card className="p-4">
            <ul className="space-y-1 text-sm">
              {revisions.map((r) => (
                <li key={r.id}>
                  {fmtTimestamp(r.revisedAt)} · {r.revisedBy}: {fmtMoney(r.previousMinor, p.currency)} → {fmtMoney(r.newMinor, p.currency)}{r.reason ? ` — ${r.reason}` : ""}
                </li>
              ))}
            </ul>
          </Card>
        </section>
      )}
    </div>
  );
}

export function ActionsList({ projectId, editor, showProject }: { projectId?: string; editor: Editor; showProject?: boolean }) {
  const { db, version, today, actor, toast, go } = useApp();
  const [show, setShow] = useState<"open" | "all">("open");
  const actions = useMemo(() => listActions(db, projectId), [db, version, projectId]);
  const projects = useMemo(() => new Map(projectId ? [] : (db.all<{ id: string; name: string; archived_at: string | null }>("SELECT id, name, archived_at FROM projects").map((r) => [r.id, r] as const))), [db, version, projectId]);
  const visible = actions.filter((a) => (show === "all" || a.status === "Open" || a.status === "In progress") && (projectId || !projects.get(a.projectId)?.archived_at));
  const ms = new Map(listMilestones(db).map((m) => [m.id, m] as [string, Milestone]));
  const setStatus = (a: Action, status: string) => {
    updateRecord(db, "action", a.id, { status }, { actor, origin: "manual" });
    toast(`"${a.title}" marked ${status.toLowerCase()}`);
  };
  return (
    <>
      <div className="mb-3 flex items-center justify-between gap-3">
        <div className="flex gap-1 rounded-lg border border-line bg-white p-0.5 text-sm" role="group" aria-label="Show">
          {(["open", "all"] as const).map((s) => (
            <button key={s} type="button" aria-pressed={show === s} onClick={() => setShow(s)} className={cx("rounded-md px-3 py-1", show === s ? "bg-slate-100 font-medium text-ink" : "text-slate")}>
              {s === "open" ? "Open" : "All"}
            </button>
          ))}
        </div>
        {projectId && (
          <Button size="sm" variant="primary" onClick={() => editor.openNew("action", projectId)}>
            <Plus size={14} aria-hidden /> Add action
          </Button>
        )}
      </div>
      <Card className="overflow-hidden">
        {visible.length === 0 ? (
          <Empty title={show === "open" ? "No open actions" : "No actions"} />
        ) : (
          <Table label="Actions">
            <thead className="border-b border-line">
              <tr>
                <th className={th}>Action</th>
                {showProject && <th className={th}>Project</th>}
                <th className={th}>Owner</th>
                <th className={th}>Priority</th>
                <th className={th}>Due</th>
                <th className={th}>Status</th>
                <th className={th}><span className="sr-only">Edit</span></th>
              </tr>
            </thead>
            <tbody>
              {visible.map((a) => {
                const overdue = a.dueDate && a.dueDate < today && (a.status === "Open" || a.status === "In progress");
                return (
                  <tr key={a.id} className="border-b border-line last:border-0">
                    <td className={td}>
                      <div className="font-medium">{a.title}</div>
                      <div className="text-xs text-slate">{[a.reference, a.milestoneId ? `Prerequisite for ${ms.get(a.milestoneId)?.name}` : null].filter(Boolean).join(" · ")}</div>
                    </td>
                    {showProject && (
                      <td className={cx(td, "text-sm")}>
                        <button type="button" className="hover:text-brand" onClick={() => go({ page: "project", id: a.projectId, tab: "actions" })}>{projects.get(a.projectId)?.name}</button>
                      </td>
                    )}
                    <td className={cx(td, "text-sm")}>{a.owner ?? <span className="text-slate">Unassigned</span>}</td>
                    <td className={td}><Pill tone={a.priority === "High" ? "red" : a.priority === "Medium" ? "amber" : "neutral"}>{a.priority}</Pill></td>
                    <td className={cx(td, "tnum text-sm", overdue && "font-medium text-bad")}>{a.dueDate ? <>{fmtShort(a.dueDate)}<div className="text-xs font-normal">{describeDue(a.dueDate, today)}</div></> : "—"}</td>
                    <td className={td}>
                      <label>
                        <span className="sr-only">Status of {a.title}</span>
                        <select className={cx(inputCls, "h-8 w-32 text-[13px]")} value={a.status} onChange={(e) => setStatus(a, e.target.value)}>
                          {ACTION_STATUSES.map((s) => <option key={s}>{s}</option>)}
                        </select>
                      </label>
                    </td>
                    <td className={cx(td, "text-right")}><Button size="sm" variant="ghost" onClick={() => editor.openEdit("action", a as unknown as Record<string, unknown> & { id: string })}>Edit</Button></td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        )}
      </Card>
    </>
  );
}

function Decisions({ projectId, editor }: { projectId: string; editor: Editor }) {
  const { db, version, today } = useApp();
  const [review, setReview] = useState<string | null>(null);
  const ds = useMemo(() => listDecisions(db, projectId), [db, version, projectId]);
  return (
    <>
      <div className="mb-3 flex justify-end">
        <Button size="sm" variant="primary" onClick={() => editor.openNew("decision", projectId)}><Plus size={14} aria-hidden /> Add decision</Button>
      </div>
      <Card className="overflow-hidden">
        {ds.length === 0 ? <Empty title="No decisions recorded" /> : (
          <ul className="divide-y divide-line">
            {ds.map((d) => (
              <li key={d.id} className="flex items-center gap-4 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{d.title}</p>
                  <p className="text-sm text-slate">{d.owner ?? "No owner"} · {d.status === "Open" ? (d.requiredBy ? describeDue(d.requiredBy, today) : "No date") : `${d.status}${d.finalDecision ? `: ${d.finalDecision}` : ""}`}</p>
                </div>
                <Pill tone={d.status === "Open" ? "amber" : d.status === "Decided" ? "green" : "neutral"}>{d.status}</Pill>
                <Button size="sm" variant="ghost" className="text-brand" onClick={() => setReview(d.id)}>Review</Button>
              </li>
            ))}
          </ul>
        )}
      </Card>
      {review && <DecisionReview id={review} onClose={() => setReview(null)} />}
    </>
  );
}

function Risks({ projectId, editor }: { projectId: string; editor: Editor }) {
  const { db, version } = useApp();
  const rs = useMemo(() => listRisks(db, projectId), [db, version, projectId]);
  return (
    <>
      <div className="mb-3 flex items-center justify-between">
        <p className="text-sm text-slate">Score = probability × impact (1–25). The 5×5 matrix view is planned for Phase 2.</p>
        <Button size="sm" variant="primary" onClick={() => editor.openNew("risk", projectId)}><Plus size={14} aria-hidden /> Add risk</Button>
      </div>
      <Card className="overflow-hidden">
        {rs.length === 0 ? <Empty title="No risks recorded" /> : (
          <Table label="Risks">
            <thead className="border-b border-line"><tr><th className={th}>Risk</th><th className={th}>Owner</th><th className={th}>P × I</th><th className={th}>Score</th><th className={th}>Residual</th><th className={th}>Status</th><th className={th}><span className="sr-only">Edit</span></th></tr></thead>
            <tbody>
              {rs.map((r) => {
                const s = riskScore(r.probability, r.impact);
                const band = riskBand(s);
                const res = r.residualProbability && r.residualImpact ? riskScore(r.residualProbability, r.residualImpact) : null;
                return (
                  <tr key={r.id} className="border-b border-line last:border-0">
                    <td className={td}><div className="font-medium">{r.description}</div>{r.mitigation && <div className="text-xs text-slate">Mitigation: {r.mitigation}</div>}</td>
                    <td className={cx(td, "text-sm")}>{r.owner ?? "—"}</td>
                    <td className={cx(td, "tnum text-sm")}>{r.probability} × {r.impact}</td>
                    <td className={td}><Pill tone={band === "Critical" ? "red" : band === "High" ? "amber" : band === "Medium" ? "blue" : "neutral"}>{s} {band}</Pill></td>
                    <td className={cx(td, "tnum text-sm")}>{res === null ? "—" : `${res} ${riskBand(res)}`}</td>
                    <td className={cx(td, "text-sm")}>{r.status}</td>
                    <td className={cx(td, "text-right")}><Button size="sm" variant="ghost" onClick={() => editor.openEdit("risk", r as unknown as Record<string, unknown> & { id: string })}>Edit</Button></td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        )}
      </Card>
    </>
  );
}

function Activity({ projectId }: { projectId: string }) {
  const { db, version } = useApp();
  const items = useMemo(() => listActivity(db, projectId), [db, version, projectId]);
  return (
    <Card className="p-4">
      {items.length === 0 ? <p className="text-sm text-slate">No activity yet.</p> : (
        <ol className="space-y-2 text-sm">
          {items.map((a) => (
            <li key={a.id} className="grid grid-cols-[150px_1fr] gap-3">
              <span className="tnum text-slate">{fmtTimestamp(a.at)}</span>
              <span><span className="font-medium">{a.actor}</span> · {a.summary}</span>
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}

export type { EntityType };
