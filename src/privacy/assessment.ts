import { isText, objectWithKeys } from "./model";
import { validReviewDate } from "./obligations";
import { assessmentCatalogVersion, assessmentQuestions } from "./assessmentCatalog";
import { detailedAnswerIssues, detailedAssessment, findingEvidenceIssue, inventoryScopeChanged, invalidateAssessmentReviews, validateAssessmentDetail,
  type ControlResult, type EvidenceItem, type EvidenceRepository, type InventoryScope, type PurposeExclusion } from "./assessmentDetail";
import type { ProcessingPurpose, PrivacyWorkspace } from "./model";
import { readinessReport, validateReadinessFields, type CompanyProfile, type AssessmentTeam } from "./readiness";
import { isCurrentCatalogue, validateAssessmentRecords, recordDefinitions, retentionCalculation, sdfCycle, type AssessmentRecord } from "./assessmentRecords";
import { assessmentRecordBlockers, operationalAssessmentIssues } from "./assessmentReconciliation";
import { sourceChangeOpen } from "./sourceImpact";
import { controlsForQuestion } from "./assessmentCatalog";

export type AnswerStatus = "unassessed" | "gap" | "implemented" | "verified" | "not_applicable";
export const answerLabels: Record<AnswerStatus | "expired", string> = {
  unassessed: "Not assessed", gap: "Gap identified", implemented: "Awaiting evidence review",
  verified: "Verified with evidence", not_applicable: "Not applicable — reviewed", expired: "Evidence review overdue",
};
export interface AssessmentProfile {
  organisation: string; sector: string; scope: string; owner: string;
  role: "undetermined" | "fiduciary" | "processor" | "both" | "outside_scope";
  roleBasis: string; assessedOn: string; nextReview: string;
  sourceReference: string; sourceReviewedOn: string; sourceReviewDue: string;
}
export interface AssessmentAnswer {
  questionId: string; status: AnswerStatus; notes: string; evidence: string; evidenceVersion: string;
  evidenceDate: string; evidenceDue: string; reviewer: string; reviewedOn: string; reviewNote: string;
  checks?: ControlResult[]; purposeIds?: string[];
  purposeExclusions?: PurposeExclusion[];
}
export interface AssessmentFinding {
  id: string; questionId: string; title: string; severity: "low" | "medium" | "high" | "critical";
  owner: string; due: string; status: "open" | "in_progress" | "ready" | "closed";
  action: string; closureEvidence: string; verifiedBy: string; verifiedOn: string;
  origin?: "suggested"; dependencies?: string[]; evidenceIds?: string[];
}
export interface ImpactRisk {
  id: string; description: string; impact: number; likelihood: number; mitigation: string;
  residualImpact: number; residualLikelihood: number; owner: string;
  decision: "open" | "mitigated" | "accepted"; evidence: string;
}
export interface ImpactAssessment {
  applicability: "undetermined" | "required" | "not_required"; basis: string;
  processing: string; purposes: string; necessity: string; dataFlows: string; consultation: string;
  risks: ImpactRisk[]; decision: "draft" | "revise" | "approved"; reviewer: string; reviewedOn: string; reviewDue: string;
}
export interface AssessmentRun {
  id: string; title: string; catalogVersion: string; previousId: string;
  profile: AssessmentProfile; answers: AssessmentAnswer[]; findings: AssessmentFinding[]; dpia: ImpactAssessment;
  signoff: { reviewer: string; date: string; note: string } | null;
  evidenceItems?: EvidenceItem[]; evidenceRepositories?: EvidenceRepository[]; inventoryScope?: InventoryScope;
  company?: CompanyProfile; team?: AssessmentTeam;
  records?: AssessmentRecord[];
}

