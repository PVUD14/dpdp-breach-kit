import { action, field, node, selectField } from "./privacyWorkspace";
import type { ReadinessContext } from "./privacyReadiness";
import { emptyAssessmentRecord, recordBinding, recordDefinitions, recordIssues, retentionCalculation, sdfCycle,
  type AssessmentRecord, type AssessmentRecordKind, type RecordField } from "../privacy/assessmentRecords";
import { legalSources, substantiveCommencement } from "../privacy/assessmentLaw";
import { assessmentQuestions } from "../privacy/assessmentCatalog";
import type { AssessmentRun } from "../privacy/assessment";
import { controlRetestIssues, sourceControls, sourceScopeChanged } from "../privacy/sourceImpact";
import { sourceImpactFields, sourceQueue } from "./privacySourceImpact";

export function replaceAssessmentRecord(run: AssessmentRun, record: AssessmentRecord): AssessmentRun {
  const previous = run.records?.find(r => r.id === record.id);
  const changed = sourceScopeChanged(previous, record);
  const resetControls = new Set(changed ? record.sourceImpact!.controlIds : []);
  const question = recordDefinitions[record.kind].questionId;
  const affected = new Set([question]);
  if (resetControls.size) for (const c of sourceControls(run)) if (resetControls.has(c.id)) affected.add(c.questionId);
  if (record.kind === "notice") ["consent", "withdrawal", "contact"].forEach(q => affected.add(q));
  if (record.kind === "retention") ["monitoring", "correction"].forEach(q => affected.add(q));
  if (record.kind === "verification") ["guardian", "consent"].forEach(q => affected.add(q));
  if (record.kind === "rights") ["correction", "grievance", "nomination", "contact"].forEach(q => affected.add(q));
  if (record.kind === "governance") ["sdf-governance", "dpia", "algorithms", "transfers"].forEach(q => affected.add(q));
  if (record.kind === "source") (record.values["affectedQuestions"] ?? "").split(",").map(q => q.trim()).forEach(q => affected.add(q));
  return { ...run, signoff: null, records: [...(run.records ?? []).filter(r => r.id !== record.id), record], answers: run.answers.map(a => affected.has(a.questionId)
    ? { ...a, ...(changed && a.checks ? { checks: a.checks.filter(c => !resetControls.has(c.id)) } : {}),
      status: a.status === "verified" ? "implemented" : a.status === "not_applicable" ? "unassessed" : a.status, reviewer: "", reviewedOn: "", reviewNote: "" } : a) };
}
export function assessmentRecordsView(host: HTMLElement, c: ReadinessContext, kind: AssessmentRecordKind, selectedId: string, navigate: (kind: AssessmentRecordKind, id: string) => void) {
  host.append(node("h3", "Readiness review records"), node("p", "Review the company's actual records and link evidence. Drafts can be saved as you work. Mark a record reviewed only after testing its contents; changing it reopens the affected questionnaire reviews."));
  const kinds = Object.keys(recordDefinitions) as AssessmentRecordKind[];
  const type = selectField(host, "Review area", kinds.map(k => [k, recordDefinitions[k].title])); type.id = "assessment-record-kind"; type.value = kind; type.dataset["navigation"] = "true";
  type.addEventListener("change", () => navigate(type.value as AssessmentRecordKind, ""));
  const entries = (c.run.records ?? []).filter(r => r.kind === kind), def = recordDefinitions[kind];
  const picker = selectField(host, "Saved review", [["", "New review"], ...entries.map((r): [string,string] => [r.id, r.reference + " · " + r.status])]);
  picker.id = "assessment-record-picker"; picker.value = selectedId; picker.dataset["navigation"] = "true";
  picker.addEventListener("change", () => navigate(kind, picker.value));
  const initial = entries.find(r => r.id === selectedId) ?? emptyAssessmentRecord(kind);
  if (kind === "source") {
    sourceQueue(host, c.run, id => navigate("source", id));
    const sources = node("details"); sources.open = true; sources.append(node("summary", "Official sources and commencement"), node("p", "Key Data Fiduciary duties are scheduled from " + substantiveCommencement + ". Consent Manager registration is a separate phase. Review later instruments and organisation-specific orders; this is not a live legal update service."));
    for (const source of legalSources) { const p = node("p"), link = node("a", source.title); link.href = source.url; link.target = "_blank"; link.rel = "noopener noreferrer"; p.append(link, document.createTextNode(" · reference " + source.id + " · " + source.version)); sources.append(p); }
    sources.append(node("p", "Use act, rules, corrigendum and commencement as the references for the four baseline reviews. The 2026 Order's official copy was inaccessible at the last product review; verify it independently. Add other orders using their instrument references.")); host.append(sources);
  }
  if (kind === "governance") host.append(node("p", "This product does not assess registration or operation as a Consent Manager. Record that role as not operated or link a separate specialist assessment. A twelve-month SDF cycle applies only following designation."));
  if (kind === "retention") host.append(node("p", "Dates are decision support for the recorded rule applicability. Calendar anniversaries use IST and clamp leap-day anniversaries to 28 February. Rule 8 inactivity timing is conditional; it is not a universal three-year retention policy. Keep start times and processing scope precise."));
  const form = node("form"); form.className = "assessment-record-form";
  const addInput = (label: string, value: string, id: string, multiline = false) => { const el = field(form, label, multiline); el.value = value; el.id = "assessment-record-" + id; if (el instanceof HTMLInputElement) el.type = "text"; return el; };
  const scope = selectField(form, "Processing purpose", [["", def.scoped ? "Choose a scoped activity" : "Organisation-wide review"], ...(c.run.inventoryScope?.purposes ?? []).map((p): [string,string] => [p.id, p.serviceName + " / " + p.purpose])]);
  if (initial.purposeId && !c.run.inventoryScope?.purposes.some(p => p.id === initial.purposeId)) {
    const old = node("option", initial.purposeId + " (previous scope — reassign or archive)"); old.value = initial.purposeId; scope.append(old);
  }
  scope.id = "assessment-record-purpose"; scope.value = initial.purposeId; scope.disabled = !def.scoped;
  const reference = addInput("Record reference (notice/request/event ID, exact processor or destination name, or external exercise reference)", initial.reference, "reference");
  reference.required = true;
  const linked = node("details"); linked.append(node("summary", "Operational references available"));
  const workspace = c.api.read();
  const available = kind === "notice" ? (workspace.consent?.notices ?? []).map(n => `${n.id} · ${n.language} / ${n.version} · ${n.purposeId}`)
    : kind === "rights" ? (workspace.rightsCases ?? []).map(r => `${r.request.id} · ${r.request.kind} · ${r.request.service}`)
    : kind === "verification" ? (workspace.consent?.events ?? []).filter(e => e.action === "grant").map(e => `${e.id} · notice ${e.noticeId}`)
    : kind === "retention" ? (workspace.erasureJobs ?? []).map(j => `${j.id} · ${j.purposeId}`)
    : kind === "processor" ? (c.run.inventoryScope?.purposes ?? []).flatMap(p => p.processors.map(x => `${x} · ${p.id}`))
    : kind === "transfer" ? (c.run.inventoryScope?.purposes ?? []).flatMap(p => p.destinations.map(x => `${x} · ${p.id}`)) : [];
  if (available.length) { const list = node("ul"); available.forEach(text => list.append(node("li", text))); linked.append(list); form.append(linked); }
  const inputs = new Map<string, HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>();
  for (const descriptor of def.fields as RecordField[]) {
    const value = initial.values[descriptor.key] ?? descriptor.options?.[0] ?? "";
    const el = descriptor.options ? selectField(form, descriptor.label, descriptor.options.map(o => [o, o.replaceAll("_", " ")]))
      : addInput(descriptor.label, value, descriptor.key, !descriptor.type);
    el.id = "assessment-record-" + descriptor.key; el.value = value;
    if (el instanceof HTMLInputElement) {
      if (descriptor.type === "date") el.type = "date";
      if (descriptor.type === "number") { el.type = "number"; el.min = "0"; el.step = "1"; }
      if (descriptor.type === "timestamp") el.placeholder = "2027-05-13T09:00:00+05:30";
    }
    inputs.set(descriptor.key, el);
  }
  const evidenceBox = node("fieldset"); evidenceBox.className = "assessment-selection"; evidenceBox.append(node("legend", "Evidence versions supporting this review"));
  const readImpact = kind === "source" ? sourceImpactFields(form, c.run, initial, c.today) : undefined;
  const evidence = (c.run.evidenceItems ?? []).map(e => {
    const label = node("label"), checkbox = node("input"); checkbox.type = "checkbox"; checkbox.value = e.id; checkbox.checked = initial.evidenceIds.includes(e.id);
    checkbox.id = "assessment-record-evidence-" + e.id; label.append(checkbox, document.createTextNode(e.title + " / " + e.version + " · review " + e.reviewDue)); evidenceBox.append(label); return checkbox;
  });
  if (!evidence.length) evidenceBox.append(node("p", "Add evidence versions in Evidence register first.")); form.append(evidenceBox);
  const reviewer = addInput("Reviewer role / name", initial.reviewer, "reviewer"), reviewed = addInput("Reviewed on", initial.reviewedOn, "reviewed-on") as HTMLInputElement,
    due = addInput("Review again by", initial.reviewDue, "review-due") as HTMLInputElement; reviewed.type = due.type = "date";
  const archiveReason = addInput("Reason for archiving (when replaced or no longer in scope)", initial.archiveReason ?? "", "archive-reason", true);
  const status = selectField(form, "Review status", [["draft", "Draft — still being checked"], ["reviewed", "Reviewed with linked evidence"], ["archived", "Archived — retained, does not satisfy current checks"]]); status.id = "assessment-record-status"; status.value = initial.status;
  const read = (): AssessmentRecord => ({ id: initial.id || crypto.randomUUID(), kind, purposeId: def.scoped ? scope.value : "", reference: reference.value.trim(), status: status.value as AssessmentRecord["status"],
    values: Object.fromEntries([...inputs].map(([key, input]) => [key, input.value.trim()])), binding: initial.binding,
    evidenceIds: evidence.filter(e => e.checked).map(e => e.value), reviewer: reviewer.value.trim(), reviewedOn: reviewed.value, reviewDue: due.value, archiveReason: archiveReason.value.trim() });
  const preview = node("div"); preview.className = "assessment-record-preview"; preview.setAttribute("aria-live", "polite");
  function showPreview() {
    const r = read(); preview.replaceChildren();
    if (kind === "retention") {
      const d = retentionCalculation(r, c.today); preview.append(node("h4", "Retention calculation"));
      const list = node("ul"); [...d.explanation, ...d.issues].forEach(t => list.append(node("li", t))); preview.append(list);
      if (d.minimumUntil) preview.append(node("p", "Recorded minimum retention ends: " + d.minimumUntil));
      if (d.candidateAt) preview.append(node("p", "Calculated review / erasure candidate: " + d.candidateAt + ". Confirm purpose, ongoing processing and any hold before dispatch."));
    } else if (kind === "governance") { const d = sdfCycle(r, c.today); if (d.due) preview.append(node("p", "Current SDF cycle ends: " + d.due)); d.issues.forEach(i => preview.append(node("p", i))); }
  }
  form.addEventListener("input", e => { if (e.target !== status) status.value = "draft"; });
  form.addEventListener("change", e => { if (e.target !== status) status.value = "draft"; });
  form.append(action("Check dates and calculations", showPreview), preview);
  const save = node("button", "Save review record"); save.type = "submit"; form.append(save);
  form.addEventListener("submit", event => {
    event.preventDefault(); const record = read(); record.binding = recordBinding(record, c.api.read());
    if (record.kind === "source") {
      const assignment = readImpact?.();
      if (assignment) record.sourceImpact = assignment;
      const changedVersion = initial.status === "reviewed" && record.values["version"] !== initial.values["version"];
      if (changedVersion) {
        c.api.say("Archive the earlier reviewed source first, then create a new source record for the changed version."); return;
      }
      if (!assignment && (initial.sourceImpact || record.values["change"] !== "no_change" && record.values["change"] !== initial.values["change"])) {
        c.api.say("Assign the source change to an owner, dates and affected controls or templates."); return;
      }
      if (sourceScopeChanged(initial, record) && (record.status !== "draft" || record.values["change"] !== "open")) {
        c.api.say("Save the changed source as an open draft before reviewing its impact."); return;
      }
      if (record.status === "reviewed" && assignment) {
        const issue = controlRetestIssues(c.run, record, record.reviewedOn)[0];
        if (issue) { c.api.say(issue); return; }
      }
    }
    if (record.kind === "source" && record.values["affectedQuestions"]?.trim() && record.values["affectedQuestions"].split(",").some(id => !assessmentQuestions.some(q => q.id === id.trim()))) { c.api.say("Use known question IDs for the source impact: " + assessmentQuestions.map(q => q.id).join(", ")); return; }
    c.commit(replaceAssessmentRecord(c.run, record), "Review record saved. Revisit the affected questionnaire after confirming the evidence.");
  });
  host.append(form);
  if (initial.id) {
    const issues = recordIssues(c.run, initial, c.today, workspace);
    host.append(node("h4", issues.length ? "Review follow-up" : "Record review is current"));
    const list = node("ul"); issues.forEach(i => list.append(node("li", i))); host.append(list);
  }
  host.append(node("p", "Store document references and fictional test identifiers here. Keep identity documents, government-request payloads and personal records in your authorised repository."));
}
