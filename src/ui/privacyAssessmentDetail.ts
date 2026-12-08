import { field, node, selectField } from "./privacyWorkspace";
import { controlsForQuestion } from "../privacy/assessmentCatalog";
import { approvedVersionUrl, detailedAnswerIssues, inventoryScopeChanged, invalidateAssessmentReviews, type EvidenceItem, type InventoryScope } from "../privacy/assessmentDetail";
import type { AssessmentAnswer, AssessmentRun } from "../privacy/assessment";
import type { ProcessingPurpose } from "../privacy/model";
import { isCurrentCatalogue } from "../privacy/assessmentRecords";

const input = (host: HTMLElement, label: string, value: string, id: string, multiline = false) => {
  const el = field(host, label, multiline); el.value = value; el.id = "assessment-" + id;
  if (el instanceof HTMLInputElement) el.type = "text";
  return el;
};
const date = (host: HTMLElement, label: string, value: string, id: string) => {
  const el = input(host, label, value, id) as HTMLInputElement; el.type = "date"; return el;
};
const choose = (host: HTMLElement, label: string, options: [string,string][], value: string, id: string) => {
  const el = selectField(host, label, options); el.value = value; el.id = "assessment-" + id; return el;
};
export function selection(host: HTMLElement, legend: string, options: [string,string][], selected: string[], id: string) {
  const box = node("fieldset"); box.className = "assessment-selection"; box.append(node("legend", legend));
  const fields = options.map(([value, label], i) => {
    const wrap = node("label"), check = node("input"); check.type = "checkbox"; check.value = value; check.checked = selected.includes(value); check.id = "assessment-" + id + "-" + i;
    wrap.append(check, document.createTextNode(label)); box.append(wrap); return check;
  });
  if (!fields.length) box.append(node("p", "No records available yet."));
  host.append(box); return () => fields.filter(f => f.checked).map(f => f.value);
}
export function scopeInventoryFields(form: HTMLElement, run: AssessmentRun, inventory: ProcessingPurpose[]) {
  form.append(node("h4", "Processing inventory in this assessment"));
  const mode = choose(form, "Inventory coverage", [["organisation", "All organisation purposes"], ["selected", "Selected processing purposes"]], run.inventoryScope?.mode ?? "organisation", "inventory-mode");
  const rationale = input(form, "Inventory scope rationale (explain any exclusions or empty inventory)", run.inventoryScope?.rationale ?? "", "inventory-rationale", true);
  const selected = selection(form, "Purposes for a selected scope", inventory.map(p => [p.id, p.serviceName + " / " + p.purpose]), run.inventoryScope?.purposes.map(p => p.id) ?? [], "scope-purpose");
  if (inventoryScopeChanged(run, inventory)) form.append(node("p", "The inventory has changed since this snapshot. Saving scope refreshes it and resets approvals."));
  const snapshot = node("details"); snapshot.append(node("summary", "Saved systems, processors and data flows"), node("pre", JSON.stringify(run.inventoryScope?.purposes ?? [], null, 2))); form.append(snapshot);
  return (): InventoryScope => ({ mode: mode.value as InventoryScope["mode"], rationale: rationale.value.trim(),
    purposes: structuredClone(mode.value === "organisation" ? inventory : inventory.filter(p => selected().includes(p.id))) });
}
export function detailedControlFields(form: HTMLElement, run: AssessmentRun, answer: AssessmentAnswer, today: string, invalidate: () => void) {
  form.append(node("h4", "Detailed control tests"), node("p", "Record the actual test outcome and link a current evidence version from the Evidence register. Tester and reviewer names entered here are self-reported."));
  const purposes = selection(form, "Processing purposes covered by this answer", (run.inventoryScope?.purposes ?? []).map(p => [p.id, p.serviceName + " / " + p.purpose]), answer.purposeIds ?? [], "answer-purpose");
  form.lastElementChild!.addEventListener("change", invalidate);
  const exclusions: (() => NonNullable<AssessmentAnswer["purposeExclusions"]>[number] | null)[] = [];
  if (isCurrentCatalogue(run) && run.inventoryScope?.purposes.length) {
    const section = node("details"); section.append(node("summary", "Review exclusions for activities not covered by this answer"), node("p", "Every scoped activity must be covered above or explicitly excluded here. Do not select both. Include the legal basis, facts and duties that continue to apply."));
    for (const p of run.inventoryScope.purposes) {
      const e = answer.purposeExclusions?.find(e => e.purposeId === p.id), box = node("fieldset"); box.append(node("legend", p.purpose));
      const label = node("label", "Exclude this activity for this question "), check = node("input"); check.type = "checkbox"; check.checked = Boolean(e); label.append(check); box.append(label);
      const basis = input(box, "Specific legal basis", e?.legalBasis ?? "", "exclude-" + p.id + "-basis"), reason = input(box, "Facts supporting the exclusion", e?.reason ?? "", "exclude-" + p.id + "-reason", true), duties = input(box, "Retained duties and limits", e?.retainedDuties ?? "", "exclude-" + p.id + "-duties", true);
      const evidence = selection(box, "Exclusion evidence", (run.evidenceItems ?? []).map(e => [e.id, e.title + " / " + e.version]), e?.evidenceIds ?? [], "exclude-" + p.id + "-evidence");
      box.addEventListener("input", invalidate); box.addEventListener("change", invalidate); section.append(box);
      exclusions.push(() => check.checked ? { purposeId: p.id, legalBasis: basis.value.trim(), reason: reason.value.trim(), retainedDuties: duties.value.trim(), evidenceIds: evidence() } : null);
    }
    form.append(section);
  }
  const rows = controlsForQuestion(answer.questionId, run.catalogVersion).map(c => {
    const value = answer.checks?.find(r => r.id === c.id), box = node("fieldset"); box.className = "assessment-control";
    box.append(node("legend", c.title), node("p", c.procedure), node("p", "Expected evidence: " + c.expectedEvidence));
    if (c.citation) box.append(node("p", `${c.id} · ${c.citation}`), node("p", `Applies when: ${c.condition}. Scheduled phase: ${c.effectiveFrom}. Review current sources and any exception.`));
    const state = choose(box, "Test result", [["not_tested", "Not tested"], ["pass", "Pass"], ["fail", "Fail"], ["not_applicable", "Not applicable — supported decision"]], value?.result ?? "not_tested", c.id + "-result");
    const tester = input(box, "Test performed by", value?.testedBy ?? "", c.id + "-tester");
    const tested = date(box, "Test date", value?.testedOn ?? "", c.id + "-date");
    const observation = input(box, "Test outcome / non-applicability rationale", value?.observation ?? "", c.id + "-observation", true);
    const basis = isCurrentCatalogue(run) ? input(box, "Specific legal basis if not applicable", value?.legalBasis ?? "", c.id + "-legal-basis") : null;
    const duties = isCurrentCatalogue(run) ? input(box, "Retained duties / limits if not applicable", value?.retainedDuties ?? "", c.id + "-retained-duties", true) : null;
    const evidence = selection(box, "Evidence versions used", (run.evidenceItems ?? []).map(e => [e.id,
      `${e.title} · ${e.version} · ${e.reviewDue <= today ? "review due" : (run.evidenceItems ?? []).some(o => o.supersedes === e.id) ? "superseded" : "current"}`]), value?.evidenceIds ?? [], c.id + "-evidence");
    box.addEventListener("input", invalidate); box.addEventListener("change", invalidate); form.append(box);
    return () => ({ id: c.id, result: state.value as "not_tested" | "pass" | "fail" | "not_applicable", testedBy: tester.value.trim(), testedOn: tested.value,
      observation: observation.value.trim(), evidenceIds: evidence(), ...(basis && duties ? { legalBasis: basis.value.trim(), retainedDuties: duties.value.trim() } : {}) });
  });
  const issues = detailedAnswerIssues(run, answer, today);
  if (issues.length) { const list = node("ul"); issues.forEach(i => list.append(node("li", i))); form.append(list); }
  return () => ({ checks: rows.map(read => read()), purposeIds: purposes(), ...(isCurrentCatalogue(run) ? { purposeExclusions: exclusions.map(read => read()).filter((v): v is NonNullable<typeof v> => v !== null) } : {}) });
}
export function evidenceRegister(host: HTMLElement, run: AssessmentRun, today: string, commit: (run: AssessmentRun, message: string) => boolean, say: (message: string) => void) {
  host.append(node("h3", "Versioned evidence register"), node("p", "Add references to evidence held in your approved repository. Each new version retains the earlier record. Selecting a local file computes a SHA-256 fingerprint; its contents are not added to the workspace."));
  const repositories = run.evidenceRepositories ?? [];
  const approvals = node("details");
  approvals.append(node("summary", "Approved evidence repositories"), node("p", "Record the repository path approved by your organisation. Include the tenant or project path when a host serves several organisations."));
  for (const repo of repositories) approvals.append(node("p", `${repo.baseUrl} · approved by ${repo.approvedBy} on ${repo.approvedOn}`));
  const approval = node("form");
  const base = input(approval, "Approved HTTPS repository base ending in /", "", "repository-base");
  const approver = input(approval, "Repository approval role", "", "repository-approver");
  const approvalDate = date(approval, "Repository approval date", today, "repository-date"); approvalDate.max = today;
  base.required = approver.required = approvalDate.required = true;
  const add = node("button", "Record repository approval"); add.type = "submit"; approval.append(add);
  approval.addEventListener("submit", event => {
    event.preventDefault();
    const repo = { baseUrl: base.value.trim(), approvedBy: approver.value.trim(), approvedOn: approvalDate.value };
    commit({ ...run, evidenceRepositories: [...repositories, repo] }, "Repository approval recorded.");
  });
  approvals.append(approval); host.append(approvals);
  const form = node("form");
  const previous = choose(form, "Supersedes evidence version", [["", "New evidence reference"], ...(run.evidenceItems ?? []).filter(e => !(run.evidenceItems ?? []).some(n => n.supersedes === e.id)).map((e): [string,string] => [e.id, e.title + " / " + e.version])], "", "evidence-supersedes");
  const title = input(form, "Evidence title", "", "register-title"), reference = input(form, "Repository / document reference", "", "register-reference");
  const version = input(form, "Version identifier", "", "register-version"), owner = input(form, "Evidence owner", "", "register-owner");
  const permalink = input(form, "Optional HTTPS permalink to this exact version", "", "register-permalink");
  const recorded = date(form, "Evidence version date", today, "register-date"), due = date(form, "Review this evidence by", "", "register-due");
  const hash = input(form, "SHA-256 fingerprint (optional)", "", "register-hash"); hash.readOnly = true;
  const file = input(form, "Optional file to fingerprint (maximum 25 MB)", "", "register-file") as HTMLInputElement; file.type = "file";
  let generation = 0, hashing = false;
  file.addEventListener("change", async () => {
    const current = ++generation, selected = file.files?.[0]; hash.value = ""; hashing = false;
    if (!selected) return;
    if (selected.size > 25_000_000) { say("Choose an evidence file no larger than 25 MB."); file.value = ""; return; }
    hashing = true; say("Computing evidence fingerprint locally…");
    try {
      const digest = await crypto.subtle.digest("SHA-256", await selected.arrayBuffer());
      if (current !== generation || !form.isConnected) return;
      hash.value = [...new Uint8Array(digest)].map(n => n.toString(16).padStart(2, "0")).join("");
      say("Fingerprint computed. Save this evidence version to keep it.");
    } catch { if (current === generation) say("Could not fingerprint the file. Choose it again before saving."); }
    finally { if (current === generation) hashing = false; }
  });
  previous.addEventListener("change", () => {
    const e = run.evidenceItems?.find(e => e.id === previous.value);
    if (e) { title.value = e.title; reference.value = e.reference; owner.value = e.owner; }
    reference.readOnly = Boolean(e);
  });
  const save = node("button", "Save evidence version"); save.type = "submit"; form.append(save);
  form.addEventListener("submit", e => {
    e.preventDefault();
    if (hashing || file.files?.length && !hash.value) { say("Wait for a valid fingerprint or clear the file selection before saving."); return; }
    const evidence: EvidenceItem = { id: crypto.randomUUID(), title: title.value.trim(), reference: reference.value.trim(), version: version.value.trim(), owner: owner.value.trim(),
      recordedOn: recorded.value, reviewDue: due.value, sha256: hash.value, supersedes: previous.value,
      ...(permalink.value.trim() ? { repositoryUrl: permalink.value.trim() } : {}) };
    const next = { ...run, evidenceItems: [...(run.evidenceItems ?? []), evidence] };
    commit(evidence.supersedes ? invalidateAssessmentReviews(next) : next, "Evidence version saved. Link it to the relevant control tests.");
  });
  host.append(form);
  for (const e of run.evidenceItems ?? []) {
    const entry = node("details"); entry.append(node("summary", e.title + " · " + e.version + ((run.evidenceItems ?? []).some(n => n.supersedes === e.id) ? " · superseded" : "")), node("pre", JSON.stringify(e, null, 2)));
    entry.dataset["evidenceId"] = e.id;
    if (e.repositoryUrl && approvedVersionUrl(e.repositoryUrl, repositories)) {
      const link = node("a", `Open ${e.title} · ${e.version} at ${new URL(e.repositoryUrl).hostname}`);
      link.href = e.repositoryUrl; link.target = "_blank"; link.rel = "noopener noreferrer"; entry.append(link);
    }
    const findings = run.findings.filter(f => f.evidenceIds?.includes(e.id));
    if (findings.length) entry.append(node("p", "Linked findings · " + findings.map(f => f.title).join(", ")));
    host.append(entry);
  }
}
