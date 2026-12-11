// Core record types. Dates are ISO calendar dates ("YYYY-MM-DD"); timestamps are ISO-8601 UTC.
// Money is held in integer minor units (pence/cents). `null` always means "unknown / not recorded",
// which is distinct from zero.

export type IsoDate = string;
export type IsoTimestamp = string;

export const CURRENCIES = ["GBP", "EUR", "USD"] as const;
export type Currency = (typeof CURRENCIES)[number];

export const PROJECT_STATUSES = ["On track", "At risk", "Delayed", "On hold", "Completed"] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];

export const REPORTING_FREQUENCIES = ["Weekly", "Fortnightly", "Monthly"] as const;
export type ReportingFrequency = (typeof REPORTING_FREQUENCIES)[number];

export interface Project {
  id: string;
  reference: string;
  name: string;
  customer: string | null;
  manager: string | null;
  engineeringLead: string | null;
  description: string | null;
  startDate: IsoDate | null;
  plannedFinish: IsoDate | null;
  forecastFinish: IsoDate | null;
  actualFinish: IsoDate | null;
  approvedBudgetMinor: number | null;
  currency: Currency;
  completionPct: number | null;
  reportingFrequency: ReportingFrequency;
  status: ProjectStatus;
  lastUpdateAt: IsoTimestamp | null;
  notes: string | null;
  archivedAt: IsoTimestamp | null;
  createdAt: IsoTimestamp;
  updatedAt: IsoTimestamp;
}

export const MILESTONE_STATUSES = ["Planned", "In progress", "Complete", "Cancelled"] as const;
export type MilestoneStatus = (typeof MILESTONE_STATUSES)[number];

export interface Milestone {
  id: string;
  projectId: string;
  name: string;
  owner: string | null;
  baselineDate: IsoDate | null;
  forecastDate: IsoDate | null;
  actualDate: IsoDate | null;
  status: MilestoneStatus;
  notes: string | null;
  sortOrder: number;
  createdAt: IsoTimestamp;
  updatedAt: IsoTimestamp;
}

export type DateField = "baseline" | "forecast" | "actual";

export interface MilestoneDateChange {
  id: string;
  milestoneId: string;
  field: DateField;
  oldDate: IsoDate | null;
  newDate: IsoDate | null;
  changedBy: string;
  changeSource: "user" | "import" | "seed" | "rollback";
  changedAt: IsoTimestamp;
  reason: string | null;
}

export const PRIORITIES = ["High", "Medium", "Low"] as const;
export type Priority = (typeof PRIORITIES)[number];
export const ACTION_STATUSES = ["Open", "In progress", "Done", "Cancelled"] as const;
export type ActionStatus = (typeof ACTION_STATUSES)[number];

export interface Action {
  id: string;
  projectId: string;
  reference: string | null;
  title: string;
  owner: string | null;
  priority: Priority;
  dueDate: IsoDate | null;
  status: ActionStatus;
  evidence: string | null;
  comments: string | null;
  milestoneId: string | null;
  completedAt: IsoTimestamp | null;
  createdAt: IsoTimestamp;
  updatedAt: IsoTimestamp;
}

export const DECISION_STATUSES = ["Open", "Decided", "Withdrawn"] as const;
export type DecisionStatus = (typeof DECISION_STATUSES)[number];

export interface Decision {
  id: string;
  projectId: string;
  title: string;
  background: string | null;
  options: string | null;
  recommendation: string | null;
  financialImpactMinor: number | null;
  timingImpactDays: number | null;
  owner: string | null;
  requiredBy: IsoDate | null;
  context: string | null; // short line shown on the overview, e.g. "Booking closes Friday"
  status: DecisionStatus;
  finalDecision: string | null;
  decidedAt: IsoTimestamp | null;
  decidedBy: string | null;
  milestoneId: string | null;
  createdAt: IsoTimestamp;
  updatedAt: IsoTimestamp;
}

export interface DecisionEvent {
  id: string;
  decisionId: string;
  at: IsoTimestamp;
  by: string;
  event: string;
  detail: string | null;
}

export const PO_STATUSES = ["Approved", "Draft", "Cancelled"] as const;
export type PoStatus = (typeof PO_STATUSES)[number];

export interface PurchaseOrder {
  id: string;
  projectId: string;
  poNumber: string;
  supplier: string | null;
  category: string | null;
  description: string | null;
  valueMinor: number;
  currency: Currency;
  status: PoStatus;
  orderDate: IsoDate | null;
  createdAt: IsoTimestamp;
  updatedAt: IsoTimestamp;
}

/** An invoice or other actual cost. Negative amounts are credits. `poId` null = unmatched. */
export interface ActualCost {
  id: string;
  projectId: string;
  poId: string | null;
  invoiceRef: string;
  supplier: string | null;
  amountMinor: number;
  currency: Currency;
  invoiceDate: IsoDate | null;
  category: string | null;
  description: string | null;
  createdAt: IsoTimestamp;
  updatedAt: IsoTimestamp;
}

/** Remaining uncommitted forecast expenditure (not yet on an approved order). */
export interface CostForecast {
  id: string;
  projectId: string;
  description: string;
  category: string | null;
  amountMinor: number;
  currency: Currency;
  expectedMonth: string | null; // YYYY-MM
  createdAt: IsoTimestamp;
  updatedAt: IsoTimestamp;
}

export interface BudgetRevision {
  id: string;
  projectId: string;
  previousMinor: number | null;
  newMinor: number | null;
  reason: string | null;
  revisedAt: IsoTimestamp;
  revisedBy: string;
}

export const RISK_STATUSES = ["Open", "Closed"] as const;
export type RiskStatus = (typeof RISK_STATUSES)[number];

export interface Risk {
  id: string;
  projectId: string;
  description: string;
  owner: string | null;
  probability: number; // 1–5
  impact: number; // 1–5
  mitigation: string | null;
  residualProbability: number | null;
  residualImpact: number | null;
  dueDate: IsoDate | null;
  status: RiskStatus;
  createdAt: IsoTimestamp;
  updatedAt: IsoTimestamp;
}

export interface ActivityEntry {
  id: string;
  at: IsoTimestamp;
  actor: string;
  entityType: string;
  entityId: string | null;
  projectId: string | null;
  action: string;
  summary: string;
}

export type WorkspaceKind = "demo" | "customer";

export interface WorkspaceSettings {
  userName: string;
  userRole: string;
  companyName: string;
  defaultCurrency: Currency;
  reportingFrequency: ReportingFrequency;
  transparency: "frosted" | "reduced" | "opaque";
  transparencyLevel: number; // 0–100, how much backdrop shows through in frosted mode
  thresholds: RuleThresholds;
}

export interface RuleThresholds {
  /** Milestone slip (calendar days vs baseline) that raises a finding. */
  slipDays: number;
  /** Slip that counts as critical and puts a project on the attention list. */
  criticalSlipDays: number;
  /** A project update older than this many days is stale. */
  staleUpdateDays: number;
  /** Decisions due within this many days are "approaching". */
  decisionWindowDays: number;
  /** A change in forecast final cost above this percentage of budget is significant. */
  significantChangePct: number;
}

export const DEFAULT_THRESHOLDS: RuleThresholds = {
  slipDays: 1,
  criticalSlipDays: 14,
  staleUpdateDays: 14,
  decisionWindowDays: 7,
  significantChangePct: 5,
};
