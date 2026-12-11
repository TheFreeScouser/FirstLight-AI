import { useState } from "react";
import { ENTITIES, insertRecord, listMilestones, listPurchaseOrders, updateRecord, getRecord, type EntityType } from "../../db/repo";
import type { Project } from "../../domain/types";
import { useApp } from "../state";
import { FORMS, RecordForm } from "./RecordForm";
import { fmtMoney } from "../../domain/money";

interface EditorState {
  type: EntityType;
  id: string | null;
  projectId: string | null;
  initial: Record<string, unknown>;
}

const DEFAULTS: Partial<Record<EntityType, Record<string, unknown>>> = {
  project: { status: "On track", currency: "GBP", reportingFrequency: "Weekly" },
  milestone: { status: "Planned", sortOrder: 0 },
  action: { priority: "Medium", status: "Open" },
  decision: { status: "Open" },
  purchase_order: { status: "Approved" },
  risk: { status: "Open", probability: 3, impact: 3 },
};

export function useEditor(onSaved?: (type: EntityType, id: string) => void) {
  const { db, actor, toast, settings } = useApp();
  const [state, setState] = useState<EditorState | null>(null);

  const openNew = (type: EntityType, projectId: string | null, defaults: Record<string, unknown> = {}) => {
    const project = projectId ? getRecord<Project>(db, "project", projectId) : undefined;
    const currency = project?.currency ?? settings.defaultCurrency;
    setState({ type, id: null, projectId, initial: { ...DEFAULTS[type], currency, reportingFrequency: settings.reportingFrequency, ...defaults } });
  };
  const openEdit = (type: EntityType, record: Record<string, unknown> & { id: string }) => {
    setState({ type, id: record.id, projectId: (record.projectId as string) ?? null, initial: record });
  };

  const extraOptions: Record<string, { value: string; label: string }[]> = {};
  if (state?.projectId) {
    extraOptions.milestoneId = listMilestones(db, state.projectId).map((m) => ({ value: m.id, label: m.name }));
    extraOptions.poId = listPurchaseOrders(db, state.projectId).map((p) => ({ value: p.id, label: `${p.poNumber}${p.supplier ? ` — ${p.supplier}` : ""} (${fmtMoney(p.valueMinor, p.currency)})` }));
  }

  const element = state ? (
    <RecordForm
      open
      title={`${state.id ? "Edit" : "Add"} ${ENTITIES[state.type].label.toLowerCase()}`}
      fields={FORMS[state.type]}
      initial={state.initial}
      isEdit={!!state.id}
      extraOptions={extraOptions}
      showReason={state.type === "milestone" || state.type === "project"}
      onClose={() => setState(null)}
      onSubmit={(values, reason) => {
        const ctx = { actor, origin: "manual" as const, reason: reason ?? undefined };
        if (state.type === "decision" && values.status === "Decided" && !values.finalDecision) return "Record the final decision before marking it decided.";
        if (state.id) {
          if (state.type === "decision" && values.status === "Decided") Object.assign(values, { decidedAt: new Date().toISOString(), decidedBy: actor });
          const changes = updateRecord(db, state.type, state.id, values, ctx);
          toast(changes.length ? `${ENTITIES[state.type].label} updated` : "No changes to save", changes.length ? "ok" : "info");
          onSaved?.(state.type, state.id);
        } else {
          const id = insertRecord(db, state.type, { ...values, ...(state.projectId ? { projectId: state.projectId } : {}) }, ctx);
          toast(`${ENTITIES[state.type].label} added`);
          onSaved?.(state.type, id);
        }
        setState(null);
        return null;
      }}
    />
  ) : null;

  return { openNew, openEdit, element };
}
