import { assessmentQuestions, controlsForQuestion } from "./assessmentCatalog";
import { assessmentBlockers, assessmentSummary, emptyAnswer, type AssessmentRun, type AssessmentFinding } from "./assessment";
import { invalidateAssessmentReviews } from "./assessmentDetail";
import { isText, objectWithKeys, type ProcessingPurpose, type PrivacyWorkspace } from "./model";
import { assessmentRecordBlockers, operationalAssessmentIssues } from "./assessmentReconciliation";
import { validReviewDate } from "./obligations";
import { departments, readinessGuidance, type Department } from "./readinessGuidance";

export type Knowledge = "yes" | "no" | "unknown";
export interface CompanyProfile {
  name: string; industry: string; size: "unknown" | "1-49" | "50-249" | "250-999" | "1000+";
  services: string[]; countries: string[]; employees: Knowledge; customers: Knowledge; children: Knowledge;
  vendors: Knowledge; overseas: Knowledge; owner: string;
}
export interface TeamAssignment {
  questionId: string; department: Department; assignee: string; due: string;
  status: "assigned" | "in_progress" | "submitted" | "changes_requested" | "accepted";
  note: string; reviewer: string; reviewedOn: string;
}
export interface TeamComment { id: string; questionId: string; author: string; at: string; text: string }
export interface AssessmentTeam { assignments: TeamAssignment[]; comments: TeamComment[] }
export const emptyCompany = (): CompanyProfile => ({ name: "", industry: "", size: "unknown", services: [], countries: [], employees: "unknown", customers: "unknown", children: "unknown", vendors: "unknown", overseas: "unknown", owner: "" });
export const suggestedDate = (today: string, days: number) => new Date(Date.parse(today + "T00:00:00Z") + days * 86400000).toISOString().slice(0,10);
export function companyScope(c: CompanyProfile): string {
  return [`Services: ${c.services.join("; ")}.`, `Locations: ${c.countries.join("; ") || "To confirm"}.`,
    `Employees: ${c.employees}; customers: ${c.customers}; children: ${c.children}; providers: ${c.vendors}; overseas processing: ${c.overseas}.`].join("\n");
}
export function applyCompanyProfile(run: AssessmentRun, company: CompanyProfile, inventory: ProcessingPurpose[]): AssessmentRun {
  if (JSON.stringify(run.company) === JSON.stringify(company)) return run;
  const next = invalidateAssessmentReviews(run);
  return { ...next, company, profile: { ...next.profile, organisation: company.name, sector: company.industry, owner: company.owner,
    scope: companyScope(company), role: "undetermined", roleBasis: "" },
    inventoryScope: { mode: "organisation", rationale: "Initial company-wide scope. Confirm the activity map and any exclusions with the reviewer.", purposes: structuredClone(inventory) },
    answers: next.answers.map(a => ({ ...a, purposeIds: (a.purposeIds ?? []).filter(id => inventory.some(p => p.id === id)),
      purposeExclusions: (a.purposeExclusions ?? []).filter(e => inventory.some(p => p.id === e.purposeId)) })) };
}
export function companySuggestions(company: CompanyProfile | undefined): string[] {
  if (!company) return ["Complete the company profile to tailor the starting guidance."];
  const items = ["Confirm the activity inventory and processing roles with Privacy and Legal."];
  if (company.employees !== "no") items.push("Ask HR to include recruitment, employee records and service providers in the scope.");
  if (company.customers !== "no") items.push("Ask customer-facing teams to review notices, consent and rights-request journeys.");
  if (company.children !== "no") items.push("Prioritise the children's-data applicability review; do not assume an exemption.");
  if (company.vendors !== "no") items.push("Ask Procurement to reconcile service providers and agreements with the inventory.");
  if (company.overseas !== "no") items.push("Ask Legal and IT to confirm overseas destinations and applicable restrictions.");
  items.push("All questions remain available. These suggestions do not determine legal applicability or SDF designation.");
  return items;
}
export function guidedResponse(run: AssessmentRun, questionId: string, response: "yes" | "gap" | "unknown" | "conditional", notes: string): AssessmentRun {
  const prior = run.answers.find(a => a.questionId === questionId) ?? emptyAnswer(questionId);
  const answer = { ...prior, status: response === "yes" ? "implemented" as const : response === "gap" ? "gap" as const : "unassessed" as const,
    notes: notes.trim() || ({ yes: "Reported implemented; evidence review pending.", gap: "A gap was reported; confirm the corrective action.", unknown: "I don't know yet; departmental input is needed.", conditional: "Applicability needs reviewer confirmation." })[response], reviewer: "", reviewedOn: "", reviewNote: "" };
  return reconcileTeamReviews(run, { ...run, signoff: null, answers: [...run.answers.filter(a => a.questionId !== questionId), answer] });
}
export function reconcileTeamReviews(before: AssessmentRun | undefined, next: AssessmentRun): AssessmentRun {
  if (!before || !next.team) return next;
  const scopeChanged = JSON.stringify(before.profile) !== JSON.stringify(next.profile) || JSON.stringify(before.inventoryScope) !== JSON.stringify(next.inventoryScope);
  const assignments = next.team.assignments.map(a => {
    const changed = scopeChanged || JSON.stringify(before.answers.find(v => v.questionId === a.questionId)) !== JSON.stringify(next.answers.find(v => v.questionId === a.questionId)) ||
      a.questionId === "dpia" && JSON.stringify(before.dpia) !== JSON.stringify(next.dpia);
    return changed ? { ...a, status: "in_progress" as const, reviewer: "", reviewedOn: "" } : a;
  });
  return { ...next, team: { ...next.team, assignments } };
}
export function readinessDashboard(run: AssessmentRun, today: string, inventory?: ProcessingPurpose[], workspace?: PrivacyWorkspace) {
  const s = assessmentSummary(run, today, inventory, workspace), blockers = assessmentBlockers(run, today, inventory, false, workspace);
  const operational = workspace ? operationalAssessmentIssues(run, today, workspace) : [];
  const areas = [...new Set(assessmentQuestions.map(q => q.area))].map(area => {
    const rows = s.rows.filter(r => r.question.area === area);
    return { area, total: rows.length, reviewed: rows.filter(r => r.status === "verified" || r.status === "not_applicable").length,
      gaps: rows.filter(r => r.status === "gap").length, unknown: rows.filter(r => r.status === "unassessed").length,
      pending: rows.filter(r => r.status === "implemented" || r.status === "expired").length };
  });
  const critical = new Set(s.rows.filter(r => r.status === "gap" && readinessGuidance[r.question.id]?.priority === "critical").map(r => r.question.id));
  s.openFindings.filter(f => f.severity === "critical").forEach(f => critical.add(f.questionId || f.id));
  const tests = run.answers.flatMap(a => a.checks ?? []);
  const passedTests = tests.filter(c => c.result === "pass" && c.testedOn <= today && c.testedBy && c.observation && c.evidenceIds.length &&
    c.evidenceIds.every(id => run.evidenceItems?.some(e => e.id === id && e.recordedOn <= c.testedOn && e.reviewDue > today) && !run.evidenceItems?.some(e => e.supersedes === id))).length;
  const status = critical.size || s.gaps || s.openFindings.length ? "Needs action" : s.unassessed === s.total ? "Not assessed" : blockers.length ? "Review incomplete" : "Ready for management review";
  const rank = { critical: 0, high: 1, medium: 2, low: 3 };
  return { ...s, areas, blockers, status, operational, criticalGaps: critical.size, answered: s.total - s.unassessed, passedTests,
    totalTests: assessmentQuestions.reduce((n,q) => n + controlsForQuestion(q.id, run.catalogVersion).length, 0),
    nextQuestion: s.rows.find(r => r.status === "unassessed")?.question.id ?? s.rows.find(r => r.status !== "verified" && r.status !== "not_applicable")?.question.id ?? "scope",
    actions: [...s.openFindings].sort((a,b) => rank[a.severity] - rank[b.severity] || a.due.localeCompare(b.due)),
    overdueAssignments: (run.team?.assignments ?? []).filter(a => a.status !== "accepted" && a.due <= today) };
}
export function generateImprovementPlan(run: AssessmentRun, today: string, inventory?: ProcessingPurpose[], workspace?: PrivacyWorkspace): AssessmentRun {
  const next = structuredClone(run), rows = assessmentSummary(run, today, inventory, workspace).rows;
  const existing = new Map(next.findings.filter(f => f.status !== "closed" && f.questionId).map(f => [f.questionId, f]));
  const created: AssessmentFinding[] = [];
  for (const row of rows) {
    if (row.status === "verified" || row.status === "not_applicable" || existing.has(row.question.id)) continue;
    const g = readinessGuidance[row.question.id]!;
    let index = next.findings.length, id = "plan-" + row.question.id + "-" + index;
    while (next.findings.some(f => f.id === id)) id = "plan-" + row.question.id + "-" + ++index;
    const severity = row.status === "gap" ? g.priority : "medium";
    const f: AssessmentFinding = { id, questionId: row.question.id, title: (row.status === "unassessed" ? "Assess: " : row.status === "gap" ? "Resolve: " : "Verify: ") + g.plain,
      severity, owner: run.team?.assignments.find(a => a.questionId === row.question.id)?.assignee || g.department + " lead",
      due: suggestedDate(today, severity === "critical" ? 7 : severity === "high" ? 14 : 30), status: "open",
      action: g.action + " Suggested planning target; confirm the owner, dependencies and date.", closureEvidence: "", verifiedBy: "", verifiedOn: "", origin: "suggested", dependencies: [] };
    next.findings.push(f); created.push(f); existing.set(row.question.id, f);
  }
  for (const f of created) f.dependencies = readinessGuidance[f.questionId]!.dependsOn.map(q => existing.get(q)?.id).filter((id): id is string => Boolean(id));
  const recordIssues = assessmentRecordBlockers(run, today, workspace);
  if (recordIssues.length && !existing.has("scope")) {
    let index = next.findings.length, id = "plan-records-" + index;
    while (next.findings.some(f => f.id === id)) id = "plan-records-" + ++index;
    const finding: AssessmentFinding = { id, questionId: "scope", title: "Complete structured readiness reviews", severity: "high", owner: run.profile.owner || "Privacy lead", due: suggestedDate(today, 14),
      status: "open", action: recordIssues.join("\n").slice(0, 1900), closureEvidence: "", verifiedBy: "", verifiedOn: "", origin: "suggested", dependencies: [] };
    next.findings.push(finding); created.push(finding);
  }
  if (created.length) next.signoff = null;
  return next;
}
export function readinessReport(run: AssessmentRun, today: string, inventory?: ProcessingPurpose[], workspace?: PrivacyWorkspace): string {
  const d = readinessDashboard(run, today, inventory, workspace);
  return ["COMPANY READINESS OVERVIEW", `${run.profile.organisation || "Company not recorded"} | ${d.status}`,
    `Responses recorded: ${d.answered}/${d.total}; evidence reviews recorded: ${d.verified + d.excluded}/${d.total}; current passed tests recorded: ${d.passedTests}/${d.totalTests}.`,
    `Critical gaps: ${d.criticalGaps}; open actions: ${d.openFindings.length}; due/overdue actions: ${d.overdueFindings.length}.`,
    "Readiness reflects the recorded scope and evidence; it is not legal certification. Local reviewer identities are self-reported.",
    ...d.areas.map(a => `${a.area}: ${a.reviewed}/${a.total} reviewed; ${a.gaps} gaps; ${a.unknown} unknown; ${a.pending} awaiting review.`),
    "", "COMPANY PROFILE", run.company ? JSON.stringify(run.company, null, 2) : "Not completed",
    "", "DEPARTMENT ASSIGNMENTS", ...(run.team?.assignments ?? []).map(a => `${a.questionId} | ${a.department} | ${a.assignee} | ${a.status} | due ${a.due} | ${a.note}`),
    "", "LOCAL DISCUSSION RECORDS (self-reported)", ...(run.team?.comments ?? []).map(c => `${c.at} | ${c.author} | ${c.questionId || "Assessment"} | ${c.text}`),
    "", "NEXT ACTIONS", ...d.actions.map(a => `${a.severity} | ${a.title} | ${a.owner} | target ${a.due} | depends on ${(a.dependencies ?? []).join(", ") || "none recorded"}`),
    "", "OPERATIONAL RECONCILIATION", ...(workspace ? d.operational.map(i => `${i.state} | ${i.module} | ${i.reference} | ${i.owner} | ${i.detail}`) : ["Not checked: full privacy workspace is unavailable."]),
    "", "BEFORE MANAGEMENT REVIEW", ...d.blockers].join("\n");
}
export function actionWorksheet(run: AssessmentRun, id: string): string {
  const finding = run.findings.find(f => f.id === id);
  if (!finding) throw Error("Choose an existing action.");
  const question = assessmentQuestions.find(q => q.id === finding.questionId);
  return ["# Action implementation worksheet", "", "Company: " + run.profile.organisation, "Assessment: " + run.id, "Action: " + finding.id,
    "Title: " + finding.title, "Owner: " + finding.owner, "Priority: " + finding.severity, "Planning target: " + finding.due,
    "Internal planning target; separately confirm applicable statutory deadlines.", "", "## Problem and intended outcome", finding.action,
    "", "## Dependencies", ...(finding.dependencies ?? []).map(ref => ref + ": " + run.findings.find(f => f.id === ref)?.title),
    "", "## Implementation steps", "- Describe the change and systems affected.", "- Record the people and providers needed.", "- Record the implementation date and change reference.",
    "", "## Evidence and test procedure", "Reference: " + (question?.source ?? "Assessment-wide finding"),
    ...controlsForQuestion(finding.questionId, run.catalogVersion).flatMap(c => ["", c.title, "Legal reference: " + (c.citation ?? question?.source ?? "Review scope"), c.procedure, "Expected evidence: " + c.expectedEvidence, "Actual result: [complete after testing]", "Evidence reference and version: [complete]"]),
    "", "## Review and closure", "Remaining issues: [complete]", "Independent reviewer: [complete]", "Verification date: [complete]", "Closure evidence: [complete]",
    "Save the verified outcome in Findings & actions, then revisit the related question. Completing this worksheet does not verify the control automatically."].join("\n");
}
export function validateReadinessFields(run: AssessmentRun): string | null {
  const texts = (o: Record<string, unknown>, keys: string[], empty = false) => keys.every(k => isText(o[k], empty));
  const list = (v: unknown): v is string[] => Array.isArray(v) && v.length <= 40 && v.every(s => isText(s) && s.length <= 200) && new Set(v).size === v.length;
  const question = (q: unknown) => typeof q === "string" && assessmentQuestions.some(a => a.id === q);
  if (run.company !== undefined) {
    const c = run.company;
    if (!objectWithKeys(c, ["name", "industry", "size", "services", "countries", "employees", "customers", "children", "vendors", "overseas", "owner"]) ||
      !texts(c, ["name", "industry", "owner"]) || !["unknown", "1-49", "50-249", "250-999", "1000+"].includes(String(c.size)) ||
      !list(c.services) || !c.services.length || !list(c.countries) || ![c.employees,c.customers,c.children,c.vendors,c.overseas].every(v => ["yes", "no", "unknown"].includes(String(v)))) return "Complete the company profile with valid services, locations and answers.";
    if (companyScope(c).length > 2000) return "Shorten the services and locations to fit the assessment scope.";
  }
  if (run.team !== undefined) {
    const team = run.team;
    if (!objectWithKeys(team, ["assignments", "comments"]) || !Array.isArray(team.assignments) || team.assignments.length > 26 || !Array.isArray(team.comments) || team.comments.length > 200) return "Invalid assessment team records.";
    const assignments = new Set<string>(), comments = new Set<string>();
    for (const a of team.assignments) {
      if (!objectWithKeys(a, ["questionId", "department", "assignee", "due", "status", "note", "reviewer", "reviewedOn"]) || !question(a.questionId) || assignments.has(a.questionId) ||
        !departments.includes(a.department) || !texts(a, ["assignee"]) || !texts(a, ["note", "reviewer"], true) || !validReviewDate(a.due) ||
        !["assigned", "in_progress", "submitted", "changes_requested", "accepted"].includes(String(a.status)) || !(a.reviewedOn === "" || validReviewDate(a.reviewedOn))) return "Each assignment needs a unique question, department, colleague, target date and supported status.";
      if ((a.status === "submitted" || a.status === "accepted" || a.status === "changes_requested") && !a.note.trim()) return "Add a handoff or review note before submitting or reviewing an assignment.";
      if ((a.status === "accepted" || a.status === "changes_requested") && (!a.reviewer.trim() || !validReviewDate(a.reviewedOn) || a.reviewer.trim().toLowerCase() === a.assignee.trim().toLowerCase())) return "Assignment review needs a different reviewer and a review date.";
      assignments.add(a.questionId);
    }
    for (const c of team.comments) {
      if (!objectWithKeys(c, ["id", "questionId", "author", "at", "text"]) || !texts(c, ["id", "author", "text"]) || !/^[a-zA-Z0-9_-]{1,100}$/.test(c.id) || comments.has(c.id) ||
        !(c.questionId === "" || question(c.questionId)) || typeof c.at !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(c.at) || !Number.isFinite(Date.parse(c.at)) || new Date(c.at).toISOString() !== c.at) return "Check discussion references, authors and timestamps.";
      comments.add(c.id);
    }
  }
  for (const f of run.findings) {
    if (f.origin !== undefined && f.origin !== "suggested") return "Unsupported action origin.";
    if (f.dependencies !== undefined && (!list(f.dependencies) || f.dependencies.some(id => id === f.id || !run.findings.some(other => other.id === id)))) return "Action dependencies must reference other findings in this round.";
    if (f.status === "closed" && f.dependencies?.some(id => run.findings.find(other => other.id === id)?.status !== "closed")) return "Close an action's dependencies before verifying its closure.";
  }
  const visiting = new Set<string>(), complete = new Set<string>();
  function cycle(id: string): boolean {
    if (visiting.has(id)) return true;
    if (complete.has(id)) return false;
    visiting.add(id);
    if (run.findings.find(f => f.id === id)?.dependencies?.some(cycle)) return true;
    visiting.delete(id); complete.add(id); return false;
  }
  if (run.findings.some(f => cycle(f.id))) return "Action dependencies cannot contain a cycle.";
  return null;
}
