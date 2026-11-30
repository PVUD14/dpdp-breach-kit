import type { ResponseAction, ResponseState } from "./response";

export interface CorrectiveDetails {
  cause: string;
  safeguard: string;
  dueAt: string | null;
  evidence: string;
  verifier: string;
  verifiedAt: string | null;
}

export interface ClosureEvent {
  decision: "closed" | "reopened";
  at: string;
  role: string;
  reason: string;
  acceptance: string;
  outstanding: string[];
}

export function caseIsClosed(response: ResponseState): boolean {
  return response.closureEvents?.at(-1)?.decision === "closed";
}

export function actionRecord(task: ResponseAction): string {
  const fields = task.corrective;
  const lines = [`[${task.status}] ${task.description} | Owner role: ${task.ownerRole || "unassigned"} | Updated: ${task.updatedAt}`];
  if (fields) lines.push(`Cause: ${fields.cause || "unknown"} | Safeguard: ${fields.safeguard || "unknown"} | Due: ${fields.dueAt ?? "unscheduled"}`,
    `Evidence: ${fields.evidence || "unrecorded"} | Verified: ${fields.verifiedAt ? fields.verifiedAt + " by " + fields.verifier : "pending"}`);
  return lines.join("\n");
}

export function closureSummary(event: ClosureEvent): string {
  return [`${event.at} | ${event.decision} by ${event.role}: ${event.reason}`,
    ...(event.outstanding.length ? ["Accepted outstanding actions", ...event.outstanding, "Acceptance: " + event.acceptance] : [])].join("\n");
}

export function recordClosure(response: ResponseState, role: string, reason: string, acceptance: string, at: string): string | null {
  if (!role.trim() || !reason.trim()) return "Enter a responsible role and reason for the decision.";
  const reopening = caseIsClosed(response);
  const outstanding = reopening ? [] : response.actions.filter(action => action.status !== "done" || !action.corrective?.verifiedAt).map(actionRecord);
  if (outstanding.length && !acceptance.trim()) return "Describe why the outstanding actions can be accepted before closing.";
  (response.closureEvents ??= []).push({ decision: reopening ? "reopened" : "closed", role: role.trim(), reason: reason.trim(),
    acceptance: outstanding.length ? acceptance.trim() : "", at, outstanding });
  return null;
}

export function closureIssues(response: ResponseState): string[] {
  const errors: string[] = [];
  for (const task of response.actions) {
    const details = task.corrective;
    if (details?.verifiedAt && (task.status !== "done" || !details.evidence.trim() || !details.verifier.trim()))
      errors.push("Verified actions require completion, evidence and a verifier role.");
  }
  for (const [index, event] of (response.closureEvents ?? []).entries()) {
    if (event.decision !== (index % 2 === 0 ? "closed" : "reopened") || !event.role.trim() || !event.reason.trim())
      errors.push("Closure and reopening decisions must alternate and include a role and reason.");
    if (event.outstanding.length && (!event.acceptance.trim() || event.decision !== "closed"))
      errors.push("Outstanding risks require an explicit closure acceptance.");
  }
  return errors;
}
