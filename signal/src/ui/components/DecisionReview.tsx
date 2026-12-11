import { useState } from "react";
import { useApp } from "../state";
import { Button, Field, Modal, textareaCls, Badge } from "./ui";
import { getRecord, listDecisionEvents, updateRecord } from "../../db/repo";
import type { Decision, Milestone, Project } from "../../domain/types";
import { describeDue, fmtDate, fmtTimestamp } from "../../domain/dates";
import { fmtMoney } from "../../domain/money";
import { useEditor } from "./editors";

export function DecisionReview({ id, onClose }: { id: string; onClose: () => void }) {
  const { db, version, actor, toast, today, go } = useApp();
  void version;
  const d = getRecord<Decision>(db, "decision", id);
  const [text, setText] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const editor = useEditor();
  if (!d) return null;
  const p = getRecord<Project>(db, "project", d.projectId);
  const m = d.milestoneId ? getRecord<Milestone>(db, "milestone", d.milestoneId) : undefined;
  const events = listDecisionEvents(db, id);

  const decide = (status: "Decided" | "Withdrawn") => {
    if (status === "Decided" && !text.trim()) return setErr("Record what was decided.");
    updateRecord(db, "decision", id, { status, finalDecision: text.trim() || null, decidedAt: new Date().toISOString(), decidedBy: actor }, { actor, origin: "manual" });
    toast(status === "Decided" ? "Decision recorded" : "Decision withdrawn");
    onClose();
  };

  const row = (label: string, value: React.ReactNode) => (
    <div className="grid grid-cols-[150px_1fr] gap-3 py-1.5 text-sm">
      <dt className="text-slate">{label}</dt>
      <dd className="text-ink">{value}</dd>
    </div>
  );

  return (
    <>
      <Modal
        open
        onClose={onClose}
        title={d.title}
        wide
        footer={
          d.status === "Open" ? (
            <>
              <Button onClick={() => editor.openEdit("decision", d as unknown as Record<string, unknown> & { id: string })}>Edit details</Button>
              <Button variant="danger" onClick={() => decide("Withdrawn")}>Withdraw</Button>
              <Button variant="primary" onClick={() => decide("Decided")}>Record decision</Button>
            </>
          ) : (
            <Button onClick={onClose}>Close</Button>
          )
        }
      >
        <dl className="divide-y divide-line">
          {row("Project", <button className="text-brand hover:underline" onClick={() => { onClose(); go({ page: "project", id: d.projectId, tab: "decisions" }); }}>{p?.name}</button>)}
          {row("Owner", d.owner ?? "Not recorded")}
          {row("Required by", d.requiredBy ? <>{fmtDate(d.requiredBy)} <span className="text-slate">({describeDue(d.requiredBy, today)})</span></> : "Not set")}
          {d.context && row("Why the date matters", d.context)}
          {m && row("Linked milestone", `${m.name} — forecast ${fmtDate(m.forecastDate)}${m.baselineDate ? `, baseline ${fmtDate(m.baselineDate)}` : ""}`)}
          {row("Background", d.background ?? "—")}
          {row("Options", <span className="whitespace-pre-line">{d.options ?? "—"}</span>)}
          {row("Recommendation", d.recommendation ?? "—")}
          {row("Financial impact", d.financialImpactMinor === null ? "Not recorded" : fmtMoney(d.financialImpactMinor, p?.currency ?? "GBP"))}
          {row("Timing impact", d.timingImpactDays === null ? "Not recorded" : `${d.timingImpactDays} days`)}
          {row("Status", <Badge tone={d.status === "Open" ? "amber" : d.status === "Decided" ? "green" : "neutral"}>{d.status}</Badge>)}
          {d.finalDecision && row("Final decision", `${d.finalDecision}${d.decidedBy ? ` — ${d.decidedBy}, ${fmtTimestamp(d.decidedAt)}` : ""}`)}
        </dl>
        {d.status === "Open" && (
          <Field label="Decision" error={err ?? undefined} className="mt-4">
            {(fid) => <textarea id={fid} className={textareaCls} value={text} onChange={(e) => { setText(e.target.value); setErr(null); }} placeholder={d.recommendation ?? "What was decided?"} />}
          </Field>
        )}
        <h3 className="mt-5 text-sm font-semibold">History</h3>
        <ul className="mt-1 space-y-1 text-sm text-slate">
          {events.map((e) => (
            <li key={e.id}>
              {fmtTimestamp(e.at)} · {e.by} · {e.event}
              {e.detail ? ` — ${e.detail}` : ""}
            </li>
          ))}
        </ul>
      </Modal>
      {editor.element}
    </>
  );
}
