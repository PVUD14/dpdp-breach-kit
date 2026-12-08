import type { AssessmentRun } from "./assessment";
import type { PrivacyWorkspace } from "./model";
import { rightsDueAt } from "./rights";
import { activeHold, matchesService, targetState } from "./retention";
import { recordIssues, recordDefinitions, requiredSourceIds, isCurrentCatalogue, retentionCalculation, type AssessmentRecordKind } from "./assessmentRecords";
import { controlRetestIssues } from "./sourceImpact";

export interface AssessmentFollowUp {
  id: string; questionId: string; module: string; reference: string; owner: string; detail: string;
  state: "gap" | "follow_up" | "hold";
}
export function operationalAssessmentIssues(run: AssessmentRun, today: string, workspace: PrivacyWorkspace): AssessmentFollowUp[] {
  const result: AssessmentFollowUp[] = [], purposes = run.inventoryScope?.purposes ?? [], ids = new Set(purposes.map(p => p.id));
  const scoped = (purposeId: string) => ids.has(purposeId);
  const at = Date.parse(today + "T00:00:00+05:30"), end = at + 86_400_000;
  const add = (id: string, questionId: string, module: string, reference: string, owner: string, detail: string, state: AssessmentFollowUp["state"] = "gap") =>
    result.push({ id, questionId, module, reference, owner: owner || "Unassigned", detail, state });
  for (const item of workspace.rightsCases ?? []) {
    if (!purposes.some(p => matchesService(item.request.service, p))) continue;
    const response = item.events.find(e => e.stage === "responded" && Date.parse(e.at) < end), due = rightsDueAt(item);
    const question = item.request.kind === "grievance" ? "grievance" : item.request.kind === "nomination" ? "nomination" : item.request.kind === "access" ? "access" : "correction";
    if (due && Date.parse(due) < at && !response) add("rights-" + item.request.id, question, "Rights and grievances", item.request.id, item.events.at(-1)?.role ?? "", "Response overdue against the recorded " + (item.request.kind === "grievance" ? "published grievance period" : "internal target") + ": " + due);
    else if (!response) add("rights-" + item.request.id, question, "Rights and grievances", item.request.id, item.events.at(-1)?.role ?? "", "Request awaiting response" + (due ? "; target " + due : "; no internal target recorded"), "follow_up");
    if (response && !response.businessContact?.trim()) add("rights-contact-" + item.request.id, "contact", "Rights and grievances", item.request.id, response.role, "Imported/recorded response lacks business contact information. Preserve history and review a corrected response before reuse.");
  }
  for (const control of workspace.safeguards?.controls ?? []) {
    if (!scoped(control.purposeId)) continue;
    const latest = workspace.safeguards?.reviews.filter(r => r.controlId === control.id && Date.parse(r.at) < end).sort((a,b) => Date.parse(a.at) - Date.parse(b.at)).at(-1);
    if (!latest || latest.outcome !== "verified" || (latest.due || control.due) && (latest.due || control.due) <= today) add("safeguard-" + control.id, "security", "Safeguards and processors", control.id, control.owner,
      control.control + ": " + (latest?.outcome ?? "unreviewed") + (latest?.finding ? " — " + latest.finding : ""));
    if (control.processor && !control.contractRef.trim()) add("contract-" + control.id, "contracts", "Safeguards and processors", control.id, control.owner, "Processor safeguard has no agreement reference: " + control.processor);
  }
  for (const event of workspace.consent?.events ?? []) {
    const notice = workspace.consent?.notices.find(n => n.id === event.noticeId);
    if (!notice || !scoped(notice.purposeId) || Date.parse(event.at) >= end) continue;
    for (const destination of event.destinations) {
      // Only a later instruction for this destination supersedes its desired state.
      if (workspace.consent?.events.some(e => e.id !== event.id && e.subjectRef === event.subjectRef && e.destinations.includes(destination) && Date.parse(e.at) > Date.parse(event.at) && Date.parse(e.at) < end && workspace.consent?.notices.some(n => n.id === e.noticeId && n.purposeId === notice.purposeId))) continue;
      const last = workspace.consent?.deliveries.filter(d => d.eventId === event.id && d.destination === destination && Date.parse(d.at) < end).sort((a,b) => Date.parse(a.at) - Date.parse(b.at)).at(-1);
      if (last?.status === "confirmed") continue;
      add("consent-" + event.id + "-" + destination, event.action === "withdraw" ? "withdrawal" : "consent", "Purpose notices and consent", event.id, event.operator,
        `${event.action} to ${destination}: ${last?.status ?? "confirmation missing"}. Reconcile the actual destination state; this is not a determination of unlawful delay.`, event.action === "withdraw" || last?.status === "failed" ? "gap" : "follow_up");
    }
  }
  for (const job of workspace.erasureJobs ?? []) {
    if (!scoped(job.purposeId)) continue;
    if (job.requestId && !job.binding) add("erasure-binding-" + job.id, "retention", "Retention and erasure", job.id, job.owner, "Reconfirm the erasure scope against its verified request.");
    const remaining = job.targets.filter(t => targetState(job, t) !== "confirmed");
    if (!remaining.length) continue;
    if (activeHold(job)) { add("hold-" + job.id, "retention", "Retention and erasure", job.id, job.owner, "Active hold; review its authority and retention plan. Pending destinations: " + remaining.join(", "), "hold"); continue; }
    const failed = remaining.some(t => targetState(job, t) === "failed"), overdue = Date.parse(job.dueAt) < at;
    add("erasure-" + job.id, "retention", "Retention and erasure", job.id, job.owner, `${failed ? "Failed destination" : overdue ? "Erasure target overdue" : "Erasure in progress"}: ${remaining.join(", ")}; target ${job.dueAt}`, failed || overdue ? "gap" : "follow_up");
  }
  for (const row of workspace.obligations ?? []) if ((!row.purposeId || scoped(row.purposeId)) && (row.result === "undetermined" || row.reviewDue <= today || row.reviewedOn > today))
    add("obligation-" + row.id, row.kind === "exemption" ? "exceptions" : row.kind, "Conditional obligations", row.id, row.owner, row.kind + ": applicability unreviewed or review due; " + row.nextAction);
  return result;
}

