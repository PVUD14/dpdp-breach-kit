import { isText, objectWithKeys } from "./model";
import { validReviewDate } from "./obligations";
import { assessmentQuestions, controlsForQuestion } from "./assessmentCatalog";
import type { AssessmentRun } from "./assessment";
import type { AssessmentRecord } from "./assessmentRecords";

export const sourceTemplates = {
  "breach-notice-en": "English Data Principal breach notice",
  "breach-notice-hi": "Hindi Data Principal breach notice",
  "board-initial": "Initial Board intimation",
  "board-detailed": "Detailed Board report",
  "consent-notice": "Purpose notice",
  "rights-reply": "Rights and grievance reply",
} as const;

export interface SourceImpact {
  owner: string; identifiedOn: string; due: string; controlIds: string[]; templateIds: string[];
  templateVersions?: Record<string, string>;
}
export const sourceControls = (run: AssessmentRun) => assessmentQuestions.flatMap(q => controlsForQuestion(q.id, run.catalogVersion));
const knownIds = (value: unknown, options: Set<string>): value is string[] =>
  Array.isArray(value) && value.length <= options.size && value.every(id => options.has(id)) && new Set(value).size === value.length;

export function validateSourceImpact(run: AssessmentRun, record: AssessmentRecord): string | null {
  const assignment = record.sourceImpact;
  if (assignment === undefined) return null;
  if (record.kind !== "source" || !objectWithKeys(assignment, ["owner", "identifiedOn", "due", "controlIds", "templateIds", "templateVersions"]) ||
    !isText(assignment.owner) || !validReviewDate(assignment.identifiedOn) || !validReviewDate(assignment.due) || assignment.due < assignment.identifiedOn ||
    !knownIds(assignment.controlIds, new Set(sourceControls(run).map(c => c.id))) || !knownIds(assignment.templateIds, new Set(Object.keys(sourceTemplates))) ||
    !(assignment.controlIds.length || assignment.templateIds.length)) return "Assign the source change to an owner, valid dates and at least one known control or output template.";
  if (record.values["change"] === "no_change") return "Use open or resolved for an assigned source change.";
  if (assignment.templateVersions !== undefined && (!objectWithKeys(assignment.templateVersions, assignment.templateIds) ||
    Object.values(assignment.templateVersions).some(version => !isText(version)))) return "Record a version only for an affected output template.";
  if (record.status === "reviewed" && assignment.templateIds.some(id => !assignment.templateVersions?.[id])) return "Record the inspected version of each affected output template.";
  if (record.status === "reviewed" && (record.values["change"] !== "resolved" || record.reviewedOn < assignment.identifiedOn)) return "Review and resolve the change on or after its identification date.";
  return null;
}

export function sourceChangeOpen(record: AssessmentRecord): boolean {
  return record.kind === "source" && record.status !== "archived" && (record.values["change"] === "open" ||
    Boolean(record.sourceImpact && record.status !== "reviewed"));
}

export function controlRetestIssues(run: AssessmentRun, record: AssessmentRecord, today: string): string[] {
  if (!record.sourceImpact || record.status === "archived") return [];
  const { controlIds, identifiedOn } = record.sourceImpact, issues: string[] = [];
  for (const id of controlIds) {
    const check = run.answers.flatMap(a => a.checks ?? []).find(c => c.id === id);
    if (!check || !["pass", "not_applicable"].includes(check.result) || !check.testedBy.trim() || !check.observation.trim() ||
      check.testedOn < identifiedOn || check.testedOn > today || !check.evidenceIds.length || check.evidenceIds.some(id =>
        !run.evidenceItems?.some(e => e.id === id && e.recordedOn <= check.testedOn && e.reviewDue > today) || run.evidenceItems?.some(e => e.supersedes === id))) {
      issues.push(`${record.reference} · retest ${id} against the source change identified on ${identifiedOn}.`);
    }
  }
  return issues;
}

export function sourceScopeChanged(previous: AssessmentRecord | undefined, next: AssessmentRecord): boolean {
  if (!next.sourceImpact || next.status === "archived") return false;
  if (!previous?.sourceImpact) return true;
  if (previous.values["change"] === "resolved" && next.values["change"] === "open") return true;
  const signature = (r: AssessmentRecord) => JSON.stringify([r.reference, r.values["url"], r.values["version"], r.values["effectiveOn"], r.values["impact"],
    r.sourceImpact!.identifiedOn, [...r.sourceImpact!.controlIds].sort(), [...r.sourceImpact!.templateIds].sort()]);
  return signature(previous) !== signature(next);
}
