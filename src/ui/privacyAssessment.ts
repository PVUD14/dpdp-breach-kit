import { action, field, node, selectField, type PrivacyUI } from "./privacyWorkspace";
import { toIstDate } from "../core/time";
import { assessmentQuestions, assessmentCatalogVersion } from "../privacy/assessmentCatalog";
import { scopeInventoryFields, detailedControlFields, evidenceRegister, selection } from "./privacyAssessmentDetail";
import { findingEvidenceIssue, inventoryScopeChanged, invalidateAssessmentReviews } from "../privacy/assessmentDetail";
import { companyView, dashboardView, guidedView, planView, teamView, type ReadinessContext, type ReadinessTab } from "./privacyReadiness";
import { reconcileTeamReviews } from "../privacy/readiness";
import { assessmentRecordsView } from "./privacyAssessmentRecords";
import { workInbox } from "./workInbox";
import type { AssessmentRecordKind } from "../privacy/assessmentRecords";
import { answerLabels, assessmentBlockers, assessmentCalendar, assessmentCsv, assessmentReport, assessmentSummary, changeAssessmentProfile,
  effectiveAnswer, effectiveAssessmentAnswer, emptyAnswer, newAssessment, reassess, type AnswerStatus, type AssessmentAnswer,
  type AssessmentFinding, type AssessmentProfile, type AssessmentRun, type ImpactAssessment, type ImpactRisk } from "../privacy/assessment";

type Tab = "scope" | "questions" | "findings" | "dpia" | "report" | "evidence" | "records" | "inbox" | ReadinessTab;
type Download = (filename: string, text: string, mime: string) => void;
const tabs: [Tab, string][] = [["dashboard", "Readiness dashboard"], ["inbox", "Work inbox"], ["company", "Company profile"], ["guided", "Guided check"], ["plan", "Improvement plan"], ["team", "Team workspace"], ["scope", "1. Scope"], ["questions", "2. Questionnaire"], ["findings", "3. Findings & actions"],
  ["dpia", "4. DPIA"], ["report", "5. Report & reviews"], ["evidence", "Evidence register"], ["records", "Readiness records"]];
const findingLabels = { open: "Open", in_progress: "In progress", ready: "Ready for verification", closed: "Closed — verified" };

function textInput(form: HTMLElement, label: string, value: string, id: string, multiline = false, required = false) {
  const input = field(form, label, multiline); input.value = value; input.id = "assessment-" + id; input.required = required;
  if (input instanceof HTMLInputElement) input.type = "text";
  return input;
}
function dateInput(form: HTMLElement, label: string, value: string, id: string, required = false) {
  const input = textInput(form, label, value, id, false, required) as HTMLInputElement;
  input.type = "date"; return input;
}
function choice(form: HTMLElement, label: string, options: [string, string][], value: string, id: string) {
  const input = selectField(form, label, options); input.value = value; input.id = "assessment-" + id; return input;
}
function submit(form: HTMLFormElement, label: string, run: () => void) {
  const button = node("button", label); button.type = "submit"; button.className = "primary"; form.append(button);
  form.addEventListener("submit", event => { event.preventDefault(); run(); });
}
function card(title: string, text: string) {
  const item = node("div"); item.className = "assessment-stat"; item.append(node("strong", title), node("span", text)); return item;
}

