import type { AssessmentRun } from "./assessment";
import { recordDefinitions, type AssessmentRecordKind } from "./assessmentRecords";
import { readinessGuidance } from "./readinessGuidance";
import { suggestedDate } from "./readiness";
import { sourceChangeOpen } from "./sourceImpact";

export interface WorkReminder {
  title: string; owner: string; due: string; question: string; section: string;
  findingId?: string; department?: string; evidenceId?: string; recordId?: string; recordKind?: AssessmentRecordKind;
}

export function workReminders(run: AssessmentRun, today: string): WorkReminder[] {
  const reminders: WorkReminder[] = [];
  const owner = run.profile.owner || "Assessment owner";
  reminders.push({ title: "Review assessment round", owner, due: run.profile.nextReview, question: "scope", section: "scope" },
    { title: "Review legal sources", owner, due: run.profile.sourceReviewDue, question: "schedule", section: "scope" });
  for (const f of run.findings.filter(f => f.status !== "closed")) {
    reminders.push({ title: f.title, owner: f.owner, due: f.due, question: f.questionId, section: "findings", findingId: f.id });
  }
  for (const a of run.team?.assignments ?? []) {
    if (a.status !== "accepted") reminders.push({ title: readinessGuidance[a.questionId]!.plain, owner: a.assignee,
      department: a.department, due: a.due, question: a.questionId, section: "team" });
  }
  const replaced = new Set(run.evidenceItems?.map(item => item.supersedes));
  for (const e of run.evidenceItems ?? []) {
    if (!replaced.has(e.id)) reminders.push({ title: e.title + " · " + e.version, owner: e.owner, due: e.reviewDue,
      question: run.answers.find(a => a.checks?.some(c => c.evidenceIds.includes(e.id)))?.questionId ?? "scope", section: "evidence", evidenceId: e.id });
  }
  for (const r of run.records ?? []) {
    if (r.sourceImpact && sourceChangeOpen(r)) reminders.push({ title: "Re-review legal change · " + r.reference, owner: r.sourceImpact.owner,
      due: r.sourceImpact.due, question: "schedule", section: "records", recordId: r.id, recordKind: "source" });
    if (r.status === "reviewed") reminders.push({ title: recordDefinitions[r.kind].title + " · " + r.reference,
      owner: r.reviewer, due: r.reviewDue, question: recordDefinitions[r.kind].questionId, section: "records", recordId: r.id, recordKind: r.kind });
  }
  const through = suggestedDate(today, 7);
  return reminders.filter(r => r.due && r.due <= through)
    .sort((a, b) => a.due.localeCompare(b.due) || a.title.localeCompare(b.title));
}