export function newAssessment(id: string, today: string): AssessmentRun {
  return { id, title: "Organisation assessment", catalogVersion: assessmentCatalogVersion, previousId: "",
    profile: { organisation: "", sector: "", scope: "", owner: "", role: "undetermined", roleBasis: "",
      assessedOn: today, nextReview: "", sourceReference: "", sourceReviewedOn: "", sourceReviewDue: "" },
    answers: [], findings: [], records: [], dpia: { applicability: "undetermined", basis: "", processing: "", purposes: "",
      necessity: "", dataFlows: "", consultation: "", risks: [], decision: "draft", reviewer: "", reviewedOn: "", reviewDue: "" }, signoff: null };
}
export function emptyAnswer(questionId: string): AssessmentAnswer {
  return { questionId, status: "unassessed", notes: "", evidence: "", evidenceVersion: "", evidenceDate: "",
    evidenceDue: "", reviewer: "", reviewedOn: "", reviewNote: "" };
}
export function effectiveAnswer(answer: AssessmentAnswer | undefined, today: string): AnswerStatus | "expired" {
  if (!answer) return "unassessed";
  if ((answer.status === "verified" || answer.status === "not_applicable") && answer.evidenceDue <= today) return "expired";
  return answer.status;
}
export function assessmentSummary(run: AssessmentRun, today: string, inventory?: ProcessingPurpose[], workspace?: PrivacyWorkspace) {
  const operational = workspace ? operationalAssessmentIssues(run, today, workspace) : [];
  const rows = assessmentQuestions.map(question => ({ question,
    answer: run.answers.find(a => a.questionId === question.id),
    status: operational.some(i => i.state === "gap" && i.questionId === question.id) ? "gap" as const : effectiveAssessmentAnswer(run, run.answers.find(a => a.questionId === question.id), today, inventory) }));
  const verified = rows.filter(r => r.status === "verified").length;
  const excluded = rows.filter(r => r.status === "not_applicable").length;
  const unassessed = rows.filter(r => r.status === "unassessed").length;
  const gaps = rows.filter(r => r.status === "gap").length;
  const pending = rows.filter(r => r.status === "implemented" || r.status === "expired").length;
  return { rows, total: rows.length, verified, excluded, unassessed, gaps, pending,
    coverage: Math.round((verified + excluded) / rows.length * 100),
    openFindings: run.findings.filter(f => f.status !== "closed"),
    overdueFindings: run.findings.filter(f => f.status !== "closed" && f.due <= today),
    reviewDue: !run.profile.nextReview || run.profile.nextReview <= today,
    sourceReviewDue: !run.profile.sourceReviewDue || run.profile.sourceReviewDue <= today };
}
export function effectiveAssessmentAnswer(run: AssessmentRun, answer: AssessmentAnswer | undefined, today: string, inventory?: ProcessingPurpose[]): AnswerStatus | "expired" {
  const status = effectiveAnswer(answer, today);
  if (answer && (status === "verified" || status === "not_applicable") &&
    (answer.reviewedOn > today || detailedAnswerIssues(run, answer, today).length || inventory && inventoryScopeChanged(run, inventory))) return "implemented";
  return status;
}
export function assessmentBlockers(run: AssessmentRun, today: string, inventory?: ProcessingPurpose[], historical = false, workspace?: PrivacyWorkspace): string[] {
  const s = assessmentSummary(run, today, inventory, workspace), p = run.profile, d = run.dpia, issues: string[] = [];
  if (![p.organisation, p.scope, p.owner, p.roleBasis].every(v => v.trim()) || p.role === "undetermined") issues.push("Complete the organisation scope and role review.");
  if (p.assessedOn > today || p.sourceReviewedOn > today || d.reviewedOn > today || run.findings.some(f => f.status === "closed" && f.verifiedOn > today)) issues.push("Assessment and review decisions cannot be dated in the future.");
  if (s.reviewDue) issues.push("Set a future assessment review date.");
  if (!p.sourceReference || !p.sourceReviewedOn || s.sourceReviewDue) issues.push("Record a current source review and its next review date.");
  if (!historical && run.catalogVersion !== assessmentCatalogVersion) issues.push("Start a reassessment using the current question catalogue.");
  if (detailedAssessment(run) && (!run.inventoryScope?.rationale.trim() || run.inventoryScope.mode === "selected" && !run.inventoryScope.purposes.length)) issues.push("Save the processing inventory scope and its rationale.");
  if (inventory && inventoryScopeChanged(run, inventory)) issues.push("Processing inventory changed. Refresh the assessment scope and review affected controls.");
  if (s.unassessed || s.gaps || s.pending) issues.push("Resolve every unanswered question, gap and outstanding evidence review.");
  if (s.openFindings.length) issues.push("Verify and close the assessment findings.");
  for (const f of run.findings.filter(f => f.status === "closed")) {
    const issue = findingEvidenceIssue(run, f.evidenceIds, f.verifiedOn, today);
    if (issue) issues.push(f.title + " — " + issue);
  }
  if ((run.company || isCurrentCatalogue(run)) && !run.inventoryScope?.purposes.length && run.profile.role !== "outside_scope") issues.push("Complete and capture the company's processing inventory.");
  if (run.team?.assignments.some(a => a.status !== "accepted" || a.reviewedOn > today)) issues.push("Complete the assigned departmental reviews.");
  if (d.applicability === "undetermined" || d.decision !== "approved" || !d.reviewDue || d.reviewDue <= today) issues.push("Complete the DPIA applicability review and approval.");
  if (!historical && !workspace) issues.push("Open the full privacy workspace to reconcile operational records before approval.");
  if (workspace) issues.push(...operationalAssessmentIssues(run, today, workspace).filter(i => i.state === "gap").map(i => `${i.module} / ${i.reference}: ${i.detail}`));
  issues.push(...assessmentRecordBlockers(run, today, workspace));
  return [...new Set(issues)];
}

