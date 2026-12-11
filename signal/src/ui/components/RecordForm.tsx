import { useEffect, useState } from "react";
import { Button, Field, inputCls, Modal, textareaCls, cx } from "./ui";
import { isIsoDate } from "../../domain/dates";
import { parseMoney } from "../../domain/money";
import {
  ACTION_STATUSES,
  CURRENCIES,
  DECISION_STATUSES,
  MILESTONE_STATUSES,
  PO_STATUSES,
  PRIORITIES,
  PROJECT_STATUSES,
  REPORTING_FREQUENCIES,
  RISK_STATUSES,
} from "../../domain/types";
import type { EntityType } from "../../db/repo";

export type FieldType = "text" | "textarea" | "date" | "money" | "percent" | "select" | "int" | "score";

export interface FormField {
  key: string;
  label: string;
  type: FieldType;
  options?: readonly (string | { value: string; label: string })[];
  required?: boolean;
  hint?: string;
  wide?: boolean;
  editOnly?: boolean;
}

export const FORMS: Record<EntityType, FormField[]> = {
  project: [
    { key: "reference", label: "Reference", type: "text", required: true, hint: "A stable ID used to match spreadsheet imports, e.g. ATL-001" },
    { key: "name", label: "Project name", type: "text", required: true },
    { key: "description", label: "Short description", type: "text", wide: true },
    { key: "customer", label: "Customer", type: "text" },
    { key: "status", label: "Status", type: "select", options: PROJECT_STATUSES, required: true },
    { key: "manager", label: "Project manager", type: "text" },
    { key: "engineeringLead", label: "Engineering lead", type: "text" },
    { key: "startDate", label: "Start date", type: "date" },
    { key: "plannedFinish", label: "Planned finish", type: "date" },
    { key: "forecastFinish", label: "Forecast finish", type: "date" },
    { key: "actualFinish", label: "Actual finish", type: "date" },
    { key: "approvedBudgetMinor", label: "Approved budget", type: "money", hint: "Leave blank if not yet approved — blank is shown as not recorded, not zero" },
    { key: "currency", label: "Currency", type: "select", options: CURRENCIES, required: true },
    { key: "completionPct", label: "Completion (%)", type: "percent" },
    { key: "reportingFrequency", label: "Reporting frequency", type: "select", options: REPORTING_FREQUENCIES, required: true },
    { key: "notes", label: "Notes", type: "textarea", wide: true },
  ],
  milestone: [
    { key: "name", label: "Milestone", type: "text", required: true, wide: true },
    { key: "owner", label: "Owner", type: "text" },
    { key: "status", label: "Status", type: "select", options: MILESTONE_STATUSES, required: true },
    { key: "baselineDate", label: "Baseline date", type: "date", hint: "The originally agreed date. Changes are kept in the history." },
    { key: "forecastDate", label: "Forecast date", type: "date" },
    { key: "actualDate", label: "Actual date", type: "date" },
    { key: "sortOrder", label: "Order", type: "int" },
    { key: "notes", label: "Notes", type: "textarea", wide: true },
  ],
  action: [
    { key: "title", label: "Action", type: "text", required: true, wide: true },
    { key: "reference", label: "Action ID", type: "text", hint: "Optional; used to match imports" },
    { key: "owner", label: "Owner", type: "text" },
    { key: "priority", label: "Priority", type: "select", options: PRIORITIES, required: true },
    { key: "status", label: "Status", type: "select", options: ACTION_STATUSES, required: true },
    { key: "dueDate", label: "Due date", type: "date" },
    { key: "milestoneId", label: "Prerequisite for milestone", type: "select", options: [] },
    { key: "evidence", label: "Evidence", type: "textarea", wide: true },
    { key: "comments", label: "Comments", type: "textarea", wide: true },
  ],
  decision: [
    { key: "title", label: "Decision needed", type: "text", required: true, wide: true },
    { key: "owner", label: "Decision owner", type: "text" },
    { key: "requiredBy", label: "Required by", type: "date" },
    { key: "context", label: "Why the date matters", type: "text", wide: true, hint: 'Completes the sentence "… on <required date>", e.g. "The supplier booking closes"' },
    { key: "background", label: "Background", type: "textarea", wide: true },
    { key: "options", label: "Options", type: "textarea", wide: true },
    { key: "recommendation", label: "Recommendation", type: "text", wide: true },
    { key: "financialImpactMinor", label: "Financial impact", type: "money" },
    { key: "timingImpactDays", label: "Timing impact (days)", type: "int" },
    { key: "milestoneId", label: "Linked milestone", type: "select", options: [] },
    { key: "status", label: "Status", type: "select", options: DECISION_STATUSES, required: true },
    { key: "finalDecision", label: "Final decision", type: "textarea", wide: true, editOnly: true },
  ],
  purchase_order: [
    { key: "poNumber", label: "Order number", type: "text", required: true },
    { key: "supplier", label: "Supplier", type: "text" },
    { key: "valueMinor", label: "Approved order value", type: "money", required: true },
    { key: "currency", label: "Currency", type: "select", options: CURRENCIES, required: true },
    { key: "status", label: "Status", type: "select", options: PO_STATUSES, required: true, hint: "Only approved orders count as committed expenditure" },
    { key: "orderDate", label: "Order date", type: "date" },
    { key: "category", label: "Cost category", type: "text" },
    { key: "description", label: "Description", type: "text", wide: true },
  ],
  actual: [
    { key: "invoiceRef", label: "Invoice reference", type: "text", required: true },
    { key: "supplier", label: "Supplier", type: "text" },
    { key: "amountMinor", label: "Amount", type: "money", required: true, hint: "Enter a credit note as a negative amount" },
    { key: "currency", label: "Currency", type: "select", options: CURRENCIES, required: true },
    { key: "poId", label: "Matched order", type: "select", options: [] },
    { key: "invoiceDate", label: "Invoice date", type: "date" },
    { key: "description", label: "Description", type: "text", wide: true },
  ],
  forecast: [
    { key: "description", label: "Description", type: "text", required: true, wide: true },
    { key: "amountMinor", label: "Remaining forecast amount", type: "money", required: true, hint: "Expected cost not yet on an approved order" },
    { key: "currency", label: "Currency", type: "select", options: CURRENCIES, required: true },
    { key: "category", label: "Cost category", type: "text" },
    { key: "expectedMonth", label: "Expected month (YYYY-MM)", type: "text" },
  ],
  risk: [
    { key: "description", label: "Risk", type: "text", required: true, wide: true },
    { key: "owner", label: "Owner", type: "text" },
    { key: "status", label: "Status", type: "select", options: RISK_STATUSES, required: true },
    { key: "probability", label: "Probability (1–5)", type: "score", required: true },
    { key: "impact", label: "Impact (1–5)", type: "score", required: true },
    { key: "mitigation", label: "Mitigation", type: "textarea", wide: true },
    { key: "residualProbability", label: "Residual probability (1–5)", type: "score" },
    { key: "residualImpact", label: "Residual impact (1–5)", type: "score" },
    { key: "dueDate", label: "Mitigation due", type: "date" },
  ],
};