export function assessmentRecordBlockers(run: AssessmentRun, today: string, workspace?: PrivacyWorkspace): string[] {
  if (!isCurrentCatalogue(run)) return [];
  const records = run.records ?? [], issues: string[] = [], purposes = run.inventoryScope?.purposes ?? [];
  const required = (kind: AssessmentRecordKind, purposeId: string, reference?: string, subtype?: string) => {
    const candidates = records.filter(r => r.status === "reviewed" && r.kind === kind && r.purposeId === purposeId && (reference === undefined || r.reference === reference) && (subtype === undefined || r.values["type"] === subtype));
    if (!candidates.some(r => !recordIssues(run, r, today, workspace).length)) issues.push(`Complete current evidence for ${recordDefinitions[kind].title.toLowerCase()}${purposeId ? " / " + (purposes.find(p => p.id === purposeId)?.purpose ?? purposeId) : ""}${reference ? " / " + reference : ""}.`);
  };
  for (const source of requiredSourceIds) required("source", "", source);
  for (const r of records) if (r.sourceImpact) issues.push(...controlRetestIssues(run, r, today));
  for (const r of records.filter(r => r.status !== "archived")) for (const issue of recordIssues(run, r, today, workspace)) issues.push(recordDefinitions[r.kind].title + " / " + r.reference + ": " + issue);
  if (run.profile.role === "outside_scope") return [...new Set(issues)];
  required("governance", "");
  const passes = (question: string, control: string, purposeId?: string) => run.answers.some(a => a.questionId === question && (!purposeId || a.purposeIds?.includes(purposeId)) && a.checks?.some(c => c.id === control && c.result === "pass"));
  const excluded = (question: string, purposeId: string) => run.answers.some(a => a.questionId === question && (a.status === "not_applicable" || a.purposeExclusions?.some(e => e.purposeId === purposeId && e.legalBasis && e.reason && e.retainedDuties && e.evidenceIds.length)));
  for (const p of purposes) {
    if (p.ground === "pending" || !p.groundReference.trim()) issues.push(p.purpose + ": resolve and evidence the processing ground.");
    if (!p.ownerRole.trim() || !p.retention.trim() || !p.categories.length || !p.systems.length) issues.push(p.purpose + ": complete its owner, data categories, systems and retention decision.");
    if (!excluded("retention", p.id)) required("retention", p.id);
    if (p.ground === "consent" && !excluded("notice", p.id)) {
      required("notice", p.id);
      const notices = workspace?.consent?.notices.filter(n => n.purposeId === p.id) ?? [];
      const latest = new Map<string, typeof notices[number]>();
      for (const n of notices) if (!latest.has(n.language) || Date.parse(n.at) >= Date.parse(latest.get(n.language)!.at)) latest.set(n.language, n);
      for (const n of latest.values()) required("notice", p.id, n.id);
    }
    if (!excluded("contracts", p.id)) for (const processor of p.processors) required("processor", p.id, processor);
    if (!excluded("transfers", p.id)) for (const destination of p.destinations.filter(d => !["india", "in"].includes(d.trim().toLowerCase()))) required("transfer", p.id, destination);
    if (passes("children", "law-child-consent", p.id)) required("verification", p.id, undefined, "parent");
    if (passes("guardian", "law-guardian-authority", p.id)) required("verification", p.id, undefined, "guardian");
    for (const c of workspace?.rightsCases ?? []) if (matchesService(c.request.service, p) && c.events.some(e => e.stage === "responded")) required("rights", p.id, c.request.id);
    for (const job of workspace?.erasureJobs ?? []) if (job.purposeId === p.id) {
      const plans = records.filter(r => r.status === "reviewed" && r.kind === "retention" && r.purposeId === p.id && [job.id, job.scopeRef].includes(r.reference) && !recordIssues(run, r, today, workspace).length);
      if (!plans.length) issues.push(job.id + ": review a retention record using the job ID or dataset reference " + job.scopeRef + ".");
      if (activeHold(job) && !plans.some(r => r.values["hold"] === "active")) issues.push(job.id + ": active erasure hold needs a current retention review with hold authority and review date.");
      if (!activeHold(job) && job.events.some(e => e.kind === "sent") && !plans.some(r => r.values["hold"] !== "active")) issues.push(job.id + ": erasure dispatch conflicts with the reviewed hold or lacks a current retention decision.");
      for (const plan of plans) {
        const calculation = retentionCalculation(plan, today);
        if (calculation.minimumUntil && (Date.parse(job.dueAt) < Date.parse(calculation.minimumUntil) || job.events.some(e => e.kind === "sent" && Date.parse(e.at) < Date.parse(calculation.minimumUntil!)))) issues.push(job.id + ": target or dispatch precedes the reviewed minimum retention date.");
      }
    }
  }
  if (passes("state", "law-government-requests")) required("government", "");
  return [...new Set(issues)];
}