export function reassess(previous: AssessmentRun, id: string, today: string): AssessmentRun {
  const copy = structuredClone(previous);
  copy.id = id; copy.previousId = previous.id; copy.title = previous.title + " — reassessment";
  copy.catalogVersion = assessmentCatalogVersion; copy.signoff = null;
  if (copy.records) copy.records = copy.records.map(r => r.status === "archived" ? r : ({ ...r, status: "draft", reviewer: "", reviewedOn: "", reviewDue: "" }));
  copy.profile.assessedOn = today; copy.profile.nextReview = "";
  copy.profile.sourceReviewedOn = ""; copy.profile.sourceReviewDue = "";
  copy.answers = copy.answers.map(a => ({ ...a, status: a.status === "verified" ? "implemented" : a.status === "not_applicable" ? "unassessed" : a.status,
    reviewer: "", reviewedOn: "", reviewNote: "" }));
  copy.findings = copy.findings.filter(f => f.status !== "closed");
  copy.findings.forEach(f => { if (f.dependencies) f.dependencies = f.dependencies.filter(id => copy.findings.some(other => other.id === id)); });
  if (copy.team) copy.team = { assignments: copy.team.assignments.map(a => ({ ...a, status: "assigned", reviewer: "", reviewedOn: "" })), comments: [] };
  copy.dpia.decision = "draft"; copy.dpia.reviewer = ""; copy.dpia.reviewedOn = ""; copy.dpia.reviewDue = "";
  return copy;
}
export function changeAssessmentProfile(run: AssessmentRun, profile: AssessmentProfile): AssessmentRun {
  if (JSON.stringify(run.profile) === JSON.stringify(profile)) return { ...run, profile };
  return { ...invalidateAssessmentReviews(run), profile };
}

const idValid = (v: unknown): v is string => typeof v === "string" && /^[a-zA-Z0-9_-]{1,100}$/.test(v);
const textFields = (o: Record<string, unknown>, keys: string[], required = false) => keys.every(k => isText(o[k], !required));
const dateOrEmpty = (v: unknown) => v === "" || validReviewDate(v);
const enumValue = (v: unknown, values: string[]) => typeof v === "string" && values.includes(v);
const reviewDates = (start: string, due: string) => validReviewDate(start) && validReviewDate(due) && due > start;
const questionIds = new Set(assessmentQuestions.map(q => q.id));