function toText(f: FormField, v: unknown): string {
  if (v === null || v === undefined) return "";
  if (f.type === "money") return ((v as number) / 100).toFixed(2).replace(/\.00$/, "");
  return String(v);
}

function fromText(f: FormField, s: string): { value: unknown; error?: string } {
  const t = s.trim();
  if (!t) return f.required ? { value: null, error: `${f.label} is required` } : { value: null };
  switch (f.type) {
    case "date":
      return isIsoDate(t) ? { value: t } : { value: null, error: "Enter a valid date" };
    case "money": {
      const m = parseMoney(t);
      return m === null ? { value: null, error: "Enter an amount, e.g. 12500 or 12,500.50" } : { value: m };
    }
    case "percent": {
      const n = Number(t.replace("%", ""));
      return Number.isInteger(n) && n >= 0 && n <= 100 ? { value: n } : { value: null, error: "Enter a whole number from 0 to 100" };
    }
    case "int": {
      const n = Number(t);
      return Number.isInteger(n) ? { value: n } : { value: null, error: "Enter a whole number" };
    }
    case "score": {
      const n = Number(t);
      return Number.isInteger(n) && n >= 1 && n <= 5 ? { value: n } : { value: null, error: "Choose 1 to 5" };
    }
    default:
      return { value: t };
  }
}

