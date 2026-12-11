import { Fragment, useMemo, useState } from "react";
import { AlertTriangle, FileSpreadsheet, FileUp, RotateCcw, Save } from "lucide-react";
import { useApp } from "../state";
import { PageHeader } from "../Shell";
import { Badge, Button, Card, Confirm, Empty, Field, Pill, Table, Tabs, cx, inputCls, td, th } from "../components/ui";
import { parseFile, cellText, type ParsedFile } from "../../import/workbook";
import { ImportRejected, LIMITS } from "../../import/limits";
import { RECORD_TYPE_LABELS, TARGETS, guessHeaderRow, suggestMapping, type Mapping, type RecordType } from "../../import/mapping";
import { MATCH_KEYS, buildPlan, canConfirm, defaultMatchKey, type ImportSettings, type RowPlan, type RowStatus } from "../../import/plan";
import { applyTemplate, confirmImport, deleteTemplate, listImports, listTemplates, rollbackImport, saveTemplate, type ImportSummary } from "../../import/apply";
import { SAMPLE_CSV_NAME, SAMPLE_XLSX_NAME, sampleCsv, sampleWorkbook } from "../../import/sample";
import { platform } from "../../platform";
import { backupNow } from "../../storage/workspaces";
import { fmtDate, fmtTimestamp, isIsoDate } from "../../domain/dates";

type Step = "file" | "configure" | "preview" | "done";

const STATUS_LABEL: Record<RowStatus, string> = {
  new: "New",
  changed: "Changed",
  unchanged: "Unchanged",
  conflict: "Conflict",
  invalid: "Needs correction",
  excluded: "Excluded",
};
const STATUS_TONE: Record<RowStatus, "green" | "blue" | "neutral" | "red" | "amber"> = {
  new: "green",
  changed: "blue",
  unchanged: "neutral",
  conflict: "red",
  invalid: "amber",
  excluded: "neutral",
};

function guessType(file: ParsedFile, sheetIndex: number): RecordType {
  const name = file.sheets[sheetIndex]?.name.toLowerCase() ?? "";
  if (/milestone/.test(name)) return "milestone";
  if (/action/.test(name) || /action/.test(file.fileName.toLowerCase())) return "action";
  if (/purchase|order|\bpo/.test(name)) return "purchase_order";
  if (/invoice|actual|cost/.test(name)) return "actual";
  return "project";
}

function firstDataSheet(file: ParsedFile): number {
  const i = file.sheets.findIndex((s) => !s.hidden && !/^about/i.test(s.name) && s.rows.length > 1);
  return i < 0 ? 0 : i;
}

function initialSettings(file: ParsedFile, sheetIndex: number, recordType?: RecordType): ImportSettings {
  const type = recordType ?? guessType(file, sheetIndex);
  const rows = file.sheets[sheetIndex]?.rows ?? [];
  const headerRow = guessHeaderRow(rows, type);
  const headers = (rows[headerRow] ?? []).map(cellText);
  const mapping = suggestMapping(type, headers);
  return { recordType: type, sheetIndex, headerRow, mapping, matchKey: defaultMatchKey(type, mapping), overrides: {}, excluded: [], resolutions: {} };
}

export function Import() {
  const { route, go } = useApp();
  const [tab, setTab] = useState<"import" | "history">(route.tab === "history" ? "history" : "import");
  return (
    <div className="pb-10">
      <PageHeader
        title="Import data"
        subtitle="Bring in projects, milestones, actions, purchase orders and invoices from an Excel (.xlsx) or CSV tracker. The original file is only read, never changed."
      />
      <div className="px-8">
        <Tabs
          label="Import"
          value={tab}
          onChange={(t) => {
            setTab(t);
            go({ page: "import", tab: t });
          }}
          tabs={[
            { id: "import", label: "New import" },
            { id: "history", label: "Import history" },
          ]}
        />
        <div className="pt-6">{tab === "import" ? <Wizard /> : <History />}</div>
      </div>
    </div>
  );
}

