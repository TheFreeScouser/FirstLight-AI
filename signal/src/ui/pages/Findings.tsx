import { useMemo, useState } from "react";
import { ArrowRight, Check } from "lucide-react";
import { useApp } from "../state";
import { PageHeader } from "../Shell";
import { Badge, Button, Card, Empty, Pill, Tabs } from "../components/ui";
import { acceptFinding, computeOverview } from "../../db/portfolio";
import { confirmReviewedValue } from "../../db/repo";
import { fmtShort } from "../../domain/dates";
import type { Finding, FindingCategory } from "../../domain/rules";

const CATEGORY_LABELS: Record<FindingCategory, string> = {
  schedule: "Schedule",
  finance: "Finance",
  actions: "Actions",
  decisions: "Decisions",
  freshness: "Stale updates",
  "data-quality": "Data quality",
};

const TAB_FOR_ENTITY: Record<string, string> = {
  project: "summary",
  milestone: "milestones",
  action: "actions",
  decision: "decisions",
  purchase_order: "budget",
  actual: "budget",
  forecast: "budget",
  risk: "risks",
};

/** One finding: what changed, why it matters, owner, date, evidence, next action and a source link. */
export function FindingCard({ f, compact }: { f: Finding; compact?: boolean }) {
  const { db, go, actor, toast } = useApp();
  const projectId = f.projectId ?? (f.source.entityType === "project" ? f.source.entityId : null);
  const isReview = f.rule === "imported-value-review";
  return (
    <Card className="p-4">
      <div className="flex flex-wrap items-start gap-2">
        <Pill tone={f.severity === "critical" ? "red" : f.severity === "warning" ? "amber" : "blue"}>
          {f.severity === "critical" ? "Critical" : f.severity === "warning" ? "Warning" : "Note"}
        </Pill>
        <Badge>{CATEGORY_LABELS[f.category]}</Badge>
        <h3 className="min-w-0 flex-1 basis-60 text-sm font-semibold text-ink">{f.title}</h3>
      </div>
      <div className="mt-2 space-y-1.5 text-sm">
        <p className="text-ink">{f.whatChanged}</p>
        {!compact && <p className="text-slate">{f.whyItMatters}</p>}
        <p>
          <span className="font-medium">Next: </span>
          {f.nextAction}
        </p>
        <p className="text-xs text-slate">
          {[f.owner ? `Owner: ${f.owner}` : "No owner recorded", f.date ? `Date: ${fmtShort(f.date)}` : null].filter(Boolean).join(" · ")}
        </p>
        {!compact && f.evidence.length > 0 && (
          <details className="text-xs text-slate">
            <summary className="cursor-pointer select-none">Evidence ({f.evidence.length})</summary>
            <ul className="mt-1 list-disc space-y-0.5 pl-5">
              {f.evidence.map((e, i) => (
                <li key={i}>{e}</li>
              ))}
            </ul>
          </details>
        )}
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        {projectId && (
          <Button size="sm" onClick={() => go({ page: "project", id: projectId, tab: TAB_FOR_ENTITY[f.source.entityType] ?? "summary" })}>
            Open source record <ArrowRight size={14} aria-hidden />
          </Button>
        )}
        {isReview ? (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              const field = f.key.split(":").slice(3).join(":");
              confirmReviewedValue(db, f.source.entityType, f.source.entityId, field, actor);
              toast("Value confirmed as correct");
            }}
          >
            <Check size={14} aria-hidden /> Value is correct
          </Button>
        ) : (
          <Button
            size="sm"
            variant="ghost"
            title="Hide this finding until its evidence changes"
            onClick={() => {
              acceptFinding(db, f, actor);
              toast("Finding accepted — it returns if the evidence changes");
            }}
          >
            <Check size={14} aria-hidden /> Accept
          </Button>
        )}
      </div>
    </Card>
  );
}

type FTab = "all" | FindingCategory;

export function Findings() {
  const { db, version, today, route } = useApp();
  const o = useMemo(() => computeOverview(db, today), [db, version, today]);
  const [tab, setTab] = useState<FTab>((route.tab as FTab) ?? "all");
  const list = tab === "all" ? o.openFindings : o.openFindings.filter((f) => f.category === tab);
  const count = (c: FindingCategory) => o.openFindings.filter((f) => f.category === c).length;
  const accepted = o.findings.length - o.openFindings.length;
  return (
    <div className="pb-10">
      <PageHeader
        title="Findings"
        subtitle="Signal checks the records in this workspace against the thresholds in Settings. Each finding states only what the records show."
      />
      <div className="px-8">
        <Tabs<FTab>
          label="Finding categories"
          value={tab}
          onChange={setTab}
          tabs={[
            { id: "all", label: "All", count: o.openFindings.length },
            ...(Object.keys(CATEGORY_LABELS) as FindingCategory[]).map((c) => ({ id: c, label: CATEGORY_LABELS[c], count: count(c) })),
          ]}
        />
        <div className="space-y-3 pt-5">
          {list.length === 0 ? (
            <Card>
              <Empty title="Nothing to review here">No open findings in this category.</Empty>
            </Card>
          ) : (
            list.map((f) => <FindingCard key={f.key} f={f} />)
          )}
          {accepted > 0 && <p className="text-xs text-slate">{accepted} accepted finding{accepted === 1 ? " is" : "s are"} hidden until the evidence changes.</p>}
        </div>
      </div>
    </div>
  );
}
