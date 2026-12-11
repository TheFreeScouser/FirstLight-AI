import { useEffect, useState } from "react";
import { useApp } from "../state";
import { PageHeader } from "../Shell";
import { Badge, Button, Card, Confirm, Field, Modal, Table, Tabs, cx, inputCls, td, th } from "../components/ui";
import { saveSettings } from "../../db/repo";
import { CURRENCIES, DEFAULT_THRESHOLDS, REPORTING_FREQUENCIES, type RuleThresholds, type WorkspaceSettings } from "../../domain/types";
import { platform } from "../../platform";
import type { BackupEntry } from "../../storage/types";
import {
  backupNow,
  createWorkspace,
  deleteWorkspace,
  renameWorkspace,
  resetDemoWorkspace,
  restoreAsNewWorkspace,
  restoreReplacingWorkspace,
  validateBackup,
  type BackupValidation,
} from "../../storage/workspaces";
import { fmtDate, fmtTimestamp } from "../../domain/dates";

type STab = "profile" | "workspaces" | "appearance" | "data" | "rules" | "about";

export function Settings() {
  const { route, go } = useApp();
  const tab = (route.tab as STab) ?? "profile";
  return (
    <div className="pb-10">
      <PageHeader title="Settings" subtitle="Settings apply to the open workspace unless stated otherwise." />
      <div className="px-8">
        <Tabs<STab>
          label="Settings sections"
          value={tab}
          onChange={(t) => go({ page: "settings", tab: t })}
          tabs={[
            { id: "profile", label: "Profile and company" },
            { id: "workspaces", label: "Workspaces" },
            { id: "appearance", label: "Appearance" },
            { id: "data", label: "Backup and restore" },
            { id: "rules", label: "Finding rules" },
            { id: "about", label: "About and privacy" },
          ]}
        />
        <div className="max-w-4xl pt-6">
          {tab === "profile" && <Profile />}
          {tab === "workspaces" && <Workspaces />}
          {tab === "appearance" && <Appearance />}
          {tab === "data" && <Data />}
          {tab === "rules" && <Rules />}
          {tab === "about" && <About />}
        </div>
      </div>
    </div>
  );
}

function useSettingsDraft() {
  const { db, settings, actor, toast } = useApp();
  const [draft, setDraft] = useState<WorkspaceSettings>(settings);
  useEffect(() => setDraft(settings), [settings]);
  const save = (next: WorkspaceSettings = draft, quiet = false) => {
    saveSettings(db, next, actor);
    if (!quiet) toast("Settings saved");
  };
  return { draft, setDraft, save };
}