function Wizard() {
  const { db, version, entry, actor, toast, go, today } = useApp();
  const [step, setStep] = useState<Step>("file");
  const [file, setFile] = useState<ParsedFile | null>(null);
  const [s, setS] = useState<ImportSettings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [templateId, setTemplateId] = useState<string | null>(null);
  const [summary, setSummary] = useState<ImportSummary | null>(null);
  const [filter, setFilter] = useState<RowStatus | "all" | "attention">("all");
  const [expanded, setExpanded] = useState<number | null>(null);
  const [tplName, setTplName] = useState("");

  const plan = useMemo(() => (file && s ? buildPlan(db, file, s, entry.kind) : null), [db, version, file, s, entry.kind]);
  const sheet = file && s ? file.sheets[s.sheetIndex] : null;
  const headers = plan?.headers ?? [];
  const templates = useMemo(() => (s ? listTemplates(db, s.recordType) : []), [db, version, s?.recordType]);

  const load = async (name: string, bytes: Uint8Array) => {
    setBusy(true);
    setError(null);
    try {
      const parsed = await parseFile(name, bytes);
      if (parsed.isSignalSample && entry.kind === "customer") {
        setError("This is Signal's fictional sample tracker. Sample data cannot be imported into a customer workspace. Switch to the demo workspace to try it.");
        return;
      }
      setFile(parsed);
      setS(initialSettings(parsed, firstDataSheet(parsed)));
      setTemplateId(null);
      setStep("configure");
    } catch (e) {
      setError(e instanceof ImportRejected ? e.message : `The file could not be read: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  const pick = async () => {
    setError(null);
    try {
      const f = await platform.openFile("spreadsheet");
      if (f) await load(f.name, f.bytes);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const update = (patch: Partial<ImportSettings>) => setS((cur) => (cur ? { ...cur, ...patch } : cur));
  const changeStructure = (patch: Partial<ImportSettings>) => {
    if (!file || !s) return;
    const sheetIndex = patch.sheetIndex ?? s.sheetIndex;
    const recordType = patch.recordType ?? (patch.sheetIndex !== undefined ? guessType(file, sheetIndex) : s.recordType);
    const base = initialSettings(file, sheetIndex, recordType);
    if (patch.headerRow !== undefined) {
      const hs = (file.sheets[sheetIndex].rows[patch.headerRow] ?? []).map(cellText);
      const mapping = suggestMapping(recordType, hs);
      setS({ ...base, headerRow: patch.headerRow, mapping, matchKey: defaultMatchKey(recordType, mapping) });
    } else setS(base);
    setTemplateId(null);
  };

  const confirm = async () => {
    if (!file || !s || !plan) return;
    setBusy(true);
    try {
      await backupNow(platform.storage, entry, db, "before-import");
      const result = confirmImport(db, file, s, actor, entry.kind, templateId);
      setSummary(result);
      setStep("done");
      toast("Import complete");
    } catch (e) {
      toast(`Import failed — nothing was changed. ${(e as Error).message}`, "error");
    } finally {
      setBusy(false);
    }
  };

  if (step === "file") {
    return (
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <Card className="p-6">
          <FileUp className="text-brand" size={22} aria-hidden />
          <h2 className="mt-2 text-base font-semibold">Choose a tracker file</h2>
          <p className="mt-1 text-sm text-slate">
            Excel workbooks (.xlsx) and CSV files. Macro-enabled (.xlsm), binary (.xlsb), legacy (.xls) and password-protected files are rejected. Formulas are never recalculated: Signal uses the
            value saved in the workbook and asks you to confirm it.
          </p>
          <Button variant="primary" className="mt-4" onClick={pick} disabled={busy}>
            {busy ? "Reading…" : "Choose file…"}
          </Button>
          {error && (
            <p className="mt-3 flex gap-2 rounded-lg bg-bad-bg p-3 text-sm text-bad" role="alert">
              <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden />
              {error}
            </p>
          )}
          <p className="mt-4 text-xs text-slate">
            Limits: {LIMITS.maxFileBytes / 1024 / 1024} MB per file, {LIMITS.maxSheets} sheets, {LIMITS.maxRowsPerSheet.toLocaleString("en-GB")} rows per sheet, {LIMITS.maxColumns} columns.
          </p>
        </Card>
        <Card className="p-6">
          <FileSpreadsheet className="text-slate" size={22} aria-hidden />
          <h2 className="mt-2 text-base font-semibold">Sample tracker</h2>
          <p className="mt-1 text-sm text-slate">
            A fictional tracker generated on this computer, matching the demo projects. It includes a moved milestone, a new project, a formula result to confirm and a row with an invalid date, so
            you can see how Signal handles each. Sample files can only be imported into the demo workspace.
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            {entry.kind === "demo" && (
              <>
                <Button onClick={() => load(SAMPLE_XLSX_NAME, sampleWorkbook(today))} disabled={busy}>
                  Import sample workbook
                </Button>
                <Button onClick={() => load(SAMPLE_CSV_NAME, new TextEncoder().encode(sampleCsv(today)))} disabled={busy}>
                  Import sample CSV
                </Button>
              </>
            )}
            <Button variant="ghost" onClick={() => platform.saveFile(sampleWorkbook(today), SAMPLE_XLSX_NAME, "xlsx")}>
              Save sample .xlsx
            </Button>
            <Button variant="ghost" onClick={() => platform.saveFile(new TextEncoder().encode(sampleCsv(today)), SAMPLE_CSV_NAME, "csv")}>
              Save sample .csv
            </Button>
          </div>
        </Card>
      </div>
    );
  }

  if (!file || !s || !plan) return null;

  const fileHeader = (
    <div className="mb-4 flex flex-wrap items-center gap-3 text-sm">
      <FileSpreadsheet size={16} className="text-slate" aria-hidden />
      <span className="font-medium">{file.fileName}</span>
      <span className="text-slate">
        {file.format.toUpperCase()} · {(file.size / 1024).toFixed(1)} KB · {file.sheets.length} sheet{file.sheets.length === 1 ? "" : "s"}
      </span>
      {file.isSignalSample && <Badge tone="amber">Fictional sample</Badge>}
      <Button
        size="sm"
        variant="ghost"
        onClick={() => {
          setStep("file");
          setFile(null);
          setS(null);
        }}
      >
        Choose another file
      </Button>
      {file.notes.map((n, i) => (
        <p key={i} className="w-full rounded-md bg-warn-bg px-3 py-1.5 text-xs text-warn">
          {n}
        </p>
      ))}
    </div>
  );

  if (step === "configure") {
    const targets = TARGETS[s.recordType];
    const previewRows = sheet ? sheet.rows.slice(0, Math.min(sheet.rows.length, Math.max(8, s.headerRow + 4))) : [];
    return (
      <div>
        {fileHeader}
        <div className="grid gap-6 xl:grid-cols-[360px_minmax(0,1fr)]">
          <Card className="space-y-4 p-5">
            <h2 className="text-sm font-semibold">1. Worksheet and header row</h2>
            <Field label="Worksheet">
              {(id) => (
                <select id={id} className={inputCls} value={s.sheetIndex} onChange={(e) => changeStructure({ sheetIndex: Number(e.target.value) })}>
                  {file.sheets.map((sh, i) => (
                    <option key={i} value={i}>
                      {sh.name}
                      {sh.hidden ? " (hidden)" : ""} — {sh.rows.length} rows
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <Field label="What does this sheet contain?">
              {(id) => (
                <select id={id} className={inputCls} value={s.recordType} onChange={(e) => changeStructure({ recordType: e.target.value as RecordType })}>
                  {(Object.keys(RECORD_TYPE_LABELS) as RecordType[]).map((t) => (
                    <option key={t} value={t}>
                      {RECORD_TYPE_LABELS[t]}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <Field label="Header row" hint="The row holding the column names. Rows above it are ignored.">
              {(id) => (
                <input
                  id={id}
                  type="number"
                  min={1}
                  max={sheet?.rows.length ?? 1}
                  className={inputCls}
                  value={s.headerRow + 1}
                  onChange={(e) => {
                    const v = Math.max(1, Math.min(Number(e.target.value) || 1, sheet?.rows.length ?? 1));
                    changeStructure({ headerRow: v - 1 });
                  }}
                />
              )}
            </Field>
            <Field label="Match existing records by" hint="Rows are matched only on this key. If a key matches more than one record, Signal will not guess.">
              {(id) => (
                <select id={id} className={inputCls} value={s.matchKey} onChange={(e) => update({ matchKey: e.target.value as ImportSettings["matchKey"] })}>
                  {MATCH_KEYS[s.recordType].map((k) => (
                    <option key={k.key} value={k.key}>
                      {k.label}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <div className="border-t border-line pt-4">
              <h3 className="mb-2 text-sm font-semibold">Mapping templates</h3>
              {templates.length === 0 ? (
                <p className="text-xs text-slate">No saved templates for {RECORD_TYPE_LABELS[s.recordType].toLowerCase()}.</p>
              ) : (
                <ul className="space-y-1">
                  {templates.map((t) => (
                    <li key={t.id} className="flex items-center gap-2 text-sm">
                      <span className="flex-1">{t.name}</span>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          const m = applyTemplate(t, headers);
                          if (!m) return toast("This file is missing columns the template expects", "error");
                          update({ mapping: m, matchKey: t.matchKey });
                          setTemplateId(t.id);
                          toast(`Template "${t.name}" applied`);
                        }}
                      >
                        Apply
                      </Button>
                      <Button size="sm" variant="ghost" aria-label={`Delete template ${t.name}`} onClick={() => deleteTemplate(db, t.id)}>
                        ×
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
              <div className="mt-2 flex gap-2">
                <label className="flex-1">
                  <span className="sr-only">Template name</span>
                  <input className={cx(inputCls, "h-8 text-[13px]")} placeholder="Template name" value={tplName} onChange={(e) => setTplName(e.target.value)} />
                </label>
                <Button
                  size="sm"
                  disabled={!tplName.trim()}
                  onClick={() => {
                    setTemplateId(saveTemplate(db, tplName.trim(), s.recordType, headers, s.mapping, s.matchKey));
                    setTplName("");
                    toast("Mapping saved as a template");
                  }}
                >
                  <Save size={14} aria-hidden /> Save mapping
                </Button>
              </div>
            </div>
          </Card>
          <div className="space-y-6">
            <Card className="overflow-hidden">
              <div className="border-b border-line px-5 py-3">
                <h2 className="text-sm font-semibold">2. Column mapping</h2>
                <p className="text-xs text-slate">Suggested from the column names. Columns not mapped are ignored. A blank cell never clears an existing value.</p>
              </div>
              <Table label="Column mapping">
                <thead className="border-b border-line">
                  <tr>
                    <th className={th}>Signal field</th>
                    <th className={th}>Column in file</th>
                    <th className={th}>First value</th>
                  </tr>
                </thead>
                <tbody>
                  {targets.map((t) => {
                    const col = s.mapping[t.key];
                    const first = col !== null && col !== undefined && sheet ? cellText(sheet.rows[s.headerRow + 1]?.[col]) : "";
                    return (
                      <tr key={t.key} className="border-b border-line last:border-0">
                        <td className={cx(td, "py-2 text-sm")}>
                          {t.label}
                          {t.required && <span className="text-bad"> *</span>}
                        </td>
                        <td className={cx(td, "py-2")}>
                          <label>
                            <span className="sr-only">Column for {t.label}</span>
                            <select
                              className={cx(inputCls, "h-8 text-[13px]", t.required && (col === null || col === undefined) && "border-bad")}
                              value={col === null || col === undefined ? "" : String(col)}
                              onChange={(e) => {
                                const mapping: Mapping = { ...s.mapping, [t.key]: e.target.value === "" ? null : Number(e.target.value) };
                                update({ mapping });
                                setTemplateId(null);
                              }}
                            >
                              <option value="">Not imported</option>
                              {headers.map((h, i) => (
                                <option key={i} value={i}>
                                  {h || `Column ${i + 1} (no heading)`}
                                </option>
                              ))}
                            </select>
                          </label>
                        </td>
                        <td className={cx(td, "max-w-48 truncate py-2 text-xs text-slate")}>{first}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </Table>
            </Card>
            <Card className="overflow-hidden">
              <div className="border-b border-line px-5 py-3 text-sm font-semibold">Top of the worksheet</div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs" aria-label="Worksheet preview">
                  <tbody>
                    {previewRows.map((r, i) => (
                      <tr key={i} className={cx("border-b border-line", i === s.headerRow && "bg-blue-50 font-semibold", i < s.headerRow && "text-slate/60")}>
                        <td className="px-2 py-1 text-slate">{i + 1}</td>
                        {r.slice(0, 12).map((c, j) => (
                          <td key={j} className="max-w-40 truncate px-2 py-1">
                            {cellText(c)}
                            {c.formula && <span className="ml-1 text-warn" title="Formula: last saved result">ƒ</span>}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
            <div className="flex items-center justify-end gap-3">
              {plan.missingRequired.length > 0 && <p className="text-sm text-bad">Map the required fields: {plan.missingRequired.join(", ")}</p>}
              <Button variant="primary" disabled={plan.missingRequired.length > 0} onClick={() => setStep("preview")}>
                Preview rows
              </Button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (step === "preview") {
    const check = canConfirm(plan);
    const shown = plan.rows.filter((r) => (filter === "all" ? true : filter === "attention" ? r.status === "invalid" || r.status === "conflict" : r.status === filter)).slice(0, 300);
    const setExcluded = (rowIndex: number, ex: boolean) => update({ excluded: ex ? [...s.excluded, rowIndex] : s.excluded.filter((x) => x !== rowIndex) });
    const fields = TARGETS[s.recordType].filter((t) => s.mapping[t.key] !== null && s.mapping[t.key] !== undefined);
    return (
      <div>
        {fileHeader}
        <Card className="mb-4 p-4">
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filter rows">
            <FilterChip active={filter === "all"} onClick={() => setFilter("all")} label={`All rows (${plan.rows.length})`} />
            {(["new", "changed", "unchanged", "conflict", "invalid", "excluded"] as RowStatus[]).map((st) => (
              <FilterChip key={st} active={filter === st} onClick={() => setFilter(st)} label={`${STATUS_LABEL[st]} (${plan.counts[st]})`} tone={plan.counts[st] && (st === "conflict" || st === "invalid") ? "bad" : undefined} />
            ))}
            <span className="flex-1" />
            {plan.counts.invalid > 0 && (
              <Button size="sm" onClick={() => update({ excluded: [...new Set([...s.excluded, ...plan.rows.filter((r) => r.status === "invalid").map((r) => r.rowIndex)])] })}>
                Exclude all rows needing correction
              </Button>
            )}
          </div>
          {plan.blockers.map((b, i) => (
            <p key={i} className="mt-3 rounded-md bg-bad-bg px-3 py-2 text-sm text-bad" role="alert">
              {b}
            </p>
          ))}
          <p className="mt-3 text-xs text-slate">
            Rows missing from the file are left unchanged — a missing row is never treated as a deletion. Values you edited in Signal are not overwritten unless you choose the file's value.
          </p>
        </Card>
        <Card className="overflow-hidden">
          {shown.length === 0 ? (
            <Empty title="No rows in this view" />
          ) : (
            <Table label="Import preview">
              <thead className="border-b border-line">
                <tr>
                  <th className={th}>Row</th>
                  <th className={th}>Result</th>
                  <th className={th}>Record</th>
                  <th className={th}>Details</th>
                  <th className={th}>Include</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => (
                  <Fragment key={r.rowIndex}>
                    <tr className="border-b border-line">
                      <td className={cx(td, "tnum text-xs text-slate")}>{r.rowNumber}</td>
                      <td className={td}>
                        <Pill tone={STATUS_TONE[r.status]}>{STATUS_LABEL[r.status]}</Pill>
                      </td>
                      <td className={cx(td, "text-sm")}>
                        <div className="font-medium">{fields.filter((f) => f.required).map((f) => r.display[f.key]).filter(Boolean).join(" · ") || "—"}</div>
                        <div className="max-w-80 truncate text-xs text-slate">{fields.filter((f) => !f.required).slice(0, 3).map((f) => r.display[f.key]).filter(Boolean).join(" · ")}</div>
                      </td>
                      <td className={cx(td, "text-xs")}>
                        <RowDetails r={r} />
                        {r.status !== "excluded" && (r.status === "invalid" || r.status === "conflict" || r.diffs.length > 0) && (
                          <button type="button" className="mt-1 text-brand hover:underline" aria-expanded={expanded === r.rowIndex} onClick={() => setExpanded(expanded === r.rowIndex ? null : r.rowIndex)}>
                            {expanded === r.rowIndex ? "Close" : r.status === "invalid" ? "Correct values" : r.diffs.some((d) => d.manualEdit) ? "Choose values" : "Edit values"}
                          </button>
                        )}
                      </td>
                      <td className={td}>
                        <label className="inline-flex items-center gap-1.5 text-xs">
                          <input type="checkbox" checked={!s.excluded.includes(r.rowIndex)} onChange={(e) => setExcluded(r.rowIndex, !e.target.checked)} />
                          <span className="sr-only">Include row {r.rowNumber}</span>
                        </label>
                      </td>
                    </tr>
                    {expanded === r.rowIndex && (
                      <tr className="border-b border-line bg-slate-50/70">
                        <td colSpan={5} className="px-4 py-3">
                          <RowEditor
                            r={r}
                            fields={fields}
                            overrides={s.overrides[r.rowIndex] ?? {}}
                            resolutions={s.resolutions[r.rowIndex] ?? {}}
                            onOverride={(field, value) => update({ overrides: { ...s.overrides, [r.rowIndex]: { ...(s.overrides[r.rowIndex] ?? {}), [field]: value } } })}
                            onResolve={(field, choice) => update({ resolutions: { ...s.resolutions, [r.rowIndex]: { ...(s.resolutions[r.rowIndex] ?? {}), [field]: choice } } })}
                          />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </Table>
          )}
          {plan.rows.length > 300 && <p className="px-4 py-2 text-xs text-slate">Showing the first 300 rows in this view.</p>}
        </Card>
        <div className="mt-4 flex flex-wrap items-center justify-end gap-3">
          {check.reason && <p className={cx("text-sm", check.ok ? "text-slate" : "text-bad")}>{check.reason}</p>}
          <Button onClick={() => setStep("configure")}>Back to mapping</Button>
          <Button variant="primary" disabled={!check.ok || busy} onClick={confirm}>
            {busy ? "Importing…" : `Confirm import (${plan.counts.new} new, ${plan.counts.changed} changed)`}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <Card className="p-6">
      <h2 className="text-base font-semibold">Import complete</h2>
      {summary && (
        <ul className="mt-2 space-y-0.5 text-sm">
          <li>{summary.created} created, {summary.updated} updated, {summary.unchanged} unchanged, {summary.excluded} excluded.</li>
          {summary.keptSignalValues > 0 && <li>{summary.keptSignalValues} value{summary.keptSignalValues === 1 ? "" : "s"} edited in Signal kept.</li>}
          {summary.flaggedForReview > 0 && <li className="text-warn">{summary.flaggedForReview} formula result{summary.flaggedForReview === 1 ? "" : "s"} flagged for review.</li>}
        </ul>
      )}
      <p className="mt-2 text-xs text-slate">A backup was taken before the import. You can roll this import back from Import history.</p>
      <div className="mt-4 flex flex-wrap gap-2">
        {file.sheets.length > 1 && (
          <Button
            onClick={() => {
              const next = Math.min(s.sheetIndex + 1, file.sheets.length - 1);
              setS(initialSettings(file, next));
              setStep("configure");
            }}
          >
            Import another sheet from this file
          </Button>
        )}
        <Button onClick={() => { setStep("file"); setFile(null); setS(null); }}>Import another file</Button>
        <Button variant="primary" onClick={() => go({ page: "overview" })}>
          Go to overview
        </Button>
      </div>
    </Card>
  );
}

function FilterChip({ active, onClick, label, tone }: { active: boolean; onClick: () => void; label: string; tone?: "bad" }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cx("rounded-full border px-3 py-1 text-xs", active ? "border-brand bg-blue-50 font-medium text-brand" : "border-line bg-white text-slate hover:text-ink", tone === "bad" && !active && "text-bad")}
    >
      {label}
    </button>
  );
}

/** Formats a stored value for the preview: UK dates, money from minor units, percentages. */
function fmtVal(v: unknown, field?: string): string {
  if (v === null || v === undefined || v === "") return "blank";
  if (typeof v === "string" && isIsoDate(v)) return fmtDate(v);
  if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}T/.test(v)) return fmtTimestamp(v);
  if (typeof v === "number" && field && /Minor$/.test(field)) return (v / 100).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (typeof v === "number" && field === "completionPct") return `${v}%`;
  return String(v);
}

function RowDetails({ r }: { r: RowPlan }) {
  return (
    <div className="space-y-0.5">
      {r.errors.map((e, i) => (
        <p key={"e" + i} className="text-warn">{e}</p>
      ))}
      {r.conflicts.map((e, i) => (
        <p key={"c" + i} className="text-bad">{e}</p>
      ))}
      {r.diffs.slice(0, 4).map((d) => (
        <p key={d.field}>
          {d.label}: {fmtVal(d.current, d.field)} → {fmtVal(d.incoming, d.field)}
          {d.manualEdit && <span className="text-bad"> (edited in Signal{d.resolution ? `; ${d.resolution === "file" ? "use file" : "keep Signal"}` : ""})</span>}
        </p>
      ))}
      {r.diffs.length > 4 && <p className="text-slate">+{r.diffs.length - 4} more changes</p>}
      {r.warnings.map((w, i) => (
        <p key={"w" + i} className="text-slate">{w}</p>
      ))}
    </div>
  );
}

function RowEditor({
  r,
  fields,
  overrides,
  resolutions,
  onOverride,
  onResolve,
}: {
  r: RowPlan;
  fields: (typeof TARGETS)[RecordType];
  overrides: Record<string, string>;
  resolutions: Record<string, "file" | "signal">;
  onOverride: (field: string, value: string) => void;
  onResolve: (field: string, choice: "file" | "signal") => void;
}) {
  const manual = r.diffs.filter((d) => d.manualEdit);
  return (
    <div className="space-y-3">
      {manual.length > 0 && (
        <div>
          <p className="mb-1 text-xs font-medium">These values were edited in Signal after the last import. Choose which to keep:</p>
          {manual.map((d) => (
            <fieldset key={d.field} className="mb-1 flex flex-wrap items-center gap-3 text-xs">
              <legend className="sr-only">{d.label}</legend>
              <span className="w-36 font-medium">{d.label}</span>
              <label className="inline-flex items-center gap-1">
                <input type="radio" name={`${r.rowIndex}-${d.field}`} checked={(resolutions[d.field] ?? d.resolution) === "signal"} onChange={() => onResolve(d.field, "signal")} />
                Keep Signal: {fmtVal(d.current, d.field)}
              </label>
              <label className="inline-flex items-center gap-1">
                <input type="radio" name={`${r.rowIndex}-${d.field}`} checked={(resolutions[d.field] ?? d.resolution) === "file"} onChange={() => onResolve(d.field, "file")} />
                Use file: {fmtVal(d.incoming, d.field)}
              </label>
            </fieldset>
          ))}
        </div>
      )}
      <div>
        <p className="mb-1 text-xs font-medium">Correct values for this import (the original file is not changed):</p>
        <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
          {fields.map((f) => (
            <label key={f.key} className="text-xs">
              <span className="text-slate">{f.label}</span>
              <input
                className={cx(inputCls, "h-8 text-[13px]")}
                defaultValue={overrides[f.key] ?? r.display[f.key] ?? ""}
                onBlur={(e) => {
                  if (e.target.value !== (overrides[f.key] ?? r.display[f.key] ?? "")) onOverride(f.key, e.target.value);
                }}
              />
            </label>
          ))}
        </div>
      </div>
    </div>
  );
}

function History() {
  const { db, version, actor, toast } = useApp();
  const imports = useMemo(() => listImports(db), [db, version]);
  const [target, setTarget] = useState<string | null>(null);
  const [result, setResult] = useState<{ id: string; text: string } | null>(null);
  const imp = imports.find((i) => i.id === target);
  return (
    <>
      <Card className="overflow-hidden">
        {imports.length === 0 ? (
          <Empty title="No imports yet" />
        ) : (
          <Table label="Import history">
            <thead className="border-b border-line">
              <tr>
                <th className={th}>File</th>
                <th className={th}>Records</th>
                <th className={th}>Result</th>
                <th className={th}>Imported</th>
                <th className={th}><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {imports.map((i) => (
                <tr key={i.id} className="border-b border-line last:border-0">
                  <td className={td}>
                    <div className="font-medium">{i.fileName}</div>
                    <div className="text-xs text-slate">
                      {i.sheetName ? `Sheet "${i.sheetName}", header row ${(i.headerRow ?? 0) + 1}` : ""} · SHA-256 {i.fileSha256.slice(0, 12)}…
                    </div>
                  </td>
                  <td className={cx(td, "text-sm")}>{RECORD_TYPE_LABELS[i.recordType]}</td>
                  <td className={cx(td, "text-sm")}>
                    {i.summary.created} created, {i.summary.updated} updated
                    {i.status === "rolled_back" && (
                      <div className="text-xs text-slate">
                        Rolled back {fmtTimestamp(i.rolledBackAt!)}
                        {i.rollbackSummary && i.rollbackSummary.keptLaterEdits.length > 0 && ` · ${i.rollbackSummary.keptLaterEdits.length} later edit(s) kept`}
                      </div>
                    )}
                    {result?.id === i.id && <div className="text-xs text-ok">{result.text}</div>}
                  </td>
                  <td className={cx(td, "text-sm")}>
                    {fmtTimestamp(i.confirmedAt)}
                    <div className="text-xs text-slate">{i.confirmedBy}</div>
                  </td>
                  <td className={cx(td, "text-right")}>
                    {i.status === "confirmed" ? (
                      <Button size="sm" onClick={() => setTarget(i.id)}>
                        <RotateCcw size={14} aria-hidden /> Roll back
                      </Button>
                    ) : (
                      <Badge>Rolled back</Badge>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
      <Confirm
        open={!!imp}
        title="Roll back this import?"
        confirmLabel="Roll back"
        onCancel={() => setTarget(null)}
        onConfirm={() => {
          if (!imp) return;
          try {
            const r = rollbackImport(db, imp.id, actor);
            const text = `${r.reverted} value${r.reverted === 1 ? "" : "s"} restored, ${r.removed} record${r.removed === 1 ? "" : "s"} removed${r.keptLaterEdits.length ? `, ${r.keptLaterEdits.length} later edit(s) kept` : ""}.`;
            setResult({ id: imp.id, text });
            toast(`Import rolled back: ${text}`);
          } catch (e) {
            toast((e as Error).message, "error");
          }
          setTarget(null);
        }}
      >
        <p>Signal restores the values this import changed and removes records it created. Anything edited since the import is kept and listed, never silently reversed.</p>
      </Confirm>
    </>
  );
}
