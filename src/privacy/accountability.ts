import type { PrivacyWorkspace } from "./model";
import { rightsDueAt } from "./rights";
import { activeHold, targetState } from "./retention";
import type { Incident } from "../core/types";
import { assessmentBlockers, assessmentSummary } from "./assessment";

export interface FollowUp {
  module: string;
  id: string;
  title: string;
  details: string;
}

export function accountability(workspace: PrivacyWorkspace, incident: Incident | null, when: number) {
  const requests: FollowUp[] = [], erasures: FollowUp[] = [], processors: FollowUp[] = [], evidence: FollowUp[] = [], delivery: FollowUp[] = [];
  for (const item of workspace.rightsCases ?? []) {
    const due = rightsDueAt(item);
    if (due && Date.parse(due) < when && !item.events.some(e => e.stage === "responded")) {
      requests.push({ module: "Rights and grievances", id: item.request.id, title: item.request.kind + " · " + item.request.id,
        details: item.request.service + " · due " + due + " · " + (item.events.at(-1)?.role || "Awaiting assignment") });
    }
  }
  for (const job of workspace.erasureJobs ?? []) for (const target of job.targets) {
    const state = targetState(job,target);
    if (state === "confirmed") continue;
    const item = { module: "Retention and erasure", id: job.id, title: target + " · " + job.scopeRef,
      details: [job.requestId && !job.binding ? "Request scope requires reconfirmation" : activeHold(job) ? "On hold" : state, job.owner, "due " + job.dueAt].join(" · ") };
    erasures.push(item);
    if (target.startsWith("Processor: ")) processors.push(item);
  }
  const records = workspace.consent;
  for (const event of records?.events ?? []) for (const dest of event.destinations) {
    const latest = records?.deliveries.filter(d => d.eventId === event.id && d.destination === dest)
      .sort((a,b) => Date.parse(a.at) - Date.parse(b.at)).at(-1);
    if (latest?.status === "confirmed") continue;
    evidence.push({ module: "Purpose notices and consent", id: event.id, title: dest + " · " + event.action,
      details: [event.id, latest?.status ?? "Awaiting confirmation", latest?.reference].filter(Boolean).join(" · ") });
  }
  for (const group of incident?.response?.deliveryGroups ?? []) {
    const unknown = group.targeted - group.delivered - group.failed;
    if (group.failed || unknown) delivery.push({ module: "Incident", id: group.group, title: group.group,
      details: [incident?.incidentId, group.failed + " failed", unknown + " unknown", group.reference].filter(Boolean).join(" · ") });
  }
  const todayIst = new Date(when + 330 * 60_000).toISOString().slice(0, 10);
  const assessments: FollowUp[] = [];
  const previousIds = new Set(workspace.assessments?.map(a => a.previousId));
  for (const run of workspace.assessments ?? []) {
    if (previousIds.has(run.id)) continue;
    const summary = assessmentSummary(run, todayIst, workspace.inventory);
    if (assessmentBlockers(run, todayIst, workspace.inventory, false, workspace).length || !run.signoff) assessments.push({ module: "Assessment", id: run.id,
      title: run.title + " · " + (run.profile.organisation || "Scope pending"),
      details: `${summary.unassessed} not assessed · ${summary.gaps} gaps · ${summary.pending} evidence reviews · ${summary.openFindings.length} open findings` });
  }
  for (const control of workspace.safeguards?.controls ?? []) {
    const latest = workspace.safeguards?.reviews.filter(r => r.controlId === control.id)
      .sort((a,b) => Date.parse(a.at) - Date.parse(b.at)).at(-1);
    const reviewDue = latest ? latest.due : control.due;
    if (latest?.outcome === "verified" && (!reviewDue || reviewDue > todayIst)) continue;
    const item = { module: "Safeguards and processors", id: control.id, title: control.control,
      details: [control.processor || "Internal", control.owner, latest?.outcome || "Awaiting review", reviewDue].filter(Boolean).join(" · ") };
    evidence.push(item);
    if (control.processor) processors.push(item);
  }
  for (const row of workspace.obligations ?? []) {
    if (row.result !== "undetermined" && row.reviewDue > todayIst) continue;
    evidence.push({ module: "Conditional obligations", id: row.id, title: row.kind + " · " + row.owner,
      details: [row.result, row.nextAction, "review " + row.reviewDue].join(" · ") });
  }
  return [
    { label: "Assessments requiring attention", unit: "assessments", rows: assessments },
    { label: "Overdue rights requests", unit: "requests", rows: requests },
    { label: "Unconfirmed erasure destinations", unit: "destinations", rows: erasures },
    { label: "Open processor actions", unit: "actions", rows: processors },
    { label: "Evidence awaiting review", unit: "items", rows: evidence },
    { label: "Unresolved delivery groups in the open incident", unit: "groups", rows: delivery },
  ];
}
