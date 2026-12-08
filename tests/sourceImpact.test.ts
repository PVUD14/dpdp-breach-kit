import { expect, it } from "vitest";
import { assessmentBlockers, assessmentCalendar } from "../src/privacy/assessment";
import { validateAssessmentRecords } from "../src/privacy/assessmentRecords";
import { controlRetestIssues, sourceChangeOpen, validateSourceImpact } from "../src/privacy/sourceImpact";
import { workReminders } from "../src/privacy/workInbox";
import { replaceAssessmentRecord } from "../src/ui/privacyAssessmentRecords";
import { completeReviewFixture, reviewWorkspace } from "./assessmentFixtures";
import { parsePrivacyWorkspace } from "../src/privacy/model";

function change() {
  const run = completeReviewFixture();
  const source = structuredClone(run.records!.find(r => r.kind === "source")!);
  const answer = run.answers.find(a => a.questionId === "breach")!;
  const check = structuredClone(answer.checks![0]!);
  source.status = "draft"; source.values["change"] = "open";
  source.sourceImpact = {owner:"Content lead", identifiedOn:"2026-12-06", due:"2026-12-08",
    controlIds:[check.id], templateIds:["breach-notice-en"]};
  return {run:replaceAssessmentRecord(run, source), source, check};
}

it("loads earlier source records without impact assignments", () => {
  const workspace = reviewWorkspace();
  expect(parsePrivacyWorkspace(JSON.stringify(workspace))).toEqual(workspace);
  expect(workspace.assessments[0]!.records!.every(r => !sourceChangeOpen(r))).toBe(true);
});

it("reopens affected control tests and schedules the owner until the change is resolved", () => {
  const {run, source, check} = change();
  expect(run.answers.find(a => a.questionId === "breach")!.checks?.some(c => c.id === check.id)).toBe(false);
  expect(run.answers.find(a => a.questionId === "guardian")!.status).toBe("verified");
  expect(controlRetestIssues(run, source, "2026-12-07")).toHaveLength(1);
  expect(assessmentBlockers(run, "2026-12-07", run.inventoryScope!.purposes)).toContainEqual(expect.stringContaining("retest " + check.id));
  expect(workReminders(run, "2026-12-07")).toContainEqual(expect.objectContaining({owner:"Content lead", due:"2026-12-08", recordId:source.id}));
  expect(assessmentCalendar(run, "2026-12-07")).toContain("Re-review source change");
  const answer = run.answers.find(a=>a.questionId === "breach")!;
  answer.checks!.push(check);
  expect(controlRetestIssues(run, source, "2026-12-07")).toHaveLength(1);
  check.testedOn = "2026-12-07";
  expect(controlRetestIssues(run, source, "2026-12-07")).toEqual([]);
});

it("requires version, linked evidence and current control results to close a change", () => {
  const {run, source, check} = change();
  source.status = "reviewed"; source.reviewedOn = "2026-12-07"; source.values["change"] = "resolved";
  expect(validateAssessmentRecords(run)).toMatch(/inspected version/);
  source.sourceImpact!.templateVersions = {"breach-notice-en":"Approved English draft v2"};
  expect(validateAssessmentRecords(run)).toMatch(/evidence the source-change/);
  source.values["actionEvidence"] = "Reviewed the sample wording and linked approval pack.";
  run.answers.find(a=>a.questionId === "breach")!.checks!.push({...check,testedOn:"2026-12-07"});
  expect(validateAssessmentRecords(run)).toBeNull();
  expect(sourceChangeOpen(source)).toBe(false);
  expect(assessmentCalendar(run, "2026-12-07")).not.toContain("Re-review source change");
  expect(parsePrivacyWorkspace(JSON.stringify(reviewWorkspace(run))).assessments?.[0]?.records?.find(r=>r.id === source.id)?.sourceImpact).toEqual(source.sourceImpact);
});

it("rejects unknown or duplicate control and template IDs and out-of-scope template versions", () => {
  const {run, source, check} = change();
  const prior = source.sourceImpact!;
  for (const edit of [{controlIds:["invented"]},{templateIds:["invented"]},{controlIds:[check.id,check.id]},
    {due:"2026-12-04"},{templateVersions:{"rights-reply":"wrong output"}}]) {
    expect(validateSourceImpact(run,{...source,sourceImpact:{...prior,...edit}})).toBeTruthy();
  }
});
