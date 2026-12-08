import { expect, it } from "vitest";
import { newAssessment } from "../src/privacy/assessment";
import { workReminders } from "../src/privacy/workInbox";

it("shows earlier, current and next-week work by owner and omits completed or superseded work", () => {
  const run = newAssessment("round", "2026-12-01");
  run.profile.owner = "Privacy";
  run.profile.nextReview = "2026-12-16";
  run.profile.sourceReviewDue = "2026-12-08";
  const evidence = { id: "e1", title: "Audit", recordedOn: "2026-12-01", reference: "register", owner: "IT",
    version: "1", sha256: "", supersedes: "", reviewDue: "2026-12-07" };
  run.evidenceItems = [evidence, { ...evidence, id: "e2", version: "2", supersedes: "e1", reviewDue: "2026-12-15" }];
  const finding = { id: "f", title: "Review access", questionId: "scope", severity: "high" as const, action: "Review access",
    owner: "Privacy", due: "2026-12-06", status: "open" as const, closureEvidence: "", verifiedBy: "", verifiedOn: "" };
  run.findings = [finding, { ...finding, id: "done", title: "Closed", status: "closed" }];
  expect(workReminders(run, "2026-12-08").map(i => [i.title, i.owner, i.due])).toEqual([
    ["Review access", "Privacy", "2026-12-06"], ["Review legal sources", "Privacy", "2026-12-08"], ["Audit · 2", "IT", "2026-12-15"]]);
});