export function validateAssessments(raw: unknown): string | null {
  if (raw === undefined) return null;
  if (!Array.isArray(raw) || raw.length > 30) return "Keep at most 30 assessment rounds in one workspace.";
  const ids = new Set<string>();
  for (const value of raw) {
    if (!objectWithKeys(value, ["id", "title", "catalogVersion", "previousId", "profile", "answers", "findings", "dpia", "signoff", "evidenceItems", "evidenceRepositories", "inventoryScope", "company", "team", "records"]) ||
      !idValid(value["id"]) || ids.has(value["id"]) || !textFields(value, ["title", "catalogVersion"], true) ||
      typeof value["previousId"] !== "string" || (value["previousId"] !== "" && !ids.has(value["previousId"]))) return "Check assessment IDs, titles and previous-round references.";
    ids.add(value["id"]);
    const p = value["profile"];
    if (!objectWithKeys(p, ["organisation", "sector", "scope", "owner", "role", "roleBasis", "assessedOn", "nextReview", "sourceReference", "sourceReviewedOn", "sourceReviewDue"]) ||
      !textFields(p, ["organisation", "sector", "scope", "owner", "roleBasis", "sourceReference"]) ||
      !enumValue(p["role"], ["undetermined", "fiduciary", "processor", "both", "outside_scope"]) || !validReviewDate(p["assessedOn"]) ||
      ![p["nextReview"], p["sourceReviewedOn"], p["sourceReviewDue"]].every(dateOrEmpty)) return "Check the assessment scope and dates.";
    if (p["nextReview"] !== "" && String(p["nextReview"]) <= p["assessedOn"]) return "The next assessment review must follow its assessment date.";
    if (p["sourceReviewDue"] !== "" && (!p["sourceReviewedOn"] || String(p["sourceReviewDue"]) <= String(p["sourceReviewedOn"]))) return "The source review due date must follow its review date.";
    if (!Array.isArray(value["answers"]) || value["answers"].length > assessmentQuestions.length) return "Invalid assessment answers.";
    const answers = new Set<string>();
    for (const a of value["answers"]) {
      if (!objectWithKeys(a, ["questionId", "status", "notes", "evidence", "evidenceVersion", "evidenceDate", "evidenceDue", "reviewer", "reviewedOn", "reviewNote", "checks", "purposeIds", "purposeExclusions"]) ||
        typeof a["questionId"] !== "string" || !questionIds.has(a["questionId"]) || answers.has(a["questionId"]) ||
        !enumValue(a["status"], ["unassessed", "gap", "implemented", "verified", "not_applicable"]) ||
        !textFields(a, ["notes", "evidence", "evidenceVersion", "reviewer", "reviewNote"]) ||
        ![a["evidenceDate"], a["evidenceDue"], a["reviewedOn"]].every(dateOrEmpty)) return "Check answer fields, question references and dates.";
      answers.add(a["questionId"]);
      if (a["status"] !== "unassessed" && !isText(a["notes"])) return "Record the reason for each assessed answer.";
      if (a["status"] === "verified" || a["status"] === "not_applicable") {
        if (!textFields(a, ["evidence", "evidenceVersion", "reviewer", "reviewNote"], true) || !validReviewDate(a["evidenceDate"]) ||
          !reviewDates(String(a["reviewedOn"]), String(a["evidenceDue"])) || a["evidenceDate"] > String(a["reviewedOn"])) return "Reviewed answers need evidence, version, evidence date, reviewer, review note and a later review-due date.";
      }
    }
    if (!Array.isArray(value["findings"]) || value["findings"].length > 200) return "Keep at most 200 findings per assessment.";
    const findings = new Set<string>();
    for (const f of value["findings"]) {
      if (!objectWithKeys(f, ["id", "questionId", "title", "severity", "owner", "due", "status", "action", "closureEvidence", "verifiedBy", "verifiedOn", "origin", "dependencies", "evidenceIds"]) ||
        !idValid(f["id"]) || findings.has(f["id"]) || (f["questionId"] !== "" && !questionIds.has(String(f["questionId"]))) ||
        !textFields(f, ["title", "owner", "action"], true) || !textFields(f, ["questionId", "closureEvidence", "verifiedBy"]) ||
        !enumValue(f["severity"], ["low", "medium", "high", "critical"]) || !enumValue(f["status"], ["open", "in_progress", "ready", "closed"]) ||
        !validReviewDate(f["due"]) || !dateOrEmpty(f["verifiedOn"])) return "Each finding needs valid scope, severity, owner, corrective action and due date.";
      findings.add(f["id"]);
      const hasClosureEvidence = isText(f["closureEvidence"]) || Array.isArray(f["evidenceIds"]) && f["evidenceIds"].length > 0;
      if (f["status"] === "closed" && (!hasClosureEvidence || !isText(f["verifiedBy"]) || !validReviewDate(f["verifiedOn"]) ||
        String(f["verifiedBy"]).trim().toLowerCase() === String(f["owner"]).trim().toLowerCase())) return "Closure needs evidence, a verification date and a reviewer distinct from the action owner.";
    }
    const d = value["dpia"];
    if (!objectWithKeys(d, ["applicability", "basis", "processing", "purposes", "necessity", "dataFlows", "consultation", "risks", "decision", "reviewer", "reviewedOn", "reviewDue"]) ||
      !enumValue(d["applicability"], ["undetermined", "required", "not_required"]) || !enumValue(d["decision"], ["draft", "revise", "approved"]) ||
      !textFields(d, ["basis", "processing", "purposes", "necessity", "dataFlows", "consultation", "reviewer"]) ||
      ![d["reviewedOn"], d["reviewDue"]].every(dateOrEmpty) || !Array.isArray(d["risks"]) || d["risks"].length > 100) return "Check the DPIA details and dates.";
    const risks = new Set<string>();
    for (const risk of d["risks"]) {
      if (!objectWithKeys(risk, ["id", "description", "impact", "likelihood", "mitigation", "residualImpact", "residualLikelihood", "owner", "decision", "evidence"]) ||
        !idValid(risk["id"]) || risks.has(risk["id"]) || !textFields(risk, ["description", "owner"], true) || !textFields(risk, ["mitigation", "evidence"]) ||
        !enumValue(risk["decision"], ["open", "mitigated", "accepted"]) ||
        ![risk["impact"], risk["likelihood"], risk["residualImpact"], risk["residualLikelihood"]].every(n => typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= 5)) return "Each DPIA risk needs an owner and impact/likelihood ratings from 1 to 5.";
      risks.add(risk["id"]);
      if (risk["decision"] !== "open" && !textFields(risk, ["mitigation", "evidence"], true)) return "Record mitigation or acceptance rationale and evidence before resolving a risk.";
    }
    if (d["decision"] === "approved") {
      if (d["applicability"] === "undetermined" || !textFields(d, ["basis", "reviewer"], true) || !reviewDates(String(d["reviewedOn"]), String(d["reviewDue"]))) return "DPIA approval needs applicability, rationale, reviewer and review dates.";
      if (d["risks"].some(r => r.decision === "open") || d["applicability"] === "required" && !textFields(d, ["processing", "purposes", "necessity", "dataFlows", "consultation"], true)) return "Complete the DPIA narrative and review all risks before approval.";
    }
    const detailIssue = validateAssessmentDetail(value as unknown as AssessmentRun);
    if (detailIssue) return detailIssue;
    const readinessIssue = validateReadinessFields(value as unknown as AssessmentRun);
    if (readinessIssue) return readinessIssue;
    const recordsIssue = validateAssessmentRecords(value as unknown as AssessmentRun);
    if (recordsIssue) return recordsIssue;
    if (value["signoff"] !== null) {
      const s = value["signoff"];
      if (!objectWithKeys(s, ["reviewer", "date", "note"]) || !textFields(s, ["reviewer", "note"], true) || !validReviewDate(s["date"]) ||
        s["date"] < p["assessedOn"]) return "Check the assessment sign-off.";
      const signoffDate = s["date"];
      if (String(p["sourceReviewedOn"]) > signoffDate || String(d["reviewedOn"]) > signoffDate ||
        value["answers"].some(a => a.reviewedOn > signoffDate) || value["findings"].some(f => f.verifiedOn > signoffDate)) return "Sign-off cannot precede the reviews it relies on.";
      const blocker = assessmentBlockers(value as unknown as AssessmentRun, s["date"], undefined, true)[0];
      if (blocker) return "Cannot sign off: " + blocker;
    }
  }
  return null;
}