function Profile() {
  const { draft, setDraft, save } = useSettingsDraft();
  return (
    <Card className="space-y-4 p-5">
      <div className="grid gap-4 md:grid-cols-2">
        <Field label="Your name" hint="Shown on approvals and in the activity history.">
          {(id) => <input id={id} className={inputCls} value={draft.userName} onChange={(e) => setDraft({ ...draft, userName: e.target.value })} />}
        </Field>
        <Field label="Role">{(id) => <input id={id} className={inputCls} value={draft.userRole} onChange={(e) => setDraft({ ...draft, userRole: e.target.value })} />}</Field>
        <Field label="Company" hint="Printed on reports.">
          {(id) => <input id={id} className={inputCls} value={draft.companyName} onChange={(e) => setDraft({ ...draft, companyName: e.target.value })} />}
        </Field>
        <Field label="Default currency" hint="Used for new projects. Currencies are never added together without a rate.">
          {(id) => (
            <select id={id} className={inputCls} value={draft.defaultCurrency} onChange={(e) => setDraft({ ...draft, defaultCurrency: e.target.value as WorkspaceSettings["defaultCurrency"] })}>
              {CURRENCIES.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          )}
        </Field>
        <Field label="Default reporting frequency">
          {(id) => (
            <select id={id} className={inputCls} value={draft.reportingFrequency} onChange={(e) => setDraft({ ...draft, reportingFrequency: e.target.value as WorkspaceSettings["reportingFrequency"] })}>
              {REPORTING_FREQUENCIES.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          )}
        </Field>
      </div>
      <p className="text-xs text-slate">Dates use the UK format, weeks start on Monday and week numbers follow ISO 8601.</p>
      <div className="flex justify-end">
        <Button variant="primary" onClick={() => save()}>
          Save
        </Button>
      </div>
    </Card>
  );
}

function Workspaces() {
  const { registry, entry, db, session, switchWorkspace, reloadRegistry, reopen, toast, today, settings } = useApp();
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [company, setCompany] = useState("");
  const [rename, setRename] = useState(entry.name);
  const [confirm, setConfirm] = useState<"reset" | { delete: string } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => setRename(entry.name), [entry.name]);

  const create = async () => {
    if (!name.trim()) return;
    setBusy(true);
    try {
      const { entry: e, db: newDb } = await createWorkspace(platform.storage, { kind: "customer", name: name.trim(), companyName: company.trim(), userName: settings.userName });
      newDb.close();
      await reloadRegistry();
      setCreating(false);
      setName("");
      setCompany("");
      await switchWorkspace(e.id);
      toast(`Created "${e.name}" — an empty customer workspace`);
    } catch (err) {
      toast((err as Error).message, "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <Card className="overflow-hidden">
        <Table label="Workspaces">
          <thead className="border-b border-line">
            <tr>
              <th className={th}>Workspace</th>
              <th className={th}>Type</th>
              <th className={th}>Created</th>
              <th className={th}><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            {registry.map((w) => (
              <tr key={w.id} className="border-b border-line last:border-0">
                <td className={cx(td, "font-medium")}>
                  {w.name}
                  {w.id === entry.id && <span className="ml-2 text-xs font-normal text-brand">Open</span>}
                </td>
                <td className={td}>{w.kind === "demo" ? <Badge tone="amber">Demo (fictional data)</Badge> : <Badge tone="blue">Customer</Badge>}</td>
                <td className={cx(td, "text-sm")}>{fmtDate(w.createdAt.slice(0, 10))}</td>
                <td className={cx(td, "whitespace-nowrap text-right")}>
                  {w.id !== entry.id && (
                    <>
                      <Button size="sm" onClick={() => switchWorkspace(w.id)}>
                        Open
                      </Button>
                      <Button size="sm" variant="ghost" className="text-bad" onClick={() => setConfirm({ delete: w.id })}>
                        Delete
                      </Button>
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </Table>
      </Card>
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" onClick={() => setCreating(true)}>
          New customer workspace
        </Button>
        {entry.kind === "demo" && (
          <Button onClick={() => setConfirm("reset")}>Reset demo data</Button>
        )}
      </div>
      <Card className="p-5">
        <h2 className="mb-3 text-sm font-semibold">Open workspace</h2>
        <div className="flex items-end gap-2">
          <Field label="Name" className="flex-1">
            {(id) => <input id={id} className={inputCls} value={rename} onChange={(e) => setRename(e.target.value)} />}
          </Field>
          <Button
            disabled={!rename.trim() || rename === entry.name}
            onClick={async () => {
              await renameWorkspace(platform.storage, entry.id, rename.trim(), db);
              await reloadRegistry();
              toast("Workspace renamed");
            }}
          >
            Rename
          </Button>
        </div>
        <p className="mt-3 text-xs text-slate">
          Demo and customer workspaces are separate files. Sample data can never be imported into a customer workspace, and demo figures never appear in a customer report.
        </p>
      </Card>

      <Modal
        open={creating}
        onClose={() => setCreating(false)}
        title="New customer workspace"
        footer={
          <>
            <Button onClick={() => setCreating(false)}>Cancel</Button>
            <Button variant="primary" onClick={create} disabled={!name.trim() || busy}>
              Create empty workspace
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <p className="text-sm text-slate">The new workspace starts empty. Import your tracker or add projects by hand.</p>
          <Field label="Workspace name">{(id) => <input id={id} className={inputCls} value={name} onChange={(e) => setName(e.target.value)} autoFocus />}</Field>
          <Field label="Company name">{(id) => <input id={id} className={inputCls} value={company} onChange={(e) => setCompany(e.target.value)} />}</Field>
        </div>
      </Modal>

      <Confirm
        open={confirm === "reset"}
        title="Reset the demo workspace?"
        confirmLabel="Reset demo data"
        danger
        busy={busy}
        onCancel={() => setConfirm(null)}
        onConfirm={async () => {
          setBusy(true);
          try {
            await session.flush();
            const fresh = await resetDemoWorkspace(platform.storage, entry, db, today);
            fresh.close();
            await reopen();
            toast("Demo data reset. The previous demo contents were backed up.");
          } catch (e) {
            toast((e as Error).message, "error");
          } finally {
            setBusy(false);
            setConfirm(null);
          }
        }}
      >
        The demo projects, reports and imports are recreated with dates relative to today. Only the demo workspace is affected; a backup is taken first.
      </Confirm>
      <Confirm
        open={typeof confirm === "object" && confirm !== null}
        title="Delete this workspace?"
        confirmLabel="Delete workspace"
        danger
        onCancel={() => setConfirm(null)}
        onConfirm={async () => {
          if (typeof confirm !== "object" || !confirm) return;
          const target = registry.find((r) => r.id === confirm.delete);
          if (target) {
            const bytes = await platform.storage.readWorkspace(target.id);
            if (bytes) await platform.storage.createBackup({ workspaceId: target.id, workspaceName: target.name, reason: "manual" }, bytes);
            await deleteWorkspace(platform.storage, target.id);
            await reloadRegistry();
            toast(`Deleted "${target.name}". A backup was kept and can be restored from Backup and restore.`);
          }
          setConfirm(null);
        }}
      >
        The workspace is removed from this computer. A final backup is kept so it can be restored.
      </Confirm>
    </div>
  );
}

function Appearance() {
  const { draft, setDraft, save } = useSettingsDraft();
  const { systemReducedTransparency, backdropSupported } = useApp();
  const set = (patch: Partial<WorkspaceSettings>) => {
    const next = { ...draft, ...patch };
    setDraft(next);
    save(next, true);
  };
  return (
    <Card className="space-y-5 p-5">
      <fieldset>
        <legend className="mb-2 text-sm font-semibold">Transparency</legend>
        <div className="space-y-2 text-sm">
          {(
            [
              ["frosted", "Frosted glass", "The desktop shows softly through the window (Windows 11 Mica/Acrylic)."],
              ["reduced", "Reduced transparency", "A light, nearly solid finish with a faint tint."],
              ["opaque", "Opaque", "Solid backgrounds everywhere."],
            ] as const
          ).map(([v, label, hint]) => (
            <label key={v} className="flex items-start gap-2">
              <input type="radio" name="transparency" className="mt-1" checked={draft.transparency === v} onChange={() => set({ transparency: v })} />
              <span>
                <span className="font-medium">{label}</span>
                <span className="block text-xs text-slate">{hint}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <Field label={`Glass strength: ${draft.transparencyLevel}%`} hint="Tables stay more opaque than the window frame so figures remain easy to read.">
        {(id) => (
          <input
            id={id}
            type="range"
            min={0}
            max={100}
            step={5}
            disabled={draft.transparency !== "frosted"}
            value={draft.transparencyLevel}
            onChange={(e) => setDraft({ ...draft, transparencyLevel: Number(e.target.value) })}
            onPointerUp={() => save(draft, true)}
            onKeyUp={() => save(draft, true)}
            className="w-72 accent-brand"
          />
        )}
      </Field>
      <div className="space-y-1 text-xs text-slate">
        {systemReducedTransparency && <p className="text-warn">Windows is set to turn off transparency effects, so Signal uses reduced transparency.</p>}
        <p>
          {platform.kind === "browser"
            ? "Browser preview: the frosted backdrop is simulated with a built-in background image."
            : backdropSupported
              ? "The native Windows backdrop is active."
              : "This version of Windows does not offer a native backdrop, so Signal uses a solid background."}{" "}
          Signal never captures your screen and does not need screen-recording permission.
        </p>
      </div>
    </Card>
  );
}

function Data() {
  const { entry, db, session, reloadRegistry, reopen, switchWorkspace, toast, version } = useApp();
  const [location, setLocation] = useState("");
  const [backups, setBackups] = useState<BackupEntry[]>([]);
  const [candidate, setCandidate] = useState<{ bytes: Uint8Array; label: string; v: BackupValidation } | null>(null);
  const [replace, setReplace] = useState(false);
  const [busy, setBusy] = useState(false);

  const refresh = async () => setBackups(await platform.storage.listBackups());
  useEffect(() => {
    platform.storage.describeLocation().then(setLocation);
    refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entry.id, version]);

  const inspect = async (bytes: Uint8Array, label: string) => {
    const v = await validateBackup(bytes);
    setCandidate({ bytes, label, v });
    setReplace(false);
  };

  return (
    <div className="space-y-6">
      <Card className="space-y-3 p-5">
        <h2 className="text-sm font-semibold">Where your data is stored</h2>
        <p className="break-all font-mono text-xs text-slate">{location}</p>
        <p className="text-xs text-slate">
          Signal stores each workspace as a standard SQLite database in your Windows user profile. It is protected by your Windows account permissions and, where enabled, device encryption such as
          BitLocker. Signal does not add its own encryption. Nothing is sent over the network.
        </p>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="primary"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await session.flush();
                await backupNow(platform.storage, entry, db, "manual");
                await refresh();
                toast("Backup created");
              } catch (e) {
                toast((e as Error).message, "error");
              } finally {
                setBusy(false);
              }
            }}
          >
            Back up now
          </Button>
          <Button
            onClick={async () => {
              const where = await platform.saveFile(db.export(), `${entry.name} backup ${new Date().toISOString().slice(0, 10)}.signal-backup`, "backup");
              if (where) toast(`Backup exported: ${where}`);
            }}
          >
            Export backup file…
          </Button>
          <Button
            onClick={async () => {
              try {
                const f = await platform.openFile("backup");
                if (f) await inspect(f.bytes, f.name);
              } catch (e) {
                toast((e as Error).message, "error");
              }
            }}
          >
            Restore from file…
          </Button>
        </div>
      </Card>

      <Card className="overflow-hidden">
        <div className="border-b border-line px-5 py-3">
          <h2 className="text-sm font-semibold">Backups</h2>
          <p className="text-xs text-slate">Taken automatically once a day, before every import, restore or demo reset, and on request. The latest 10 are kept for each workspace. Restoring never changes a workspace unless you choose to replace it.</p>
        </div>
        {backups.length === 0 ? (
          <p className="px-5 py-4 text-sm text-slate">No backups yet.</p>
        ) : (
          <Table label="Backups">
            <tbody>
              {backups.map((b) => (
                <tr key={b.id} className="border-b border-line last:border-0">
                  <td className={cx(td, "text-sm")}>{fmtTimestamp(b.createdAt)}</td>
                  <td className={cx(td, "text-sm")}>{b.workspaceName}{b.workspaceId === entry.id && <span className="ml-1 text-xs text-brand">(open)</span>}</td>
                  <td className={cx(td, "text-sm text-slate")}>{{ automatic: "Automatic", "before-import": "Before import", "before-restore": "Before restore", "before-reset": "Before demo reset", manual: "Manual" }[b.reason]}</td>
                  <td className={cx(td, "tnum text-sm text-slate")}>{(b.sizeBytes / 1024).toFixed(0)} KB</td>
                  <td className={cx(td, "text-right")}>
                    <Button size="sm" onClick={async () => inspect(await platform.storage.readBackup(b.id), `Backup from ${fmtTimestamp(b.createdAt)}`)}>
                      Restore…
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>

      <Modal
        open={!!candidate}
        onClose={() => setCandidate(null)}
        title="Restore a backup"
        footer={
          candidate?.v.ok ? (
            <>
              <Button onClick={() => setCandidate(null)}>Cancel</Button>
              <Button
                variant={replace ? "danger" : "primary"}
                disabled={busy}
                onClick={async () => {
                  if (!candidate) return;
                  setBusy(true);
                  try {
                    if (replace) {
                      await session.flush();
                      await restoreReplacingWorkspace(platform.storage, entry, db.export(), candidate.bytes);
                      await reopen();
                      toast("Workspace replaced. The previous contents were kept as a recovery backup.");
                    } else {
                      const e = await restoreAsNewWorkspace(platform.storage, candidate.bytes);
                      await reloadRegistry();
                      await switchWorkspace(e.id);
                      toast(`Restored as a new workspace: ${e.name}`);
                    }
                    setCandidate(null);
                  } catch (e) {
                    toast(`Restore failed. Your current workspace is unchanged. ${(e as Error).message}`, "error");
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                {replace ? "Replace current workspace" : "Restore as new workspace"}
              </Button>
            </>
          ) : (
            <Button onClick={() => setCandidate(null)}>Close</Button>
          )
        }
      >
        {candidate && (
          <div className="space-y-3 text-sm">
            <p className="font-medium">{candidate.label}</p>
            {candidate.v.ok && candidate.v.info ? (
              <>
                <p className="text-ok">The backup passed its checks.</p>
                <ul className="text-slate">
                  <li>
                    Workspace: {candidate.v.info.name} ({candidate.v.info.kind === "demo" ? "demo" : "customer"})
                  </li>
                  <li>
                    {candidate.v.info.projects} projects, {candidate.v.info.milestones} milestones, {candidate.v.info.approvedReports} approved reports
                  </li>
                </ul>
                <label className="flex items-start gap-2">
                  <input type="checkbox" className="mt-1" checked={replace} onChange={(e) => setReplace(e.target.checked)} />
                  <span>
                    Replace the open workspace ({entry.name}) instead.
                    <span className="block text-xs text-slate">Its current contents are saved as a recovery backup first.</span>
                  </span>
                </label>
                {!replace && <p className="text-xs text-slate">By default the backup is restored into a new, separate workspace, so nothing you have now is changed.</p>}
              </>
            ) : (
              <div className="rounded-lg bg-bad-bg p-3 text-bad" role="alert">
                <p className="font-medium">This file cannot be restored.</p>
                <ul className="mt-1 list-disc pl-5">
                  {candidate.v.errors.map((e, i) => (
                    <li key={i}>{e}</li>
                  ))}
                </ul>
                <p className="mt-1 text-xs">Your workspaces have not been changed.</p>
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}

function Rules() {
  const { draft, setDraft, save } = useSettingsDraft();
  const t = draft.thresholds;
  const setT = (k: keyof RuleThresholds, v: number) => setDraft({ ...draft, thresholds: { ...t, [k]: v } });
  const num = (k: keyof RuleThresholds, label: string, hint: string, min = 0) => (
    <Field label={label} hint={hint}>
      {(id) => <input id={id} type="number" min={min} className={cx(inputCls, "w-32")} value={t[k]} onChange={(e) => setT(k, Math.max(min, Number(e.target.value) || 0))} />}
    </Field>
  );
  return (
    <Card className="space-y-4 p-5">
      <div className="grid gap-4 md:grid-cols-2">
        {num("slipDays", "Milestone slip (days)", "A forecast this many calendar days after baseline raises a finding.", 1)}
        {num("criticalSlipDays", "Critical slip (days)", "Slips this large put the project on the attention list.", 1)}
        {num("staleUpdateDays", "Stale update (days)", "A project not updated for this long is flagged as stale.", 1)}
        {num("decisionWindowDays", "Decision warning (days)", "Open decisions due within this window are flagged.", 0)}
        {num("significantChangePct", "Significant cost change (% of budget)", "A forecast final cost change larger than this since the last approved report is flagged.", 0)}
      </div>
      <div className="flex justify-between">
        <Button variant="ghost" onClick={() => setDraft({ ...draft, thresholds: DEFAULT_THRESHOLDS })}>
          Restore defaults
        </Button>
        <Button variant="primary" onClick={() => save()}>
          Save
        </Button>
      </div>
    </Card>
  );
}

function About() {
  const [version, setVersion] = useState("");
  useEffect(() => {
    platform.appVersion().then(setVersion, () => setVersion("unknown"));
  }, []);
  return (
    <Card className="space-y-3 p-5 text-sm">
      <p>
        <span className="font-semibold">Signal</span> by FirstLight AI · version {version}
      </p>
      {platform.kind === "desktop" && <p className="text-slate">Development build — code signing pending.</p>}
      <h2 className="pt-2 font-semibold">Privacy</h2>
      <ul className="list-disc space-y-1 pl-5 text-slate">
        <li>Signal works entirely offline. It makes no network requests and has no accounts.</li>
        <li>There is no telemetry, analytics or automatic crash reporting.</li>
        <li>Project names, financial values and spreadsheet contents are never written to diagnostic logs.</li>
        <li>Imported spreadsheets are read only. Macros are never run, formulas are never recalculated and external links are never followed.</li>
        <li>Files are only written where you choose, through the standard Save dialog.</li>
      </ul>
      <h2 className="pt-2 font-semibold">Updates</h2>
      <p className="text-slate">Signal does not update itself. FirstLight AI will tell you when a new version is available; install it manually after backing up your workspaces.</p>
    </Card>
  );
}
