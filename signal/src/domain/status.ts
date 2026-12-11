// Portfolio counting rules. Documented in PRODUCT_REQUIREMENTS.md § "Status rules".
//
// Active project:        not archived AND recorded status is On track, At risk or Delayed.
//                        (On hold and Completed projects are not active.)
// Needs attention:       active AND (recorded status is At risk or Delayed
//                                    OR Signal has detected a critical finding:
//                                       forecast overspend, or a milestone slip ≥ the critical threshold).
//
// The recorded management status is what a person set. Detected warnings are kept separate and
// are always labelled as "Detected by Signal" in the interface.

import type { Project, ProjectStatus } from "./types";

export const ACTIVE_STATUSES: readonly ProjectStatus[] = ["On track", "At risk", "Delayed"];
export const ATTENTION_STATUSES: readonly ProjectStatus[] = ["At risk", "Delayed"];

export function isActive(p: Pick<Project, "status" | "archivedAt">): boolean {
  return !p.archivedAt && ACTIVE_STATUSES.includes(p.status);
}

export interface AttentionReason {
  source: "recorded-status" | "detected";
  label: string;
}

export function attentionReasons(
  p: Pick<Project, "status" | "archivedAt">,
  criticalFindingTitles: string[],
): AttentionReason[] {
  if (!isActive(p)) return [];
  const reasons: AttentionReason[] = [];
  if (ATTENTION_STATUSES.includes(p.status)) reasons.push({ source: "recorded-status", label: `Status recorded as ${p.status}` });
  for (const t of criticalFindingTitles) reasons.push({ source: "detected", label: t });
  return reasons;
}

export function needsAttention(p: Pick<Project, "status" | "archivedAt">, criticalFindingTitles: string[]): boolean {
  return attentionReasons(p, criticalFindingTitles).length > 0;
}

export type StatusTone = "green" | "amber" | "red" | "neutral" | "blue";

export function statusTone(s: ProjectStatus): StatusTone {
  switch (s) {
    case "On track":
      return "green";
    case "At risk":
      return "amber";
    case "Delayed":
      return "red";
    case "Completed":
      return "blue";
    default:
      return "neutral";
  }
}