export function assessmentReport(run: AssessmentRun, today: string, previous?: AssessmentRun, inventory?: ProcessingPurpose[], workspace?: PrivacyWorkspace): string {
  const s = assessmentSummary(run, today, inventory, workspace), p = run.profile;
  const lines = ["DPDP ORGANISATION ASSESSMENT", run.title, "Reference: " + run.id,
    "Prepared: " + today, "Catalogue: " + run.catalogVersion,
    "Working assessment aid. Review coverage is not a legal compliance score. Reviewer records are self-reported.",
    "", "ORGANISATION AND SCOPE", ...Object.entries(p).map(([k,v]) => k + ": " + (v || "Not recorded")),
    "", "COVERAGE", `${s.verified + s.excluded}/${s.total} questions reviewed (${s.coverage}%).`,
    `Verified: ${s.verified}; not applicable: ${s.excluded}; not assessed: ${s.unassessed}; gaps: ${s.gaps}; review pending/overdue: ${s.pending}.`,
    `Open findings: ${s.openFindings.length}; due/overdue findings: ${s.overdueFindings.length}.`,
    "", "QUESTIONS AND EVIDENCE"];
  for (const row of s.rows) {
    lines.push("", row.question.id + " | " + row.question.area + " | " + row.question.question,
      "Source: " + row.question.source, "Status: " + answerLabels[row.status]);
    if (previous) lines.push("Previous round: " + answerLabels[effectiveAnswer(previous.answers.find(a => a.questionId === row.question.id), today)]);
    if (row.answer) for (const [k,v] of Object.entries(row.answer)) if (k !== "questionId" && k !== "status") lines.push(k + ": " + (typeof v === "object" ? JSON.stringify(v, null, 2) : v || "Not recorded"));
  }
  lines.push("", "PROCESSING INVENTORY SNAPSHOT", JSON.stringify(run.inventoryScope ?? "Not recorded", null, 2),
    "", "APPROVED EVIDENCE REPOSITORIES", ...(run.evidenceRepositories ?? []).map(r => `${r.baseUrl} | ${r.approvedBy} | ${r.approvedOn}`),
    "", "VERSIONED EVIDENCE REGISTER", ...((run.evidenceItems ?? []).map(e => JSON.stringify(e, null, 2))));
  lines.push("", readinessReport(run, today, inventory, workspace));
  lines.push("", "REQUIREMENT TRACEABILITY");
  for (const q of assessmentQuestions) for (const c of controlsForQuestion(q.id, run.catalogVersion)) lines.push(`${c.id} | ${c.citation ?? q.source} | ${c.title} | ${c.condition ?? "Review applicability for the scoped activities"} | ${c.expectedEvidence}`);
  lines.push("", "STRUCTURED REVIEW RECORDS", ...((run.records ?? []).map(r => recordDefinitions[r.kind].title + "\n" + JSON.stringify(r, null, 2))));
  for (const r of run.records ?? []) {
    if (r.kind === "retention") lines.push("Retention calculation / " + r.reference, JSON.stringify(retentionCalculation(r, today), null, 2));
    if (r.kind === "governance") lines.push("SDF cycle / " + r.reference, JSON.stringify(sdfCycle(r, today), null, 2));
  }
  lines.push("", "FINDINGS AND CORRECTIVE ACTIONS");
  if (!run.findings.length) lines.push("No findings recorded. Unanswered questions remain visible above.");
  for (const f of run.findings) lines.push("", ...Object.entries(f).map(([k,v]) => k + ": " + (v || "Not recorded")));
  lines.push("", "DATA PROTECTION IMPACT ASSESSMENT");
  for (const [k,v] of Object.entries(run.dpia)) if (k !== "risks") lines.push(k + ": " + (v || "Not recorded"));
  for (const r of run.dpia.risks) lines.push("", ...Object.entries(r).map(([k,v]) => k + ": " + v),
    `Initial risk: ${r.impact * r.likelihood}/25; residual risk: ${r.residualImpact * r.residualLikelihood}/25 (internal prioritisation).`);
  lines.push("", "REVIEW AND FOLLOW-UP", ...assessmentBlockers(run, today, inventory, false, workspace));
  lines.push(run.signoff ? `Recorded sign-off: ${run.signoff.reviewer}, ${run.signoff.date}. ${run.signoff.note}` : "Assessment not signed off.");
  return lines.join("\n");
}

