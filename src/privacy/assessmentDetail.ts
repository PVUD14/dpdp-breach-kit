import { isText, objectWithKeys, validatePrivacyWorkspace, type ProcessingPurpose } from "./model";
import { validReviewDate } from "./obligations";
import { controlsForQuestion } from "./assessmentCatalog";
import type { AssessmentAnswer, AssessmentRun } from "./assessment";
import { isCurrentCatalogue } from "./assessmentRecords";

export interface EvidenceItem {
  id: string; title: string; reference: string; version: string; owner: string;
  recordedOn: string; reviewDue: string; sha256: string; supersedes: string;
  repositoryUrl?: string;
}
export interface EvidenceRepository { baseUrl: string; approvedBy: string; approvedOn: string }
export interface ControlResult {
  id: string; result: "not_tested" | "pass" | "fail" | "not_applicable";
  testedBy: string; testedOn: string; observation: string; evidenceIds: string[];
  legalBasis?: string; retainedDuties?: string;
}
export interface PurposeExclusion { purposeId: string; legalBasis: string; reason: string; retainedDuties: string; evidenceIds: string[] }
export interface InventoryScope {
  mode: "organisation" | "selected"; rationale: string; purposes: ProcessingPurpose[];
}
export const detailedAssessment = (run: AssessmentRun) => run.catalogVersion !== "2026-12-05.1";
const id = (v: unknown): v is string => typeof v === "string" && /^[a-zA-Z0-9_-]{1,100}$/.test(v);
const texts = (v: Record<string, unknown>, keys: string[], empty = false) => keys.every(k => isText(v[k], empty));
const uniqueTexts = (v: unknown): v is string[] => Array.isArray(v) && v.length <= 200 && v.every(s => isText(s)) && new Set(v).size === v.length;
const stable = (v: unknown): string => JSON.stringify(v, (_k, value: unknown) => value && typeof value === "object" && !Array.isArray(value)
  ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))) : value);

