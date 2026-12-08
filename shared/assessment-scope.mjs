import {createHash} from "node:crypto";

// Version this projection whenever the meaning of a scoped decision changes.
export const assessmentScopeVersion = 1;

function stableJSON(key, value) {
  if (value && typeof value === "object" && !Array.isArray(value))
    return Object.fromEntries(Object.entries(value).sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0));
  return value;
}

export function assessmentScopeHash(workspace, run) {
  const purposes = run.inventoryScope?.purposes ?? [];
  const all = run.inventoryScope?.mode !== "selected";
  const ids = new Set(purposes.map(p => p.id));
  const services = new Set(purposes.flatMap(p => [p.serviceId, p.serviceName]).map(s => s.trim().toLowerCase()));
  const inScope = item => all || ids.has(item.purposeId);
  const references = new Set((run.records ?? []).map(r => r.reference));
  const controls = (workspace.safeguards?.controls ?? []).filter(inScope);
  const controlIds = new Set(controls.map(c => c.id));
  const notices = workspace.consent?.notices ?? [], events = workspace.consent?.events ?? [];
  const linkedNotices = new Set(events.filter(e => references.has(e.id)).map(e => e.noticeId));
  const scopedNotices = notices.filter(n => inScope(n) || linkedNotices.has(n.id));
  const noticeIds = new Set(scopedNotices.map(n => n.id));
  const scopedEvents = events.filter(e => noticeIds.has(e.noticeId));
  const eventIds = new Set(scopedEvents.map(e => e.id));
  const scope = {
    assessmentScopeVersion, workspaceVersion:workspace.version, run,
    inventory:workspace.inventory.filter(p => all || ids.has(p.id)),
    controls, reviews:(workspace.safeguards?.reviews ?? []).filter(r => controlIds.has(r.controlId)),
    obligations:(workspace.obligations ?? []).filter(o => !o.purposeId || inScope(o)),
    notices:scopedNotices, events:scopedEvents, deliveries:(workspace.consent?.deliveries ?? []).filter(d => eventIds.has(d.eventId)),
    rightsCases:(workspace.rightsCases ?? []).filter(c => all || references.has(c.request.id) || services.has(c.request.service.trim().toLowerCase())),
    erasureJobs:(workspace.erasureJobs ?? []).filter(inScope),
  };
  return createHash("sha256").update(JSON.stringify(scope, stableJSON)).digest("hex");
}

export function changedAssessmentScopes(before, after) {
  if (after?.format !== "dpdp-privacy-workspace") return undefined;
  const previous = new Map((before?.assessments ?? []).map(run => [run.id, assessmentScopeHash(before,run)]));
  const changed = [];
  for (const run of after.assessments ?? []) {
    if (assessmentScopeHash(after,run) !== previous.get(run.id)) changed.push(run.id);
    previous.delete(run.id);
  }
  return changed.concat([...previous.keys()]);
}