// Spreadsheet exports must treat user input as text, including formula prefixes after whitespace.
export function assessmentCsv(run: AssessmentRun, today: string, inventory?: ProcessingPurpose[], workspace?: PrivacyWorkspace): string {
  const cell = (text: string) => '"' + (/^[\s\uFEFF]*[=+@-]/.test(text) ? "'" + text : text).replaceAll('"', '""') + '"';
  const rows = [["Type", "Reference", "Area / severity", "Question / finding", "Status", "Reason / action", "Evidence", "Version", "Reviewer / owner", "Review / due date", "Verified by", "Verification date"]];
  for (const {question, answer, status} of assessmentSummary(run, today, inventory, workspace).rows) rows.push([
    "Question", question.id, question.area, question.question, answerLabels[status], answer?.notes ?? "", answer?.evidence ?? "",
    answer?.evidenceVersion ?? "", answer?.reviewer ?? "", answer?.evidenceDue ?? "", "", ""]);
  for (const f of run.findings) rows.push(["Finding", f.id, f.severity, f.title, f.status, f.action, [f.closureEvidence, ...(f.evidenceIds ?? [])].filter(Boolean).join("; "), "", f.owner, f.due, f.verifiedBy, f.verifiedOn]);
  for (const a of run.answers) for (const c of a.checks ?? []) rows.push(["Control", c.id, a.questionId, a.purposeIds?.join("; ") ?? "", c.result, c.observation, c.evidenceIds.join("; "), "", c.testedBy, c.testedOn, "", ""]);
  for (const e of run.evidenceItems ?? []) rows.push(["Evidence", e.id, e.supersedes, e.title, "", e.reference, e.sha256, e.version, e.owner, e.reviewDue, "", e.recordedOn]);
  for (const e of run.evidenceItems ?? []) if (e.repositoryUrl) rows.push(["Repository link", e.id, "", e.title, "", e.reference, e.repositoryUrl, e.version, e.owner, e.reviewDue, "", e.recordedOn]);
  for (const p of run.inventoryScope?.purposes ?? []) rows.push(["Purpose", p.id, p.serviceName, p.purpose, p.ground, p.groundReference, JSON.stringify({ systems: p.systems, processors: p.processors, destinations: p.destinations, categories: p.categories, retention: p.retention }), "", p.ownerRole, "", "", ""]);
  for (const r of run.records ?? []) rows.push(["Review record", r.id, r.kind, r.reference, r.status, JSON.stringify(r.values), r.evidenceIds.join("; "), "", r.reviewer, r.reviewDue, r.reviewer, r.reviewedOn]);
  for (const q of assessmentQuestions) for (const c of controlsForQuestion(q.id, run.catalogVersion)) rows.push(["Requirement", c.id, q.id, c.title, "", c.procedure, c.expectedEvidence, run.catalogVersion, c.citation ?? q.source, c.effectiveFrom ?? "", c.condition ?? "", ""]);
  for (const i of workspace ? operationalAssessmentIssues(run, today, workspace) : []) rows.push(["Operational item", i.id, i.module, i.reference, i.state, i.detail, "", "", i.owner, "", "", ""]);
  return "\uFEFF" + rows.map(row => row.map(cell).join(",")).join("\r\n");
}