// Use canonical paths so a shared hosting origin can be approved for a single repository.
function repositoryUrl(value: unknown): URL | null {
  if (!isText(value) || /[\\?#\s]/u.test(value)) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.href !== value) return null;
    for (const segment of url.pathname.split("/")) {
      const decoded = decodeURIComponent(segment);
      if (decoded === "." || decoded === ".." || /[\\/%?#\u0000-\u001f\u007f]/u.test(decoded)) return null;
    }
    return url;
  } catch { return null; }
}
export function approvedVersionUrl(value: unknown, repositories: EvidenceRepository[]): boolean {
  const url = repositoryUrl(value);
  return Boolean(url && !url.pathname.endsWith("/") && repositories.some(r => {
    const base = repositoryUrl(r.baseUrl);
    return base && base.pathname.endsWith("/") && base.origin === url.origin && url.pathname.startsWith(base.pathname);
  }));
}
export function findingEvidenceIssue(run: AssessmentRun, ids: string[] | undefined, verifiedOn: string, asOf: string): string | null {
  const items = run.evidenceItems ?? [];
  for (const id of ids ?? []) {
    const item = items.find(e => e.id === id);
    if (!item || item.recordedOn > verifiedOn || item.reviewDue <= asOf ||
      items.some(other => other.supersedes === id && other.recordedOn <= asOf)) {
      return "Review the finding's linked evidence. Select a current version dated on or before closure verification.";
    }
  }
  return null;
}

export function inventoryScopeChanged(run: AssessmentRun, inventory: ProcessingPurpose[]): boolean {
  if (!run.inventoryScope) return false;
  const selected = run.inventoryScope.mode === "organisation" ? inventory : inventory.filter(p => run.inventoryScope!.purposes.some(s => s.id === p.id));
  return stable([...selected].sort((a,b) => a.id.localeCompare(b.id))) !== stable([...run.inventoryScope.purposes].sort((a,b) => a.id.localeCompare(b.id)));
}
export function detailedAnswerIssues(run: AssessmentRun, answer: AssessmentAnswer, today: string): string[] {
  if (!detailedAssessment(run)) return [];
  const issues: string[] = [], items = run.evidenceItems ?? [];
  const scope = run.inventoryScope;
  if (!scope || !scope.rationale.trim() || (scope.mode === "selected" && !scope.purposes.length)) issues.push("Save the processing inventory scope and its rationale.");
  if (!isCurrentCatalogue(run) && scope?.purposes.length && !answer.purposeIds?.length) issues.push("Link at least one scoped processing purpose to this answer.");
  if (isCurrentCatalogue(run)) {
    for (const p of scope?.purposes ?? []) {
      if (answer.purposeIds?.includes(p.id)) continue;
      const exclusion = answer.purposeExclusions?.find(e => e.purposeId === p.id);
      if (!exclusion || ![exclusion.legalBasis, exclusion.reason, exclusion.retainedDuties].every(v => v.trim()) || !exclusion.evidenceIds.length) issues.push(p.purpose + ": cover this activity or record its evidenced exclusion and retained duties.");
      else if (exclusion.evidenceIds.some(id => !items.some(e => e.id === id && e.recordedOn <= answer.reviewedOn && e.reviewDue > today) || items.some(e => e.supersedes === id))) issues.push(p.purpose + ": exclusion evidence needs review.");
    }
    if (answer.status === "verified" && !answer.checks?.some(c => c.result === "pass")) issues.push("A verified answer needs a passed test. Use reviewed not-applicable for an entirely excluded control set.");
  }
  for (const c of controlsForQuestion(answer.questionId, run.catalogVersion)) {
    const result = answer.checks?.find(r => r.id === c.id);
    if (!result || result.result === "not_tested" || result.result === "fail") { issues.push(c.title + ": complete and pass the test or substantiate non-applicability."); continue; }
    if (!result.evidenceIds.length || !result.testedBy.trim() || !result.observation.trim() || !validReviewDate(result.testedOn) || result.testedOn > today) {
      issues.push(c.title + ": record the tester, date, outcome and evidence version."); continue;
    }
    if (answer.status === "not_applicable" && result.result !== "not_applicable") issues.push(c.title + ": the result must support the non-applicability decision.");
    if (isCurrentCatalogue(run) && result.result === "not_applicable" && (!result.legalBasis?.trim() || !result.retainedDuties?.trim())) issues.push(c.title + ": record the specific legal basis and retained duties for non-applicability.");
    for (const eid of result.evidenceIds) {
      const e = items.find(e => e.id === eid);
      if (!e || e.recordedOn > result.testedOn || e.reviewDue <= today || items.some(other => other.supersedes === eid)) issues.push(c.title + ": evidence is missing, superseded, dated after the test or due for review.");
    }
  }
  return [...new Set(issues)];
}
export function invalidateAssessmentReviews(run: AssessmentRun): AssessmentRun {
  return { ...run, ...(run.records ? { records: run.records.map(r => r.status === "archived" ? r : ({ ...r, status: "draft" as const, reviewer: "", reviewedOn: "", reviewDue: "" })) } : {}), ...(run.team ? { team: { ...run.team, assignments: run.team.assignments.map(a => ({ ...a, status: "assigned" as const, reviewer: "", reviewedOn: "" })) } } : {}), signoff: null, answers: run.answers.map(a => ({ ...a,
    status: a.status === "verified" ? "implemented" : a.status === "not_applicable" ? "unassessed" : a.status,
    reviewer: "", reviewedOn: "", reviewNote: "" })), dpia: { ...run.dpia, decision: "draft", reviewer: "", reviewedOn: "" } };
}
// Called after the base assessment shape is validated. Historical snapshots are
// validated independently of today's inventory so signed rounds remain portable.
export function validateAssessmentDetail(run: AssessmentRun): string | null {
  if (!["2026-12-05.1", "2026-12-05.2", "2026-12-05.3"].includes(run.catalogVersion)) return "Unsupported assessment catalogue. Use a compatible application version.";
  const items = run.evidenceItems === undefined ? [] : run.evidenceItems;
  if (!Array.isArray(items) || items.length > 200) return "Keep at most 200 evidence versions per assessment.";
  const repositories = run.evidenceRepositories === undefined ? [] : run.evidenceRepositories;
  if (!Array.isArray(repositories) || repositories.length > 40) return "Keep at most 40 approved evidence repositories per assessment.";
  const approvedBases = new Set<string>();
  for (const repo of repositories) {
    if (!objectWithKeys(repo, ["baseUrl", "approvedBy", "approvedOn"]) || !isText(repo.approvedBy) || !validReviewDate(repo.approvedOn) ||
      !repositoryUrl(repo.baseUrl)?.pathname.endsWith("/") || approvedBases.has(repo.baseUrl)) return "Use a distinct HTTPS repository base ending in /, an approving role and a valid approval date.";
    approvedBases.add(repo.baseUrl);
  }
  const evidenceIds = new Set<string>(), versions = new Set<string>(), superseded = new Set<string>();
  for (const e of items) {
    if (!objectWithKeys(e, ["id", "title", "reference", "version", "owner", "recordedOn", "reviewDue", "sha256", "supersedes", "repositoryUrl"]) ||
      !id(e.id) || evidenceIds.has(e.id) || !texts(e, ["title", "reference", "version", "owner"]) ||
      !validReviewDate(e.recordedOn) || !validReviewDate(e.reviewDue) || e.reviewDue <= e.recordedOn ||
      typeof e.sha256 !== "string" || (e.sha256 !== "" && !/^[a-f0-9]{64}$/.test(e.sha256)) ||
      typeof e.supersedes !== "string" || (e.supersedes !== "" && (!evidenceIds.has(e.supersedes) || superseded.has(e.supersedes)))) return "Check evidence versions, dates, SHA-256 fingerprints and superseded references.";
    if (e.repositoryUrl !== undefined && !approvedVersionUrl(e.repositoryUrl, repositories)) return "Use a version permalink within an approved HTTPS repository, without credentials, query or fragment.";
    const key = JSON.stringify([e.reference, e.version]);
    if (versions.has(key)) return "Use a distinct version for each evidence reference.";
    if (e.supersedes) {
      const old = items.find(i => i.id === e.supersedes)!;
      if (old.reference !== e.reference || e.recordedOn < old.recordedOn) return "A new version must retain its evidence reference and follow the earlier version's date.";
      superseded.add(e.supersedes);
    }
    evidenceIds.add(e.id); versions.add(key);
  }
  for (const finding of run.findings) {
    const links = finding.evidenceIds;
    if (links === undefined) continue;
    if (!uniqueTexts(links) || links.some(id => !evidenceIds.has(id))) return "Choose distinct finding evidence versions from this assessment.";
    if (finding.status === "closed" && links.some(id => {
      const item = items.find(e => e.id === id)!;
      return item.recordedOn > finding.verifiedOn || item.reviewDue <= finding.verifiedOn;
    })) return "Finding evidence must be dated and current at closure verification.";
  }
  const scope = run.inventoryScope;
  if (scope !== undefined && (!objectWithKeys(scope, ["mode", "rationale", "purposes"]) ||
    !["organisation", "selected"].includes(String(scope.mode)) || !isText(scope.rationale, true) ||
    validatePrivacyWorkspace({ format: "dpdp-privacy-workspace", version: 1, inventory: scope.purposes }))) return "Check the assessment inventory snapshot.";
  for (const answer of run.answers) {
    if (answer.purposeIds !== undefined && (!uniqueTexts(answer.purposeIds) || answer.purposeIds.some(p => !scope?.purposes.some(s => s.id === p)))) return "Answer purposes must belong to the saved assessment scope.";
    if (answer.purposeExclusions !== undefined) {
      if (!Array.isArray(answer.purposeExclusions) || answer.purposeExclusions.length > 200) return "Invalid purpose exclusions.";
      const excluded = new Set<string>();
      for (const e of answer.purposeExclusions) {
        if (!objectWithKeys(e, ["purposeId", "legalBasis", "reason", "retainedDuties", "evidenceIds"]) || !texts(e, ["purposeId", "legalBasis", "reason", "retainedDuties"], true) ||
          !scope?.purposes.some(p => p.id === e.purposeId) || excluded.has(e.purposeId) || answer.purposeIds?.includes(e.purposeId) || !uniqueTexts(e.evidenceIds) || e.evidenceIds.some(id => !evidenceIds.has(id))) return "Each purpose must be covered or explicitly excluded once, with valid evidence references.";
        excluded.add(e.purposeId);
      }
    }
    if (answer.checks !== undefined) {
      if (!Array.isArray(answer.checks) || answer.checks.length > controlsForQuestion(answer.questionId, run.catalogVersion).length) return "Invalid detailed control results.";
      const seen = new Set<string>();
      for (const r of answer.checks) {
        if (!objectWithKeys(r, ["id", "result", "testedBy", "testedOn", "observation", "evidenceIds", "legalBasis", "retainedDuties"]) ||
          !controlsForQuestion(answer.questionId, run.catalogVersion).some(c => c.id === r.id) || seen.has(r.id) ||
          !["not_tested", "pass", "fail", "not_applicable"].includes(String(r.result)) || !texts(r, ["testedBy", "observation"], true) ||
          !(r.testedOn === "" || validReviewDate(r.testedOn)) || !uniqueTexts(r.evidenceIds) || r.evidenceIds.some(e => !evidenceIds.has(e)) ||
          r.legalBasis !== undefined && !isText(r.legalBasis, true) || r.retainedDuties !== undefined && !isText(r.retainedDuties, true)) return "Check control results and evidence links.";
        seen.add(r.id);
      }
    }
    if (answer.status === "verified" || answer.status === "not_applicable") {
      const issue = detailedAnswerIssues(run, answer, answer.reviewedOn)[0];
      if (issue) return issue;
    }
  }
  return null;
}