export function RecordForm({
  open,
  title,
  fields,
  initial,
  isEdit,
  onSubmit,
  onClose,
  extraOptions = {},
  showReason,
}: {
  open: boolean;
  title: string;
  fields: FormField[];
  initial: Record<string, unknown>;
  isEdit: boolean;
  onSubmit: (values: Record<string, unknown>, reason: string | null) => string | null | void;
  onClose: () => void;
  extraOptions?: Record<string, { value: string; label: string }[]>;
  showReason?: boolean;
}) {
  const [text, setText] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [reason, setReason] = useState("");
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setText(Object.fromEntries(fields.map((f) => [f.key, toText(f, initial[f.key])])));
      setErrors({});
      setReason("");
      setFormError(null);
    }
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const submit = () => {
    const values: Record<string, unknown> = {};
    const errs: Record<string, string> = {};
    for (const f of fields) {
      if (f.editOnly && !isEdit) continue;
      const r = fromText(f, text[f.key] ?? "");
      if (r.error) errs[f.key] = r.error;
      values[f.key] = r.value;
    }
    setErrors(errs);
    if (Object.keys(errs).length) return;
    try {
      const err = onSubmit(values, reason.trim() || null);
      if (err) setFormError(err);
    } catch (e) {
      setFormError(e instanceof Error ? friendly(e.message) : String(e));
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      wide
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={submit}>
            {isEdit ? "Save changes" : "Add"}
          </Button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
        className="grid grid-cols-1 gap-4 sm:grid-cols-2"
      >
        {fields
          .filter((f) => !f.editOnly || isEdit)
          .map((f) => (
            <Field key={f.key} label={f.label + (f.required ? " *" : "")} hint={f.hint} error={errors[f.key]} className={cx(f.wide && "sm:col-span-2")}>
              {(id) => {
                const v = text[f.key] ?? "";
                const set = (s: string) => setText((t) => ({ ...t, [f.key]: s }));
                if (f.type === "textarea") return <textarea id={id} className={textareaCls} value={v} onChange={(e) => set(e.target.value)} />;
                if (f.type === "select" || f.type === "score") {
                  const opts = f.type === "score" ? ["1", "2", "3", "4", "5"] : extraOptions[f.key] ?? f.options ?? [];
                  return (
                    <select id={id} className={inputCls} value={v} onChange={(e) => set(e.target.value)}>
                      {(!f.required || f.type === "score" || extraOptions[f.key]) && <option value="">{f.required ? "Choose…" : "None"}</option>}
                      {opts.map((o) => (typeof o === "string" ? <option key={o} value={o}>{o}</option> : <option key={o.value} value={o.value}>{o.label}</option>))}
                    </select>
                  );
                }
                return (
                  <input
                    id={id}
                    className={cx(inputCls, (f.type === "money" || f.type === "percent" || f.type === "int") && "tnum")}
                    type={f.type === "date" ? "date" : "text"}
                    inputMode={f.type === "money" || f.type === "percent" || f.type === "int" ? "decimal" : undefined}
                    value={v}
                    onChange={(e) => set(e.target.value)}
                    aria-invalid={!!errors[f.key]}
                  />
                );
              }}
            </Field>
          ))}
        {showReason && isEdit && (
          <Field label="Reason for change (optional)" hint="Kept in the record's history" className="sm:col-span-2">
            {(id) => <input id={id} className={inputCls} value={reason} onChange={(e) => setReason(e.target.value)} />}
          </Field>
        )}
        <button type="submit" hidden />
      </form>
      {formError && (
        <p role="alert" className="mt-3 rounded-lg bg-bad-bg px-3 py-2 text-sm text-bad">
          {formError}
        </p>
      )}
    </Modal>
  );
}

export function friendly(msg: string): string {
  if (/UNIQUE constraint failed: projects.reference|projects_reference/i.test(msg)) return "Another project already uses this reference.";
  if (/CHECK constraint failed/i.test(msg)) return "One of the values is outside the allowed range.";
  return msg;
}