export function createAssessmentModule(api: PrivacyUI, download: Download) {
  let selectedId = "", tab: Tab = "dashboard", selectedQuestion = assessmentQuestions[0]!.id;
  let selectedFinding = "", selectedRisk = "", unsaved = false;
  let selectedRecord = "", recordKind: AssessmentRecordKind = "governance";
  const today = () => toIstDate(Date.now());
  const mayLeave = () => (!unsaved && !api.externalDraft?.()) || window.confirm("Discard unsaved assessment form edits? Save the form first to keep them.");
  const save = (run: AssessmentRun, message: string) => {
    const workspace = api.read(), all = workspace.assessments ?? [];
    if (api.readOnly?.() || all.find(a => a.id === run.id)?.signoff) { api.say("This assessment is read-only. Use an editable round and an authorised editor account."); return false; }
    run = reconcileTeamReviews(all.find(a => a.id === run.id), run);
    if (api.write({ ...workspace, assessments: all.some(a => a.id === run.id) ? all.map(a => a.id === run.id ? run : a) : [...all, run] })) {
      unsaved = false; api.say(message); document.querySelector<HTMLElement>(".assessment-module h2")?.focus(); return true;
    }
    return false;
  };
  function navigate(next: Tab, host: HTMLElement) {
    if (!mayLeave()) return;
    unsaved = false; tab = next; render(host);
    host.querySelector<HTMLElement>("h2")?.focus();
  }
  function render(host: HTMLElement) {
    unsaved = false;
    host.replaceChildren(); host.className = "assessment-module";
    api.setDraftCheck?.(() => unsaved);
    const heading = node("h2", "Assessment"); heading.tabIndex = -1;
    host.append(heading, node("p", "Review your organisation's processing, record evidence, resolve findings and keep assessment rounds together."));
    const runs = api.read().assessments ?? [];
    let run = runs.find(a => a.id === selectedId) ?? runs.at(-1);
    if (run) selectedId = run.id;
    const toolbar = node("div"); toolbar.className = "assessment-toolbar";
    if (runs.length) {
      const picker = choice(toolbar, "Assessment round", runs.map(a => [a.id, a.title + " · " + (a.profile.organisation || "Scope pending")]), run!.id, "round");
      picker.addEventListener("change", () => {
        if (!mayLeave()) { picker.value = selectedId; return; }
        selectedId = picker.value; selectedFinding = ""; selectedRisk = ""; unsaved = false; render(host);
      });
    }
    const create = action("New assessment", () => {
      if (!mayLeave()) return;
      const fresh = newAssessment(crypto.randomUUID(), today()); selectedId = fresh.id; tab = "company";
      save(fresh, "Assessment created. Start with the organisation and scope.");
    }); create.disabled = Boolean(api.readOnly?.()); toolbar.append(create);
    host.append(toolbar);
    if (!run) {
      const empty = node("div"); empty.className = "assessment-empty";
      empty.append(node("h3", "Start with what your organisation does"),
        node("p", `${assessmentQuestions.length} review questions cover scope, notices, consent, safeguards, rights and conditional duties. Every question starts as not assessed.`),
        node("p", "Use role names and evidence references. Save each form, then export the privacy workspace to keep your work."));
      host.append(empty); return;
    }
    // Capture this round for all handlers in this render.
    const current = run;
    const restart = action("Start reassessment", () => {
      if (!mayLeave()) return;
      const next = reassess(current, crypto.randomUUID(), today()); selectedId = next.id; tab = "scope";
      selectedFinding = ""; selectedRisk = "";
      save(next, "New round created. Earlier records are retained; carried evidence needs a fresh review.");
    }); restart.disabled = Boolean(api.readOnly?.()); toolbar.append(restart);
    const s = assessmentSummary(current, today(), api.read().inventory, api.read());
    const stats = node("div"); stats.className = "assessment-stats";
    stats.append(card(`${s.verified + s.excluded}/${s.total}`, "Questions reviewed"), card(String(s.unassessed), "Not assessed"),
      card(String(s.gaps), "Gaps identified"), card(String(s.pending), "Evidence reviews pending"), card(String(s.openFindings.length), "Open findings"));
    if (tab !== "dashboard") {
      const overview = node("details"); overview.className = "assessment-overview"; overview.open = !["company", "guided"].includes(tab);
      overview.append(node("summary", `${s.verified + s.excluded}/${s.total} questions reviewed · ${s.unassessed} not assessed · ${s.openFindings.length} open actions`),
        stats, node("p", "Review coverage counts verified and reviewed non-applicable answers. It is not a compliance score.")); host.append(overview);
    }
    if (inventoryScopeChanged(current, api.read().inventory)) host.append(node("p", "Processing inventory changed since this assessment. Refresh the scope and review the controls before sign-off."));
    if (!["dashboard", "company", "guided"].includes(tab) && (s.reviewDue || s.sourceReviewDue || s.overdueFindings.length)) {
      const reminder = node("p", [s.reviewDue ? "Assessment review date is missing or due." : "", s.sourceReviewDue ? "Source review date is missing or due." : "",
        s.overdueFindings.length ? `${s.overdueFindings.length} corrective action(s) due or overdue.` : ""].filter(Boolean).join(" "));
      reminder.className = "assessment-reminder"; host.append(reminder);
    }
    if (current.signoff) host.append(node("p", `Signed off by ${current.signoff.reviewer} on ${current.signoff.date}. This round is read-only; start a reassessment to update it.`));
    const nav = node("nav"); nav.className = "assessment-tabs"; nav.setAttribute("aria-label", "Assessment sections");
    for (const [key,label] of tabs) { const button = action(label, () => navigate(key, host)); button.setAttribute("aria-pressed", String(key === tab)); nav.append(button); }
    host.append(nav);
    const panel = node("section"); host.append(panel);
    const commit = (next: AssessmentRun, message: string) => save({ ...next, signoff: null }, message);
    const context: ReadinessContext = { run: current, today: today(), api, commit, download,
      go(next, questionId, findingId) {
        if (!mayLeave() || !tabs.some(([key]) => key === next)) return;
        if (questionId) selectedQuestion = questionId;
        if (findingId) selectedFinding = findingId;
        unsaved = false; tab = next as Tab; render(host); host.querySelector<HTMLElement>("h2")?.focus();
      } };
    if (tab === "company") companyView(panel, context);
    if (tab === "dashboard") dashboardView(panel, context);
    if (tab === "guided") guidedView(panel, context, selectedQuestion);
    if (tab === "plan") planView(panel, context);
    if (tab === "team") teamView(panel, context, selectedQuestion);
    if (tab === "inbox") workInbox(panel, context, item => {
      if (item.recordId && item.recordKind) { selectedRecord = item.recordId; recordKind = item.recordKind; }
      context.go(item.section, item.question || "scope", item.findingId);
      if (item.evidenceId) {
        const entry = host.querySelector<HTMLDetailsElement>("[data-evidence-id=" + CSS.escape(item.evidenceId) + "]");
        if (entry) { entry.open = true; entry.querySelector("summary")?.focus(); }
      }
    }, (question, draft) => {
      context.go("team", question || "scope");
      const comment = host.querySelector<HTMLTextAreaElement>("[data-discussion-comment]");
      if (comment && !comment.matches(":disabled")) {
        comment.value = draft; comment.dispatchEvent(new Event("input", { bubbles: true })); comment.focus();
      }
    });
    if (tab === "scope") scopeView(panel, current, commit);
    if (tab === "questions") questionView(panel, current, host, commit);
    if (tab === "findings") findingsView(panel, current, host, commit);
    if (tab === "dpia") dpiaView(panel, current, host, commit);
    if (tab === "report") reportView(panel, current);
    if (tab === "evidence") evidenceRegister(panel, current, today(), commit, api.say);
    if (tab === "records") assessmentRecordsView(panel, context, recordKind, selectedRecord, (kind, id) => {
      if (!mayLeave()) return; recordKind = kind; selectedRecord = id; unsaved = false; render(host);
    });
    panel.addEventListener("input", event => { if (!(event.target as HTMLElement).closest('[data-external-discussion]') && (event.target as HTMLElement).dataset["navigation"] !== "true") unsaved = true; });
    panel.addEventListener("change", event => {
      if (!(event.target as HTMLElement).closest('[data-external-discussion]') && (event.target as HTMLElement).dataset["navigation"] !== "true") unsaved = true;
    });
    if (current.signoff || api.readOnly?.()) for (const form of panel.querySelectorAll("form")) {
      if (form.closest('[data-external-discussion]')) continue;
      const disabled = node("fieldset"); disabled.disabled = true;
      disabled.append(...Array.from(form.childNodes)); form.append(disabled);
    }
  }

  function scopeView(host: HTMLElement, run: AssessmentRun, commit: (next: AssessmentRun, message: string) => boolean) {
    host.append(node("h3", "Organisation and scope"), node("p", "Record the activities being assessed and the reason for your role decision. Changes to scope reset earlier evidence approvals."));
    const form = node("form"), p = run.profile;
    const title = textInput(form, "Assessment title", run.title, "title", false, true);
    const organisation = textInput(form, "Organisation", p.organisation, "organisation", false, true);
    const sector = textInput(form, "Sector / business activity", p.sector, "sector");
    const scope = textInput(form, "Assessment scope and boundaries", p.scope, "scope", true, true);
    const owner = textInput(form, "Assessment owner role", p.owner, "owner", false, true);
    const role = choice(form, "Reviewed processing role", [["undetermined", "Needs review"], ["fiduciary", "Data Fiduciary"], ["processor", "Data Processor"],
      ["both", "Both, for different activities"], ["outside_scope", "Outside scope — reviewer decision"]], p.role, "role");
    const basis = textInput(form, "Role and applicability rationale", p.roleBasis, "role-basis", true);
    const assessed = dateInput(form, "Assessment date", p.assessedOn, "assessed-on", true);
    const due = dateInput(form, "Next assessment review", p.nextReview, "next-review");
    const source = textInput(form, "Source / notification review reference", p.sourceReference, "source-reference", true);
    const sourceDate = dateInput(form, "Sources reviewed on", p.sourceReviewedOn, "source-reviewed");
    const sourceDue = dateInput(form, "Next source review", p.sourceReviewDue, "source-due");
    const inventoryScope = scopeInventoryFields(form, run, api.read().inventory);
    submit(form, "Save assessment scope", () => {
      const profile: AssessmentProfile = { organisation: organisation.value.trim(), sector: sector.value.trim(), scope: scope.value.trim(),
        owner: owner.value.trim(), role: role.value as AssessmentProfile["role"], roleBasis: basis.value.trim(), assessedOn: assessed.value,
        nextReview: due.value, sourceReference: source.value.trim(), sourceReviewedOn: sourceDate.value, sourceReviewDue: sourceDue.value };
      const snapshot = inventoryScope();
      let next = { ...changeAssessmentProfile(run, profile), title: title.value.trim(), inventoryScope: snapshot };
      if (JSON.stringify(run.inventoryScope) !== JSON.stringify(snapshot)) next = { ...invalidateAssessmentReviews(next), inventoryScope: snapshot };
      next.answers = next.answers.map(a => ({ ...a, purposeIds: (a.purposeIds ?? []).filter(id => snapshot.purposes.some(p => p.id === id)),
        ...(a.purposeExclusions ? { purposeExclusions: a.purposeExclusions.filter(e => snapshot.purposes.some(p => p.id === e.purposeId)) } : {}) }));
      // Records for removed activities stay available for explicit reassignment or archiving.
      commit(next, "Scope saved. Review the questionnaire for these activities.");
    });
    const sources = node("a", "Open assessment sources and review guidance"); sources.href = "./guide/assessment-sources.html"; sources.target = "_blank"; sources.rel = "noopener noreferrer";
    host.append(form, sources);
  }

  function questionView(host: HTMLElement, run: AssessmentRun, parent: HTMLElement, commit: (next: AssessmentRun, message: string) => boolean) {
    host.append(node("h3", "Questionnaire and evidence review"));
    const picker = choice(host, "Review question", assessmentQuestions.map(q => [q.id,
      q.area + " · " + q.question + " — " + answerLabels[effectiveAssessmentAnswer(run, run.answers.find(a => a.questionId === q.id), today(), api.read().inventory)]]), selectedQuestion, "question");
    picker.dataset["navigation"] = "true";
    picker.addEventListener("change", () => { if (!mayLeave()) { picker.value = selectedQuestion; return; } selectedQuestion = picker.value; unsaved = false; render(parent); });
    const q = assessmentQuestions.find(q => q.id === selectedQuestion)!;
    const answer = run.answers.find(a => a.questionId === q.id) ?? emptyAnswer(q.id);
    host.append(node("h4", q.question), node("p", "Source: " + q.source), node("p", "Suggested evidence: " + q.evidence));
    const form = node("form");
    const status = choice(form, "Answer status", (Object.keys(answerLabels) as (keyof typeof answerLabels)[]).filter(k => k !== "expired").map(k => [k, answerLabels[k]]), answer.status, "answer-status");
    const notes = textInput(form, "Answer and applicability reason", answer.notes, "answer-notes", true);
    const evidence = textInput(form, "Evidence reference", answer.evidence, "evidence");
    const version = textInput(form, "Evidence version", answer.evidenceVersion, "evidence-version");
    const evidenceDate = dateInput(form, "Evidence date", answer.evidenceDate, "evidence-date");
    const evidenceDue = dateInput(form, "Evidence review due", answer.evidenceDue, "evidence-due");
    const reviewer = textInput(form, "Evidence reviewer role", answer.reviewer, "evidence-reviewer");
    const reviewed = dateInput(form, "Evidence reviewed on", answer.reviewedOn, "evidence-reviewed");
    const reviewNote = textInput(form, "Reviewer conclusion", answer.reviewNote, "review-note", true);
    const requireReview = () => {
      const final = status.value === "verified" || status.value === "not_applicable";
      notes.required = status.value !== "unassessed";
      for (const control of [evidence, version, evidenceDate, evidenceDue, reviewer, reviewed, reviewNote]) control.required = final;
    };
    status.addEventListener("change", requireReview); requireReview();
    const invalidate = () => {
      if (status.value === "verified" || status.value === "not_applicable") {
        status.value = "implemented"; reviewer.value = ""; reviewed.value = ""; reviewNote.value = ""; requireReview();
      }
    };
    for (const control of [notes, evidence, version, evidenceDate, evidenceDue]) control.addEventListener("input", invalidate);
    const detail = detailedControlFields(form, run, answer, today(), invalidate);
    submit(form, "Save answer and evidence", () => {
      const next: AssessmentAnswer = { questionId: q.id, status: status.value as AnswerStatus, notes: notes.value.trim(), evidence: evidence.value.trim(),
        evidenceVersion: version.value.trim(), evidenceDate: evidenceDate.value, evidenceDue: evidenceDue.value,
        reviewer: reviewer.value.trim(), reviewedOn: reviewed.value, reviewNote: reviewNote.value.trim(), ...detail() };
      commit({ ...run, answers: [...run.answers.filter(a => a.questionId !== q.id), next] }, "Answer saved. Changes to evidence require fresh reviewer confirmation.");
    });
    host.append(form);
    if (answer.status === "gap" && !run.signoff) host.append(action("Create finding for this gap", () => {
      if (!mayLeave()) return;
      const finding: AssessmentFinding = { id: crypto.randomUUID(), questionId: q.id, title: q.question, severity: "medium", owner: run.profile.owner || "Unassigned role",
        due: run.profile.nextReview || today(), status: "open", action: answer.notes || "Record the corrective action", closureEvidence: "", verifiedBy: "", verifiedOn: "" };
      selectedFinding = finding.id; tab = "findings";
      commit({ ...run, findings: [...run.findings, finding] }, "Finding created. Confirm its owner, corrective action and due date.");
    }));
  }

  function findingsView(host: HTMLElement, run: AssessmentRun, parent: HTMLElement, commit: (next: AssessmentRun, message: string) => boolean) {
    host.append(node("h3", "Findings and corrective actions"), node("p", "Closing an action requires verification by a role different from its owner. Revisit the linked question to verify the control itself."));
    const picker = choice(host, "Finding", [["", "New finding"], ...run.findings.map((f): [string,string] => [f.id, f.title + " · " + findingLabels[f.status]])], selectedFinding, "finding");
    picker.dataset["navigation"] = "true";
    picker.addEventListener("change", () => { if (!mayLeave()) { picker.value = selectedFinding; return; } selectedFinding = picker.value; unsaved = false; render(parent); });
    const f = run.findings.find(f => f.id === selectedFinding);
    const form = node("form");
    const question = choice(form, "Related question", [["", "Assessment-wide finding"], ...assessmentQuestions.map((q): [string,string] => [q.id, q.question])], f?.questionId ?? "", "finding-question");
    const title = textInput(form, "Finding title", f?.title ?? "", "finding-title", false, true);
    const severity = choice(form, "Severity", [["low", "Low"], ["medium", "Medium"], ["high", "High"], ["critical", "Critical"]], f?.severity ?? "medium", "finding-severity");
    const owner = textInput(form, "Action owner role", f?.owner ?? "", "finding-owner", false, true);
    const due = dateInput(form, "Action due date", f?.due ?? "", "finding-due", true);
    const actionText = textInput(form, "Corrective action", f?.action ?? "", "finding-action", true, true);
    const state = choice(form, "Action status", Object.entries(findingLabels), f?.status ?? "open", "finding-status");
    const dependencies = textInput(form, "Dependency action IDs (one per line)", (f?.dependencies ?? []).join("\n"), "finding-dependencies", true);
    form.append(node("p", "Dependencies must be other actions in this round. Resolve them before closing this action. Suggested target dates are internal planning dates."));
    const evidence = textInput(form, "Closure evidence reference", f?.closureEvidence ?? "", "closure-evidence");
    const links = node("div"), evidenceItems = run.evidenceItems ?? [];
    const linkedIds = selection(links, "Evidence register versions for this finding", evidenceItems.map(e => [e.id, `${e.title} · ${e.reference} · ${e.version}`]), f?.evidenceIds ?? [], "finding-evidence");
    form.append(links);
    if (f?.status === "closed") {
      const issue = findingEvidenceIssue(run, f.evidenceIds, f.verifiedOn, today());
      if (issue) form.append(node("p", issue));
    }
    const verifiedBy = textInput(form, "Closure verifier role", f?.verifiedBy ?? "", "closure-verifier");
    const verifiedOn = dateInput(form, "Closure verified on", f?.verifiedOn ?? "", "closure-date");
    const invalidate = () => { if (state.value === "closed") { state.value = "ready"; verifiedBy.value = ""; verifiedOn.value = ""; } };
    for (const control of [title, owner, actionText, evidence, links, due, severity, question, dependencies]) { control.addEventListener("input", invalidate); control.addEventListener("change", invalidate); }
    submit(form, "Save finding", () => {
      const evidenceIds = linkedIds();
      if (state.value === "closed") {
        const issue = findingEvidenceIssue(run, evidenceIds, verifiedOn.value, today());
        if (issue) { api.say(issue); return; }
      }
      const next: AssessmentFinding = { id: f?.id ?? crypto.randomUUID(), questionId: question.value, title: title.value.trim(), severity: severity.value as AssessmentFinding["severity"],
        owner: owner.value.trim(), due: due.value, action: actionText.value.trim(), status: state.value as AssessmentFinding["status"],
        closureEvidence: evidence.value.trim(), verifiedBy: verifiedBy.value.trim(), verifiedOn: verifiedOn.value,
        ...(evidenceIds.length ? { evidenceIds } : {}),
        ...(f?.origin ? { origin: f.origin } : {}), dependencies: [...new Set(dependencies.value.split(/\r?\n/).map(s => s.trim()).filter(Boolean))] };
      selectedFinding = next.id;
      commit({ ...run, findings: [...run.findings.filter(f => f.id !== next.id), next] }, "Finding saved.");
    });
    host.append(form);
    const list = node("ul");
    for (const item of run.findings) list.append(node("li", `${item.id}: ${item.title} · ${item.severity} · ${findingLabels[item.status]} · ${item.owner} · due ${item.due}`));
    if (list.children.length) host.append(list);
  }

  function dpiaView(host: HTMLElement, run: AssessmentRun, parent: HTMLElement, commit: (next: AssessmentRun, message: string) => boolean) {
    const d = run.dpia;
    host.append(node("h3", "Data Protection Impact Assessment"), node("p", "Record whether a DPIA is needed for this scope, then assess risks to individuals and document the review decision. Risk ratings are internal priorities."));
    const form = node("form");
    const applicability = choice(form, "DPIA applicability", [["undetermined", "Needs review"], ["required", "Required / undertaken for this scope"], ["not_required", "Not required — reviewer decision"]], d.applicability, "dpia-applicability");
    const basis = textInput(form, "DPIA applicability rationale", d.basis, "dpia-basis", true);
    const processing = textInput(form, "Processing description", d.processing, "dpia-processing", true);
    const purposes = textInput(form, "Purposes and expected benefits", d.purposes, "dpia-purposes", true);
    const necessity = textInput(form, "Necessity, alternatives and proportionality", d.necessity, "dpia-necessity", true);
    const flows = textInput(form, "Data flows, recipients and lifecycle", d.dataFlows, "dpia-flows", true);
    const consultation = textInput(form, "Consultation findings / reason consultation was not undertaken", d.consultation, "dpia-consultation", true);
    const decision = choice(form, "DPIA review decision", [["draft", "Draft"], ["revise", "Changes required"], ["approved", "Approved by reviewer"]], d.decision, "dpia-decision");
    const reviewer = textInput(form, "DPIA reviewer role", d.reviewer, "dpia-reviewer");
    const reviewed = dateInput(form, "DPIA reviewed on", d.reviewedOn, "dpia-reviewed");
    const due = dateInput(form, "Next DPIA review", d.reviewDue, "dpia-due");
    const invalidate = () => { if (decision.value === "approved") { decision.value = "draft"; reviewer.value = ""; reviewed.value = ""; } };
    for (const control of [applicability, basis, processing, purposes, necessity, flows, consultation]) { control.addEventListener("input", invalidate); control.addEventListener("change", invalidate); }
    const readReview = (): ImpactAssessment => ({ ...d, applicability: applicability.value as ImpactAssessment["applicability"], basis: basis.value.trim(),
        processing: processing.value.trim(), purposes: purposes.value.trim(), necessity: necessity.value.trim(), dataFlows: flows.value.trim(), consultation: consultation.value.trim(),
        decision: decision.value as ImpactAssessment["decision"], reviewer: reviewer.value.trim(), reviewedOn: reviewed.value, reviewDue: due.value });
    submit(form, "Save DPIA review", () => {
      const risk = readRisk();
      const changedRisk = Boolean(risk.description || risk.owner || risk.mitigation || risk.evidence) && JSON.stringify(risk) !== JSON.stringify(r);
      if (changedRisk && !riskForm.reportValidity()) return;
      const dpia = changedRisk ? withRisk(readReview(), risk) : readReview();
      if (changedRisk) selectedRisk = risk.id;
      commit({ ...run, dpia }, changedRisk ? "DPIA and risk saved together. Review the updated risk before approving the DPIA." : "DPIA review saved.");
    });
    host.append(form, node("h4", "Risks to individuals"));
    const picker = choice(host, "DPIA risk", [["", "New risk"], ...d.risks.map((r): [string,string] => [r.id, r.description])], selectedRisk, "risk");
    picker.dataset["navigation"] = "true";
    picker.addEventListener("change", () => { if (!mayLeave()) { picker.value = selectedRisk; return; } selectedRisk = picker.value; unsaved = false; render(parent); });
    const r = d.risks.find(r => r.id === selectedRisk), riskForm = node("form");
    const description = textInput(riskForm, "Risk to individuals", r?.description ?? "", "risk-description", true, true);
    const levels: [string,string][] = [["1", "1 — Very low"], ["2", "2 — Low"], ["3", "3 — Moderate"], ["4", "4 — High"], ["5", "5 — Very high"]];
    const impact = choice(riskForm, "Initial impact", levels, String(r?.impact ?? 3), "risk-impact");
    const likelihood = choice(riskForm, "Initial likelihood", levels, String(r?.likelihood ?? 3), "risk-likelihood");
    const mitigation = textInput(riskForm, "Mitigation / acceptance rationale", r?.mitigation ?? "", "risk-mitigation", true);
    const residualImpact = choice(riskForm, "Residual impact", levels, String(r?.residualImpact ?? 3), "risk-residual-impact");
    const residualLikelihood = choice(riskForm, "Residual likelihood", levels, String(r?.residualLikelihood ?? 3), "risk-residual-likelihood");
    const owner = textInput(riskForm, "Risk owner role", r?.owner ?? "", "risk-owner", false, true);
    const resolution = choice(riskForm, "Risk decision", [["open", "Open"], ["mitigated", "Mitigation verified"], ["accepted", "Residual risk accepted for review"]], r?.decision ?? "open", "risk-decision");
    const evidence = textInput(riskForm, "Risk evidence reference", r?.evidence ?? "", "risk-evidence");
    const riskId = r?.id ?? crypto.randomUUID();
    const readRisk = (): ImpactRisk => ({ id: riskId, description: description.value.trim(), impact: Number(impact.value), likelihood: Number(likelihood.value),
        mitigation: mitigation.value.trim(), residualImpact: Number(residualImpact.value), residualLikelihood: Number(residualLikelihood.value), owner: owner.value.trim(),
        decision: resolution.value as ImpactRisk["decision"], evidence: evidence.value.trim() });
    const withRisk = (review: ImpactAssessment, risk: ImpactRisk): ImpactAssessment => ({ ...review,
      risks: [...d.risks.filter(r => r.id !== risk.id), risk], decision: "draft", reviewer: "", reviewedOn: "" });
    submit(riskForm, "Save DPIA risk", () => {
      if (!form.reportValidity()) return;
      const next = readRisk();
      selectedRisk = next.id;
      commit({ ...run, dpia: withRisk(readReview(), next) }, "DPIA details and risk saved. DPIA approval needs a fresh review.");
    });
    host.append(riskForm);
    for (const risk of d.risks) host.append(node("p", `${risk.description} · initial ${risk.impact * risk.likelihood}/25 → residual ${risk.residualImpact * risk.residualLikelihood}/25 · ${risk.decision}`));
  }

  function reportView(host: HTMLElement, run: AssessmentRun) {
    const prior = api.read().assessments?.find(a => a.id === run.previousId), report = assessmentReport(run, today(), prior, api.read().inventory, api.read());
    host.append(node("h3", "Report and recurring review"), node("p", `Question catalogue ${run.catalogVersion}. Current catalogue ${assessmentCatalogVersion}. Source review and reminders are tracked locally.`));
    const actions = node("div"); actions.className = "assessment-report-actions";
    actions.append(action("Download assessment report", () => download("assessment-report.txt", report, "text/plain;charset=utf-8")),
      action("Export questions and findings (CSV)", () => download("assessment-findings.csv", assessmentCsv(run, today(), api.read().inventory, api.read()), "text/csv;charset=utf-8")),
      action("Download review reminders", () => download("assessment-reminders.ics", assessmentCalendar(run, today()), "text/calendar;charset=utf-8")),
      action("Print / Save as PDF", () => {
        document.body.classList.add("assessment-printing");
        const cleanup = () => document.body.classList.remove("assessment-printing");
        window.addEventListener("afterprint", cleanup, { once: true });
        try { window.print(); } finally { cleanup(); }
      }));
    host.append(actions);
    host.append(node("p", "Import the reminders file into your calendar to receive reminders. The application does not send background notifications."));
    if (prior) {
      host.append(node("h4", "Changes since " + prior.title));
      const list = node("ul");
      for (const q of assessmentQuestions) {
        const before = effectiveAnswer(prior.answers.find(a => a.questionId === q.id), today()), after = effectiveAnswer(run.answers.find(a => a.questionId === q.id), today());
        if (before !== after) list.append(node("li", `${q.question} ${answerLabels[before]} → ${answerLabels[after]}`));
      }
      host.append(list.children.length ? list : node("p", "No answer-status changes from the previous round."));
    }
    host.append(node("p", "Local reviewer entries and sign-off are self-reported. For authenticated independent review, save this workspace in the optional shared service and use its Assessment review panel. The service records certificate identity, content fingerprint and server time in its encrypted audit history."));
    const blockers = assessmentBlockers(run, today(), api.read().inventory, false, api.read());
    if (blockers.length) {
      host.append(node("h4", "Before sign-off")); const list = node("ul"); blockers.forEach(b => list.append(node("li", b))); host.append(list);
    }
    if (!run.signoff) {
      const form = node("form");
      const reviewer = textInput(form, "Assessment sign-off reviewer", "", "signoff-reviewer", false, true);
      const date = dateInput(form, "Sign-off date", today(), "signoff-date", true);
      const note = textInput(form, "Sign-off conclusion", "", "signoff-note", true, true);
      submit(form, "Sign off assessment", () => {
        if (blockers.length) { api.say(blockers.join(" ")); return; }
        save({ ...run, signoff: { reviewer: reviewer.value.trim(), date: date.value, note: note.value.trim() } }, "Assessment signed off. Start a new reassessment round for later changes.");
      });
      host.append(form);
    }
    const preview = node("details"); preview.className = "assessment-report-preview";
    preview.append(node("summary", "Full assessment report"));
    const pre = node("pre", report); pre.className = "assessment-report"; preview.append(pre); host.append(preview);
    // The dedicated printable copy stays available even when the disclosure is collapsed.
    const printable = node("pre", report); printable.className = "assessment-print-copy"; host.append(printable);
  }
  return { render, open(id: string) { selectedId = id; tab = "report"; unsaved = false; } };
}
