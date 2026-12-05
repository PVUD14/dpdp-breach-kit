import { describe, expect, it } from "vitest";
import { assessmentQuestions } from "../src/privacy/assessmentCatalog";
import { assessmentBlockers, newAssessment, reassess, validateAssessments } from "../src/privacy/assessment";
import { actionWorksheet, applyCompanyProfile, companySuggestions, emptyCompany, generateImprovementPlan, guidedResponse, readinessDashboard, reconcileTeamReviews } from "../src/privacy/readiness";
import { readinessGuidance } from "../src/privacy/readinessGuidance";

const today = "2026-12-05";
const company = { ...emptyCompany(), name: "Example", industry: "Software", owner: "Privacy lead", services: ["Customer support"], countries: ["India"] };
describe("company readiness workflow", () => {
  it("covers every catalogue question with human guidance and acyclic actionable suggestions", () => {
    expect(Object.keys(readinessGuidance).sort()).toEqual(assessmentQuestions.map(q => q.id).sort());
    const run = generateImprovementPlan(newAssessment("a", today), today);
    expect(run.findings).toHaveLength(26); expect(validateAssessments([run])).toBeNull();
    expect(generateImprovementPlan(run, today)).toEqual(run);
    expect(run.findings.find(f => f.questionId === "consent")?.dependencies).toEqual([run.findings.find(f => f.questionId === "notice")!.id]);
  });
  it("prepares a scope without inventing legal applicability or excluding questions", () => {
    const run = applyCompanyProfile(newAssessment("a", today), company, []);
    expect(run.profile.scope).toContain("Customer support"); expect(run.profile.role).toBe("undetermined");
    expect(run.answers).toEqual([]); expect(validateAssessments([run])).toBeNull();
    expect(assessmentBlockers(run, today)).toContain("Complete and capture the company's processing inventory.");
    const outside = { ...run, profile: { ...run.profile, role: "outside_scope" as const, roleBasis: "Reviewer-supported scope exclusion" } };
    expect(assessmentBlockers(outside, today)).not.toContain("Complete and capture the company's processing inventory.");
    expect(assessmentBlockers(outside, today).length).toBeGreaterThan(0);
    expect(companySuggestions(company).some(s => s.includes("HR"))).toBe(true);
    for (const patch of [{ company: null }, { company: { ...company, employees: "maybe" } }, { company: { ...company, services: [] } }, { company: { ...company, invented: true } }]) expect(validateAssessments([{ ...run, ...patch }])).toBeTruthy();
  });
  it("keeps unknown and conditional responses unassessed and yes responses awaiting evidence", () => {
    const initial = newAssessment("a", today);
    for (const response of ["unknown", "conditional"] as const) {
      const run = guidedResponse(initial, "scope", response, "");
      expect(readinessDashboard(run, today)).toMatchObject({ answered: 0, unassessed: 26, verified: 0 });
      expect(validateAssessments([run])).toBeNull();
    }
    const run = guidedResponse(initial, "scope", "yes", "Reported implemented");
    expect(readinessDashboard(run, today)).toMatchObject({ answered: 1, verified: 0, pending: 1, passedTests: 0 });
    expect(validateAssessments([run])).toBeNull();
  });
  it("prioritises actual critical gaps and preserves manual actions when generating a plan", () => {
    const gap = guidedResponse(newAssessment("a", today), "security", "gap", "Revoked access remained active");
    const planned = generateImprovementPlan(gap, today), security = planned.findings.find(f => f.questionId === "security")!;
    expect(security).toMatchObject({ severity: "critical", due: "2026-12-12", owner: "Security lead" });
    expect(actionWorksheet(planned, security.id)).toContain("Expected evidence:");
    expect(actionWorksheet(planned, security.id)).toContain("Independent reviewer:");
    expect(readinessDashboard(planned, today)).toMatchObject({ criticalGaps: 1, status: "Needs action" });
    security.owner = "Confirmed owner"; security.due = "2027-01-01";
    expect(generateImprovementPlan(planned, today).findings.find(f => f.id === security.id)).toEqual(security);
    expect(readinessDashboard(planned, "2027-02-02").overdueFindings).toHaveLength(26);
  });
  it("rejects cyclic, unknown and unresolved action dependencies", () => {
    const run = generateImprovementPlan(newAssessment("a", today), today);
    const first = run.findings[0]!, second = run.findings[1]!;
    first.dependencies = [second.id]; second.dependencies = [first.id];
    expect(validateAssessments([run])).toContain("cycle");
    first.dependencies = ["missing"]; expect(validateAssessments([run])).toContain("dependencies");
    first.dependencies = []; second.status = "closed"; second.closureEvidence = "Checked"; second.verifiedBy = "Independent reviewer"; second.verifiedOn = today;
    expect(validateAssessments([run])).toContain("dependencies");
  });
  it("separates team submission from verification and invalidates a changed contribution", () => {
    const run = newAssessment("a", today);
    run.team = { comments: [], assignments: [{ questionId: "security", department: "Security", assignee: "IT lead", due: "2026-12-20", status: "submitted", note: "Evidence ready", reviewer: "", reviewedOn: "" }] };
    expect(validateAssessments([run])).toBeNull(); expect(readinessDashboard(run, today).verified).toBe(0);
    const a = run.team.assignments[0]!; a.status = "accepted"; a.reviewer = " it lead "; a.reviewedOn = today;
    expect(validateAssessments([run])).toContain("different reviewer");
    a.reviewer = "Security reviewer"; expect(validateAssessments([run])).toBeNull();
    const changed = guidedResponse(run, "security", "yes", "Updated test");
    expect(changed.team!.assignments[0]).toMatchObject({ status: "in_progress", reviewer: "", reviewedOn: "" });
    const scoped = reconcileTeamReviews(run, { ...run, profile: { ...run.profile, scope: "Changed" } });
    expect(scoped.team!.assignments[0]!.status).toBe("in_progress");
    const next = reassess(run, "b", today); expect(next.team!.assignments[0]!.status).toBe("assigned");
  });
});
