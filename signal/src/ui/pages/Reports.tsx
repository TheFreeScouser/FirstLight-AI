import { useEffect, useMemo, useState, type ReactNode } from "react";
import { CheckCircle2, ChevronLeft, FileDown, ShieldCheck, Trash2 } from "lucide-react";
import { useApp } from "../state";
import { PageHeader } from "../Shell";
import { Badge, Button, Card, Confirm, Empty, Field, Modal, Pill, StatusPill, Table, cx, inputCls, td, textareaCls, th } from "../components/ui";
import {
  approveReport,
  createDraftReport,
  defaultPeriod,
  deleteDraftReport,
  getReport,
  listReports,
  previewSnapshot,
  updateDraftReport,
  verifySnapshot,
  weeklyTitle,
} from "../../db/reports";
import { listProjects } from "../../db/repo";
import { isActive } from "../../domain/status";
import { addDays, fmtDate, fmtShort, fmtTimestamp, isIsoDate } from "../../domain/dates";
import { fmtMoney, fmtTotals } from "../../domain/money";
import type { ReportSnapshot, SnapshotItem } from "../../report/snapshot";
import { platform } from "../../platform";

/** "Create report": choose the period and projects, then open the draft. */
export function CreateReport({ onClose }: { onClose: () => void }) {
  const { db, today, actor, go, toast } = useApp();
  const projects = useMemo(() => listProjects(db, false), [db]);
  const period = defaultPeriod(today);
  const [start, setStart] = useState(period.start);
  const [end, setEnd] = useState(period.end);
  const [selected, setSelected] = useState<Set<string>>(() => new Set(projects.filter(isActive).map((p) => p.id)));
  const [error, setError] = useState<string | null>(null);
  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const create = () => {
    if (!isIsoDate(start) || !isIsoDate(end) || end < start) return setError("Choose a valid period: the end date must be on or after the start date.");
    if (selected.size === 0) return setError("Select at least one project.");
    const ids = projects.filter((p) => selected.has(p.id)).map((p) => p.id);
    const id = createDraftReport(db, { periodStart: start, periodEnd: end, projectIds: ids }, actor);
    toast("Report draft created");
    onClose();
    go({ page: "report", id });
  };
  return (
    <Modal
      open
      onClose={onClose}
      title="Create weekly report"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={create}>
            Create draft
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Period start">{(id) => <input id={id} type="date" className={inputCls} value={start} onChange={(e) => { setStart(e.target.value); if (isIsoDate(e.target.value)) setEnd(addDays(e.target.value, 6)); }} />}</Field>
          <Field label="Period end">{(id) => <input id={id} type="date" className={inputCls} value={end} onChange={(e) => setEnd(e.target.value)} />}</Field>
        </div>
        <p className="text-xs text-slate">{isIsoDate(start) ? weeklyTitle(start) : ""}. Weeks start on Monday and use ISO week numbers.</p>
        <fieldset>
          <legend className="mb-1.5 text-[13px] font-medium">Projects</legend>
          <div className="max-h-56 space-y-1 overflow-y-auto rounded-lg border border-line p-2">
            {projects.map((p) => (
              <label key={p.id} className="flex items-center gap-2 rounded px-1.5 py-1 text-sm hover:bg-slate-50">
                <input type="checkbox" checked={selected.has(p.id)} onChange={() => toggle(p.id)} />
                <span className="flex-1">{p.name}</span>
                <StatusPill status={p.status} />
              </label>
            ))}
          </div>
        </fieldset>
        {error && <p className="text-sm text-bad" role="alert">{error}</p>}
      </div>
    </Modal>
  );
}