export function assessmentCalendar(run: AssessmentRun, today: string): string {
  const escape = (value: string) => value.replaceAll("\\", "\\\\").replace(/\r?\n/g, "\\n").replaceAll(";", "\\;").replaceAll(",", "\\,");
  const events: { id: string; date: string; title: string }[] = [
    { id: "assessment", date: run.profile.nextReview, title: "Review assessment: " + run.title },
    { id: "sources", date: run.profile.sourceReviewDue, title: "Review DPDP sources: " + run.title },
    { id: "dpia", date: run.dpia.reviewDue, title: "Review DPIA: " + run.title },
    ...(run.evidenceItems ?? []).filter(e => !(run.evidenceItems ?? []).some(n => n.supersedes === e.id)).map(e => ({ id: "register-" + e.id, date: e.reviewDue, title: "Review evidence version: " + e.title + " / " + e.version })),
    ...run.answers.filter(a => a.status === "verified" || a.status === "not_applicable").map(a => ({ id: "evidence-" + a.questionId, date: a.evidenceDue, title: "Review evidence: " + a.questionId })),
    ...run.findings.filter(f => f.status !== "closed").map(f => ({ id: "finding-" + f.id, date: f.due, title: "Corrective action: " + f.title })),
    ...(run.records ?? []).filter(r => r.status !== "archived").flatMap(r => {
      const items = [{ id: "record-" + r.id, date: r.reviewDue, title: "Review " + recordDefinitions[r.kind].title + ": " + r.reference }];
      if (r.kind === "governance") { const due = sdfCycle(r, today).due; if (due) items.push({ id: "sdf-" + r.id, date: due, title: "Complete SDF DPIA / data-audit cycle" }); }
      if (r.kind === "retention") { const d = retentionCalculation(r, today); if (d.noticeBy) items.push({ id: "notice-" + r.id, date: new Date(Date.parse(d.noticeBy) + 330 * 60_000).toISOString().slice(0, 10), title: "Advance erasure notice (see exact time in report): " + r.reference }); }
      if (r.sourceImpact && sourceChangeOpen(r)) items.push({ id: "impact-" + r.id, date: r.sourceImpact.due, title: "Re-review source change: " + r.reference + " / " + r.sourceImpact.owner });
      if (r.kind === "government" && r.values["status"] === "open" && r.values["dueAt"]) items.push({ id: "government-" + r.id, date: new Date(Date.parse(r.values["dueAt"]!) + 330 * 60_000).toISOString().slice(0, 10), title: "Government request due (see exact time in record): " + r.reference });
      return items;
    }),
  ];
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Breach Guide//Assessment reminders//EN", "CALSCALE:GREGORIAN"];
  for (const e of events.filter(e => validReviewDate(e.date))) lines.push("BEGIN:VEVENT", `UID:${run.id}-${e.id}@breach-guide.local`,
    "DTSTAMP:" + today.replaceAll("-", "") + "T000000Z", "DTSTART;VALUE=DATE:" + e.date.replaceAll("-", ""),
    "SUMMARY:" + escape(e.title), "DESCRIPTION:" + escape("Open the saved privacy workspace to review this item. Organisation: " + run.profile.organisation),
    "BEGIN:VALARM", "TRIGGER:-P1D", "ACTION:DISPLAY", "DESCRIPTION:Assessment review due", "END:VALARM", "END:VEVENT");
  lines.push("END:VCALENDAR");
  // RFC 5545 folds content lines at 75 octets without splitting UTF-8 characters.
  return lines.map(line => {
    let folded = "", size = 0;
    for (const char of line) { const bytes = new TextEncoder().encode(char).length; if (size + bytes > 75) { folded += "\r\n "; size = 1; } folded += char; size += bytes; }
    return folded;
  }).join("\r\n") + "\r\n";
}