export function Reports() {
  const { db, version } = useApp();
  const [creating, setCreating] = useState(false);
  const { go } = useApp();
  const reports = useMemo(() => listReports(db), [db, version]);
  return (
    <div className="pb-10">
      <PageHeader
        title="Reports"
        subtitle="Weekly management reports. Approved reports are stored as fixed snapshots and always reopen and export exactly as approved."
        actions={<Button variant="primary" onClick={() => setCreating(true)}>Create report</Button>}
      />
      <div className="px-8">
        <Card className="overflow-hidden">
          {reports.length === 0 ? (
            <Empty title="No reports yet">Create a report to preview, approve and export it as PDF.</Empty>
          ) : (
            <Table label="Reports">
              <thead className="border-b border-line">
                <tr>
                  <th className={th}>Report</th>
                  <th className={th}>Period</th>
                  <th className={th}>Status</th>
                  <th className={th}>Approved</th>
                </tr>
              </thead>
              <tbody>
                {reports.map((r) => (
                  <tr key={r.id} className="cursor-pointer border-b border-line last:border-0 hover:bg-white/50" onClick={() => go({ page: "report", id: r.id })}>
                    <td className={td}>
                      <button type="button" className="text-left font-medium hover:text-brand" onClick={(e) => { e.stopPropagation(); go({ page: "report", id: r.id }); }}>
                        {r.title}
                      </button>
                      <div className="text-xs text-slate">{r.projectIds.length} project{r.projectIds.length === 1 ? "" : "s"}</div>
                    </td>
                    <td className={cx(td, "tnum text-sm")}>{fmtShort(r.periodStart)} – {fmtDate(r.periodEnd)}</td>
                    <td className={td}>{r.status === "approved" ? <Pill tone="green">Approved</Pill> : <Pill tone="amber">Draft</Pill>}</td>
                    <td className={cx(td, "text-sm")}>{r.approvedAt ? `${fmtTimestamp(r.approvedAt)} by ${r.approvedBy}` : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>
      </div>
      {creating && <CreateReport onClose={() => setCreating(false)} />}
    </div>
  );
}

export function ReportView({ id }: { id: string }) {
  const { db, version, today, actor, go, toast } = useApp();
  const report = useMemo(() => getReport(db, id), [db, version, id]);
  const snapshot = useMemo(() => (report ? previewSnapshot(db, id, today) : null), [db, version, id, today, report]);
  const [summary, setSummary] = useState(report?.commentary.summary ?? "");
  const [nextPeriod, setNextPeriod] = useState(report?.commentary.nextPeriod ?? "");
  const [notes, setNotes] = useState<Record<string, string>>(report?.commentary.projectNotes ?? {});
  const [confirm, setConfirm] = useState<"approve" | "delete" | null>(null);
  const [busy, setBusy] = useState(false);
  const [verified, setVerified] = useState<boolean | null>(null);

  useEffect(() => {
    if (report?.status === "approved") verifySnapshot(db, id).then(setVerified, () => setVerified(false));
  }, [db, id, report?.status]);

  if (!report || !snapshot) {
    return (
      <div className="p-8">
        <Empty title="This report no longer exists" action={<Button onClick={() => go({ page: "reports" })}>Back to reports</Button>} />
      </div>
    );
  }
  const draft = report.status === "draft";
  const saveCommentary = (patch?: Partial<{ summary: string; nextPeriod: string; projectNotes: Record<string, string> }>) => {
    if (!draft) return;
    const commentary = { summary, nextPeriod, projectNotes: notes, ...patch };
    const cur = report.commentary;
    if (JSON.stringify(cur) === JSON.stringify(commentary)) return;
    updateDraftReport(db, id, { commentary });
  };
  const exportPdf = async () => {
    setBusy(true);
    try {
      const { renderReportPdf } = await import("../../report/pdfBrowser");
      const bytes = await renderReportPdf(snapshot);
      const name = `Signal ${draft ? "DRAFT " : ""}report week ${report.periodStart}.pdf`;
      const where = await platform.saveFile(bytes, name, "pdf");
      if (where) toast(`PDF saved: ${where}`);
    } catch (e) {
      toast(`PDF export failed: ${(e as Error).message}`, "error");
    } finally {
      setBusy(false);
    }
  };
  const approve = async () => {
    setBusy(true);
    try {
      saveCommentary();
      await approveReport(db, id, actor, today);
      toast("Report approved. The snapshot is now fixed.");
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(false);
      setConfirm(null);
    }
  };

  return (
    <div className="pb-10">
      <div className="px-8 pt-5">
        <button type="button" onClick={() => go({ page: "reports" })} className="inline-flex items-center gap-1 text-sm text-slate hover:text-ink">
          <ChevronLeft size={15} aria-hidden /> Reports
        </button>
      </div>
      <PageHeader
        kicker={draft ? <Pill tone="amber">Draft — previewed from live data</Pill> : <Pill tone="green">Approved {fmtTimestamp(report.approvedAt!)} by {report.approvedBy}</Pill>}
        title={report.title}
        subtitle={`${fmtDate(report.periodStart)} – ${fmtDate(report.periodEnd)}`}
        actions={
          <>
            {draft && (
              <Button size="sm" variant="danger" onClick={() => setConfirm("delete")} aria-label="Delete draft">
                <Trash2 size={14} aria-hidden />
              </Button>
            )}
            <Button size="sm" onClick={exportPdf} disabled={busy}>
              <FileDown size={14} aria-hidden /> {draft ? "Export draft PDF" : "Export PDF"}
            </Button>
            {draft && (
              <Button variant="primary" onClick={() => setConfirm("approve")} disabled={busy}>
                <CheckCircle2 size={16} aria-hidden /> Approve report
              </Button>
            )}
          </>
        }
      />
      <div className="grid grid-cols-1 gap-6 px-8 xl:grid-cols-[minmax(0,1fr)_340px]">
        <ReportPreview s={snapshot} />
        <aside className="space-y-4">
          {draft ? (
            <Card className="space-y-3 p-4">
              <h2 className="text-sm font-semibold">Commentary</h2>
              <Field label="Summary for this period">
                {(fid) => <textarea id={fid} className={textareaCls} rows={5} value={summary} onChange={(e) => setSummary(e.target.value)} onBlur={() => saveCommentary()} />}
              </Field>
              <Field label="Priorities for next period">
                {(fid) => <textarea id={fid} className={textareaCls} rows={3} value={nextPeriod} onChange={(e) => setNextPeriod(e.target.value)} onBlur={() => saveCommentary()} />}
              </Field>
              {snapshot.projects.map((p) => (
                <Field key={p.id} label={`Note on ${p.name}`}>
                  {(fid) => (
                    <textarea
                      id={fid}
                      className={cx(textareaCls, "min-h-14")}
                      rows={2}
                      value={notes[p.id] ?? ""}
                      onChange={(e) => setNotes((n) => ({ ...n, [p.id]: e.target.value }))}
                      onBlur={() => saveCommentary()}
                    />
                  )}
                </Field>
              ))}
              <p className="text-xs text-slate">Commentary is saved when you leave each box. Figures come from the workspace and cannot be edited here.</p>
            </Card>
          ) : (
            <Card className="space-y-2 p-4 text-sm">
              <h2 className="flex items-center gap-1.5 font-semibold">
                <ShieldCheck size={16} className={verified ? "text-ok" : "text-slate"} aria-hidden /> Fixed snapshot
              </h2>
              <p className="text-slate">This report is rendered from the snapshot saved at approval. Later edits to projects do not change it.</p>
              <p className="text-xs text-slate">
                Integrity check: {verified === null ? "checking…" : verified ? "the snapshot matches its recorded SHA-256 fingerprint." : "the snapshot does NOT match its fingerprint."}
              </p>
              <p className="break-all font-mono text-[11px] text-slate">{report.snapshotSha256}</p>
            </Card>
          )}
          <Card className="p-4 text-xs text-slate">
            <p>
              <span className="font-medium text-ink">Source: </span>
              {snapshot.source.lastRefreshSource ?? "Entered in Signal"}
            </p>
            <p>
              <span className="font-medium text-ink">Last successful refresh: </span>
              {snapshot.source.lastRefreshAt ? fmtTimestamp(snapshot.source.lastRefreshAt) : "No import yet"}
            </p>
          </Card>
        </aside>
      </div>
      <Confirm
        open={confirm === "approve"}
        title="Approve this report?"
        confirmLabel="Approve"
        busy={busy}
        onCancel={() => setConfirm(null)}
        onConfirm={approve}
      >
        <p>Approving saves a fixed snapshot of every figure, finding and comment in this report. The approved report cannot be edited; reopening or exporting it will always show the approved content.</p>
        {snapshot.dataQuality.openWarnings > 0 && (
          <p className="mt-2 text-warn">{snapshot.dataQuality.openWarnings} data-quality warning{snapshot.dataQuality.openWarnings === 1 ? " is" : "s are"} still open and will be listed in the report.</p>
        )}
      </Confirm>
      <Confirm
        open={confirm === "delete"}
        title="Delete this draft?"
        confirmLabel="Delete draft"
        danger
        onCancel={() => setConfirm(null)}
        onConfirm={() => {
          deleteDraftReport(db, id, actor);
          setConfirm(null);
          go({ page: "reports" });
        }}
      >
        The draft and its commentary will be removed. Approved reports are not affected.
      </Confirm>
    </div>
  );
}

function Section({ title, children, empty }: { title: string; children?: ReactNode; empty?: string | false }) {
  return (
    <section className="border-t border-line pt-4">
      <h3 className="mb-2 text-[13px] font-semibold uppercase tracking-wide text-slate">{title}</h3>
      {empty ? <p className="text-sm text-slate">{empty}</p> : children}
    </section>
  );
}

function ItemList({ items }: { items: SnapshotItem[] }) {
  return (
    <ul className="space-y-1.5 text-sm">
      {items.map((i, n) => (
        <li key={n}>
          <span className="font-medium">{i.project}</span> — {i.title}
          <span className="text-slate">
            {i.owner ? ` · ${i.owner}` : ""}
            {i.date ? ` · ${fmtShort(i.date)}` : ""}
            {i.detail ? ` · ${i.detail}` : ""}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** HTML rendering of a report snapshot; mirrors the PDF section order. */
export function ReportPreview({ s }: { s: ReportSnapshot }) {
  const notes = s.commentary.projectNotes;
  return (
    <Card className="space-y-5 bg-white/90 p-6">
      <header>
        <div className="flex flex-wrap items-center gap-2">
          {s.workspace.kind === "demo" && <Badge tone="amber">Demonstration workspace — all names and figures are fictional</Badge>}
          {!s.approvedAt && <Badge tone="amber">Draft — not approved</Badge>}
        </div>
        <p className="mt-2 text-xs text-slate">{s.workspace.companyName || s.workspace.name}</p>
        <h2 className="text-lg font-semibold">{s.title}</h2>
        <p className="text-sm text-slate">
          {fmtDate(s.periodStart)} – {fmtDate(s.periodEnd)} ·{" "}
          {s.isFirstPeriod ? "First reporting period — there is no previous approved report to compare with." : `Compared with ${s.previous?.title}.`}
        </p>
        <p className="text-xs text-slate">
          Source: {s.source.lastRefreshSource ?? "Entered in Signal"} · Last successful refresh: {s.source.lastRefreshAt ? fmtTimestamp(s.source.lastRefreshAt) : "no import yet"}
        </p>
      </header>

      <div className="flex flex-wrap gap-x-10 gap-y-2">
        <Stat value={String(s.portfolio.activeCount)} label="active projects" />
        <Stat value={String(s.portfolio.attentionCount)} label="need attention" />
        <Stat value={fmtTotals(s.portfolio.committed, true) || "£0"} label="committed" />
        <Stat value={fmtTotals(s.portfolio.forecastFinalCost, true) || "£0"} label="forecast final cost" />
      </div>

      {s.commentary.summary && (
        <Section title="Summary">
          <p className="whitespace-pre-wrap text-sm">{s.commentary.summary}</p>
        </Section>
      )}

      <Section title="Programme health">
        <Table label="Programme health">
          <thead className="border-b border-line">
            <tr>
              <th className={th}>Project</th>
              <th className={th}>Status</th>
              <th className={th}>Next milestone</th>
              <th className={cx(th, "text-right")}>Committed</th>
            </tr>
          </thead>
          <tbody>
            {s.projects.map((p) => (
              <tr key={p.id} className="border-b border-line last:border-0">
                <td className={td}>
                  <div className="font-medium">{p.name}</div>
                  {p.attention.length > 0 && <div className="text-xs text-slate">{p.attention.map((a) => a.label).join("; ")}</div>}
                  {p.stale && <div className="text-xs text-warn">Update is out of date</div>}
                  {notes[p.id] && <div className="mt-1 text-xs italic text-ink">{notes[p.id]}</div>}
                </td>
                <td className={td}><StatusPill status={p.status} /></td>
                <td className={cx(td, "text-sm")}>{p.nextMilestone ? `${fmtShort(p.nextMilestone.date)}, ${p.nextMilestone.name}` : "None scheduled"}</td>
                <td className={cx(td, "tnum text-right")}>{fmtMoney(p.committedMinor, p.currency)}</td>
              </tr>
            ))}
          </tbody>
        </Table>
      </Section>

      <Section title="Progress and changes" empty={s.isFirstPeriod ? "First reporting period: changes will be listed from the next report." : s.changes.length === 0 && "No recorded changes since the previous report."}>
        <ul className="list-disc space-y-1 pl-5 text-sm">
          {s.changes.map((c, i) => (
            <li key={i}>
              <span className="font-medium">{c.project}:</span> {c.text}
            </li>
          ))}
        </ul>
      </Section>

      <Section title="Upcoming milestones (next 4 weeks)" empty={s.upcomingMilestones.length === 0 && "No milestones due in the next four weeks."}>
        <ItemList items={s.upcomingMilestones} />
      </Section>

      <Section title="Financial position">
        <Table label="Financial position">
          <thead className="border-b border-line">
            <tr>
              <th className={th}>Project</th>
              <th className={cx(th, "text-right")}>Budget</th>
              <th className={cx(th, "text-right")}>Committed</th>
              <th className={cx(th, "text-right")}>Actual</th>
              <th className={cx(th, "text-right")}>Forecast final cost</th>
              <th className={cx(th, "text-right")}>Variance</th>
            </tr>
          </thead>
          <tbody>
            {s.projects.map((p) => (
              <tr key={p.id} className="border-b border-line last:border-0">
                <td className={cx(td, "font-medium")}>{p.name}</td>
                <td className={cx(td, "tnum text-right")}>{fmtMoney(p.budgetMinor, p.currency)}</td>
                <td className={cx(td, "tnum text-right")}>{fmtMoney(p.committedMinor, p.currency)}</td>
                <td className={cx(td, "tnum text-right")}>{fmtMoney(p.actualMinor, p.currency)}</td>
                <td className={cx(td, "tnum text-right")}>{fmtMoney(p.forecastFinalCostMinor, p.currency)}</td>
                <td className={cx(td, "tnum text-right", p.varianceMinor !== null && p.varianceMinor < 0 && "font-medium text-bad")}>{fmtMoney(p.varianceMinor, p.currency)}</td>
              </tr>
            ))}
          </tbody>
        </Table>
        <p className="mt-2 text-xs text-slate">Committed = approved purchase orders. Forecast final cost = actual + outstanding commitments + uncommitted forecast. Variance = budget − forecast final cost; negative is an overspend.</p>
      </Section>

      <Section title="Risks (score 10 or more)" empty={s.risks.length === 0 && "No open high or critical risks."}>
        <ItemList items={s.risks} />
      </Section>

      <Section title="Overdue actions" empty={s.overdueActions.length === 0 && "No overdue actions."}>
        <ItemList items={s.overdueActions} />
      </Section>

      <Section title="Decisions required" empty={s.decisionsRequired.length === 0 && "No open decisions."}>
        <ItemList items={s.decisionsRequired} />
      </Section>

      <Section title="Detected by Signal" empty={s.findings.length === 0 && "No open findings."}>
        <ul className="space-y-2 text-sm">
          {s.findings.map((f, i) => (
            <li key={i}>
              <span className="font-medium">{f.title}.</span> <span className="text-slate">{f.text}</span>
            </li>
          ))}
        </ul>
      </Section>

      <Section title="Priorities for next period" empty={s.priorities.length === 0 && !s.commentary.nextPeriod && "No priorities recorded."}>
        {s.commentary.nextPeriod && <p className="mb-2 whitespace-pre-wrap text-sm">{s.commentary.nextPeriod}</p>}
        <ItemList items={s.priorities} />
      </Section>

      <Section title="Data quality">
        <ul className="space-y-1 text-sm text-slate">
          <li>{s.dataQuality.openWarnings === 0 ? "No outstanding data-quality warnings." : `${s.dataQuality.openWarnings} outstanding data-quality warning${s.dataQuality.openWarnings === 1 ? "" : "s"}.`}</li>
          {s.dataQuality.staleProjects.length > 0 && <li>Stale updates: {s.dataQuality.staleProjects.join(", ")}.</li>}
          {s.dataQuality.missingInputs.map((m, i) => (
            <li key={i}>{m}</li>
          ))}
        </ul>
      </Section>
    </Card>
  );
}

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <div>
      <div className="tnum text-2xl font-semibold">{value}</div>
      <div className="text-xs text-slate">{label}</div>
    </div>
  );
}
