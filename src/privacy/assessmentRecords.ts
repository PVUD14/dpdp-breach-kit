import { isText, objectWithKeys, type PrivacyWorkspace } from "./model";
import type { AssessmentRun } from "./assessment";
import { validReviewDate } from "./obligations";
import { parseIsoWithOffset } from "../core/time";
import { legalSources, substantiveCommencement } from "./assessmentLaw";
import { assessmentQuestions } from "./assessmentCatalog";
import { validateSourceImpact, type SourceImpact } from "./sourceImpact";

export interface RecordField { key: string; label: string; options?: readonly string[]; required?: boolean; type?: "date" | "timestamp" | "number" }
const f = (key: string, label: string, required = true): RecordField => ({ key, label, required });
const select = (key: string, label: string, options: readonly string[]): RecordField => ({ key, label, options, required: true });
const date = (key: string, label: string, timestamp = false): RecordField => ({ key, label, type: timestamp ? "timestamp" : "date" });
const applicability = ["undetermined", "applies", "not_applicable"] as const;
export const recordDefinitions = {
  governance: { title: "Designation and specialist roles", questionId: "significant", scoped: false, fields: [
    select("designation", "SDF designation decision", ["undetermined", "not_designated", "designated"]), f("designationBasis", "Official designation/search reference and rationale"),
    date("designatedOn", "Designation date"), f("dpo", "DPO appointment reference", false), f("dpoLocation", "DPO country", false),
    f("reporting", "Governing-body reporting and grievance contact", false), f("auditor", "Independent data-auditor appointment and independence", false),
    date("cycleStart", "Start of the annual cycle being reviewed"), date("dpiaCompleted", "DPIA completed"), date("auditCompleted", "Data audit completed"),
    f("cyclePlan", "Current-cycle plan and earlier-cycle completion evidence", false), f("boardReport", "Significant-observation report / Board receipt reference", false),
    select("consentManager", "Registered Consent Manager role", ["undetermined", "not_operating", "assessed_separately"]),
    f("consentManagerBasis", "Consent Manager scope decision / separate assessment reference"),
  ] },
  notice: { title: "Notice and consent quality", questionId: "notice", scoped: true, fields: [
    f("itemisedData", "Itemised personal data in this notice"), f("purposes", "Specific purposes and goods / services / uses"), f("standalone", "Standalone and plain-language review"),
    f("withdrawalRoute", "Withdrawal route and comparable-ease test"), f("rightsRoute", "Rights and grievance routes"), f("boardRoute", "Board-complaint information / route review"),
    f("contact", "Published office / DPO business contact"), f("languages", "Language options and tested versions"), f("publication", "Publication location and evidence reference"),
    f("delivery", "Notice delivery / sampled presentation evidence"), f("necessity", "Field-level necessity and purpose review"), f("choice", "Affirmative choice, refusal and invalid-waiver checks"),
    select("legacy", "Pre-commencement customer notices", ["undetermined", "not_applicable", "planned", "complete"]), f("legacyBasis", "Legacy population / applicability rationale"),
    date("legacyTarget", "Internal rollout target (not a statutory fixed deadline)"), f("legacyEvidence", "Rollout / delivery / failure evidence", false),
  ] },
  processor: { title: "Processor agreement", questionId: "contracts", scoped: true, fields: [
    f("contract", "Valid signed agreement reference"), f("activities", "Activities and data covered"), f("security", "Reviewed security provisions"),
    f("incident", "Incident responsibilities and notification arrangements"), f("erasure", "Retention, erasure and confirmation arrangements"),
  ] },
  retention: { title: "Retention decision and dates", questionId: "retention", scoped: true, fields: [
    select("rule6", "Rule 6(1)(e) security retention", ["undetermined", "applies", "other_law", "not_applicable"]), f("rule6Basis", "Security-retention applicability / other-law basis"), date("securityFrom", "Security data/log retention starts (ISO time with offset)", true),
    select("rule8", "Rule 8(3) processing-record retention", applicability), f("rule8Basis", "Processing-record retention applicability / basis"), date("processedAt", "Relevant processing time (ISO time with offset)", true),
    date("purposeEndsAt", "Purpose ends / withdrawal takes effect (ISO time with offset)", true),
    select("schedule", "Third Schedule class", ["undetermined", "not_applicable", "ecommerce", "gaming", "social"]),
    { key: "users", label: "Registered users in India", type: "number" as const },
    select("schedulePurpose", "Third Schedule purpose", ["undetermined", "covered", "account_or_token_excluded", "not_applicable"]), f("scheduleBasis", "Class, threshold, purpose and exclusion rationale"),
    date("lastInteractionAt", "Last relevant contact or rights exercise (ISO time with offset)", true),
    date("noticeAt", "Advance erasure notice sent (ISO time with offset)", true), f("noticeEvidence", "Notice delivery / reactivation evidence", false),
    date("otherLawUntil", "Other-law retention ends (ISO time with offset)", true), f("otherLawBasis", "Other-law retention authority", false),
    select("hold", "Legal hold", ["none", "active"]), f("holdBasis", "Hold authority, scope and review reference", false), date("holdReview", "Review the hold by"),
    date("eraseAt", "Proposed erasure time (ISO time with offset)", true), f("processorPlan", "Processor copies, backups and completion-verification plan"),
  ] },
  verification: { title: "Parental / guardian consent verification", questionId: "children", scoped: true, fields: [
    select("type", "Verification type", ["parent", "guardian"]), f("method", "Verification method and authoritative source"),
    f("authority", "Adult identity/age check or competent guardian appointment and scope"), date("verifiedAt", "Authority verified at (ISO time with offset)", true),
    date("processingAt", "Processing would start / started (ISO time with offset)", true),
    f("consentProof", "Verifiable consent evidence reference"), f("safeguards", "Harm, tracking and advertising tests / retained duties"),
    f("exception", "Specific exception and conditions, if claimed", false),
  ] },
  rights: { title: "Rights-response quality", questionId: "access", scoped: true, fields: [
    select("kind", "Request type", ["access", "correction", "completion", "update", "erasure", "nomination", "grievance"]),
    f("route", "Published request route and required identifiers"), f("identity", "Proportionate identity / authority verification"),
    f("contact", "Business contact included in the response"), f("processingSummary", "Processing summary and source reconciliation", false),
    f("recipients", "Recipient identities / data shared / supported exception", false), f("outcome", "Verified outcome, destinations or retention rationale"),
    f("nominationAuthority", "Nomination authority reference", false), select("nomineeActivation", "Nominee activation", ["not_applicable", "registration_only", "activated"]),
    f("activationEvidence", "Death / incapacity activation evidence reference", false),
    { key: "grievanceDays", label: "Published grievance response period in days", type: "number" as const }, f("delivery", "Response delivery evidence"),
  ] },
  transfer: { title: "Transfer and restriction review", questionId: "transfers", scoped: true, fields: [
    f("recipient", "Recipient and data / traffic-data scope"), f("countryOrders", "Country-restriction notification review"), f("sector", "Applicable sector restrictions / decision"),
    f("foreignState", "Foreign-State access order review and controls"), f("sdfData", "Specified SDF-data/localisation decision and flow tests"),
    select("decision", "Transfer decision", ["undetermined", "permitted", "conditional", "prohibited"]), f("controls", "Conditions, controls or stopped-flow evidence"),
    select("implemented", "Flow controls verified", ["no", "yes"]),
  ] },
  source: { title: "Legal source and change review", questionId: "schedule", scoped: false, fields: [
    f("url", "Official source URL"), f("version", "Instrument number, version and publication date"),
    select("verification", "Official source verification", ["pending", "verified"]), date("effectiveOn", "Relevant effective date"),
    f("affectedQuestions", "Affected question IDs (comma separated)"), f("impact", "Applicability / amendment impact and continuing duties"),
    select("change", "Change follow-up", ["no_change", "open", "resolved"]), f("actionEvidence", "Change actions and resolution evidence", false),
  ] },
  government: { title: "Government information request / exercise", questionId: "state", scoped: false, fields: [
    select("exercise", "Record type", ["exercise", "actual"]), f("authority", "Authorised requester and legal power / purpose verification"), f("scope", "Order reference, data scope and necessity review"),
    date("receivedAt", "Received at (ISO time with offset)", true), date("dueAt", "Order deadline (ISO time with offset)", true),
    select("restricted", "Disclosure restricted by the order", ["no", "yes"]), f("recipients", "Authorised response recipients and handling controls"),
    select("disclosure", "Other disclosure proposed / made", ["none", "permission_pending", "permission_obtained"]), f("permission", "Written disclosure permission reference", false),
    select("status", "Request status", ["open", "responded"]), date("respondedAt", "Responded at (ISO time with offset)", true), f("receipt", "Response and delivery evidence", false),
  ] },
} satisfies Record<string, { title: string; questionId: string; scoped: boolean; fields: RecordField[] }>;
export type AssessmentRecordKind = keyof typeof recordDefinitions;
export interface AssessmentRecord {
  id: string; kind: AssessmentRecordKind; purposeId: string; reference: string; status: "draft" | "reviewed" | "archived";
  values: Record<string, string>; binding: string; evidenceIds: string[]; reviewer: string; reviewedOn: string; reviewDue: string;
  archiveReason?: string;
  sourceImpact?: SourceImpact;
}
export function emptyAssessmentRecord(kind: AssessmentRecordKind): AssessmentRecord {
  return { id: "", kind, purposeId: "", reference: "", status: "draft", values: Object.fromEntries(recordDefinitions[kind].fields.map(field => [field.key, field.options?.[0] ?? ""])),
    binding: "", evidenceIds: [], reviewer: "", reviewedOn: "", reviewDue: "" };
}
export const isCurrentCatalogue = (run: AssessmentRun) => run.catalogVersion === "2026-12-05.3";
export const stableRecord = (value: unknown): string => JSON.stringify(value, (_key, item: unknown) => item && typeof item === "object" && !Array.isArray(item)
  ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b))) : item);
export function recordBinding(record: AssessmentRecord, workspace: PrivacyWorkspace): string {
  let target: unknown;
  if (record.kind === "notice") target = workspace.consent?.notices.find(n => n.id === record.reference && n.purposeId === record.purposeId);
  if (record.kind === "rights") {
    const c = workspace.rightsCases?.find(c => c.request.id === record.reference);
    if (c) target = { request: c.request, receivedAt: c.receivedAt, targetDays: c.targetDays, verification: c.events.find(e => e.stage === "verified"), response: c.events.find(e => e.stage === "responded"), closure: c.events.find(e => e.stage === "closed") };
  }
  if (record.kind === "verification") target = workspace.consent?.events.find(e => e.id === record.reference);
  return target ? stableRecord(target) : "";
}
export function currentRecordEvidence(run: AssessmentRun, record: AssessmentRecord, today: string): string[] {
  const issues: string[] = [];
  if (record.status !== "reviewed" || !record.reviewer.trim() || !validReviewDate(record.reviewedOn) || record.reviewedOn > today || !validReviewDate(record.reviewDue) || record.reviewDue <= today) issues.push("Complete a current, dated record review.");
  if (!record.evidenceIds.length) issues.push("Link a reviewed evidence version.");
  for (const id of record.evidenceIds) {
    const item = run.evidenceItems?.find(e => e.id === id);
    if (!item || item.recordedOn > record.reviewedOn || item.reviewDue <= today || run.evidenceItems?.some(e => e.supersedes === id)) issues.push("Linked evidence is missing, superseded, too late or due for review.");
  }
  return issues;
}
const time = (v: string | undefined): number | null => v && parseIsoWithOffset(v).ok ? Date.parse(v) : null;
export function addCalendarYears(iso: string, years: number): string {
  // Calendar anniversaries in IST; 29 February is clamped to 28 February.
  const d = new Date(Date.parse(iso) + 330 * 60_000), month = d.getUTCMonth(), day = d.getUTCDate();
  d.setUTCDate(1); d.setUTCFullYear(d.getUTCFullYear() + years); d.setUTCMonth(month);
  const last = new Date(Date.UTC(d.getUTCFullYear(), month + 1, 0)).getUTCDate(); d.setUTCDate(Math.min(day, last));
  return new Date(d.getTime() - 330 * 60_000).toISOString();
}
export function retentionCalculation(record: AssessmentRecord, today: string) {
  const v = record.values, issues: string[] = [], explanation: string[] = [], minima: number[] = [];
  for (const [rule, start, title] of [["rule6", "securityFrom", "Rule 6(1)(e)"], ["rule8", "processedAt", "Rule 8(3)"]]) {
    if (v[rule!] === "undetermined") issues.push(title + ": resolve applicability.");
    if (v[rule!] === "applies") {
      const startTime = time(v[start!]);
      if (startTime === null) issues.push(title + ": record the relevant start time.");
      else { const until = addCalendarYears(v[start!]!, 1); minima.push(Date.parse(until)); explanation.push(`${title}: one calendar year from ${v[start!]} ends ${until}.`); }
    }
  }
  if (v["otherLawUntil"]) { const end = time(v["otherLawUntil"]); if (end !== null) minima.push(end); if (!v["otherLawBasis"]?.trim()) issues.push("Record the authority for other-law retention."); }
  if (v["rule6"] === "other_law" && (!v["otherLawUntil"] || !v["otherLawBasis"]?.trim())) issues.push("Record the different security-retention period required by another law and its authority.");
  if (v["schedule"] === "undetermined" || v["schedulePurpose"] === "undetermined") issues.push("Resolve Third Schedule class and purpose applicability.");
  const threshold = v["schedule"] === "gaming" ? 5_000_000 : 20_000_000;
  const classified = ["ecommerce", "gaming", "social"].includes(v["schedule"] ?? "");
  if (classified && (!/^\d+$/.test(v["users"] ?? "") || !Number.isSafeInteger(Number(v["users"])))) issues.push("Record a valid registered-user count for the schedule class.");
  if (classified && v["schedulePurpose"] === "not_applicable") issues.push("For a specified class, identify covered purposes or the account/token exclusion; the user threshold is evaluated separately.");
  let inactivityAt: string | null = null, noticeBy: string | null = null;
  if (classified && Number(v["users"]) >= threshold && v["schedulePurpose"] === "covered") {
    const last = time(v["lastInteractionAt"]);
    if (last === null) issues.push("Record the last relevant contact or rights exercise.");
    else {
      const baseline = Math.max(last, Date.parse(substantiveCommencement + "T00:00:00+05:30"));
      inactivityAt = addCalendarYears(new Date(baseline).toISOString(), 3); noticeBy = new Date(Date.parse(inactivityAt) - 48 * 3_600_000).toISOString();
      explanation.push(`Third Schedule: threshold ${threshold}; three years from the later of last relevant interaction and commencement gives ${inactivityAt}. Advance notice due by ${noticeBy}.`);
      const notice = time(v["noticeAt"]), now = Date.parse(today + "T00:00:00+05:30"), purposeEnd = time(v["purposeEndsAt"]);
      const inactivityTriggers = purposeEnd === null || purposeEnd >= Date.parse(inactivityAt);
      if (inactivityTriggers && notice !== null && (notice > Date.parse(noticeBy) || !v["noticeEvidence"]?.trim())) issues.push("Record evidence of timely advance notice, or review a revised lawful erasure plan.");
      if (notice !== null && notice > now + 86_400_000 - 1) issues.push("A notice sent time cannot be in the future.");
      if (inactivityTriggers && now >= Date.parse(noticeBy) && notice === null) issues.push("The advance notice is due; delivery evidence is missing.");
    }
  } else explanation.push("Third Schedule inactivity timing is not applied to this recorded class/threshold/purpose decision.");
  const minimumUntil = minima.length ? new Date(Math.max(...minima)).toISOString() : null;
  const purposeEnd = time(v["purposeEndsAt"]), triggers = [purposeEnd, inactivityAt ? Date.parse(inactivityAt) : null].filter((t): t is number => t !== null), trigger = triggers.length ? Math.min(...triggers) : null;
  const candidateAt = trigger === null ? minimumUntil : new Date(Math.max(trigger, ...minima)).toISOString();
  const erase = time(v["eraseAt"]);
  if (v["hold"] === "active") {
    if (!v["holdBasis"]?.trim() || !validReviewDate(v["holdReview"]) || v["holdReview"]! <= today) issues.push("Record the active hold authority and a future review date.");
    explanation.push("Active hold: erasure is paused pending a reviewed release. This is not itself a control failure.");
  } else {
    if (erase === null) issues.push("Record the proposed erasure time or an active reviewed hold.");
    if (erase !== null && minimumUntil && erase < Date.parse(minimumUntil)) issues.push("Proposed erasure precedes a recorded legal retention minimum.");
    if (erase !== null && inactivityAt && erase > Math.max(Date.parse(inactivityAt), ...minima)) issues.push("Proposed erasure is after the inactivity deadline without a recorded longer legal retention requirement.");
    if (erase !== null && time(v["noticeAt"]) !== null && inactivityAt && (purposeEnd === null || purposeEnd >= Date.parse(inactivityAt)) && erase < time(v["noticeAt"])! + 48 * 3_600_000) issues.push("Allow at least 48 hours after the advance notice before scheduled inactivity erasure.");
  }
  return { minimumUntil, inactivityAt, noticeBy, candidateAt, held: v["hold"] === "active", explanation, issues };
}
export function sdfCycle(record: AssessmentRecord, today: string) {
  const v = record.values, issues: string[] = [];
  if (v["designation"] !== "designated") return { due: null, issues };
  const start = v["cycleStart"], designation = v["designatedOn"];
  if (!validReviewDate(designation) || !validReviewDate(start) || start < designation) return { due: null, issues: ["Record designation and annual-cycle start dates."] };
  const years = Number(start.slice(0, 4)) - Number(designation.slice(0, 4));
  const anniversary = addCalendarYears(designation + "T00:00:00+05:30", years);
  if (new Date(Date.parse(anniversary) + 330 * 60_000).toISOString().slice(0, 10) !== start || start > today) issues.push("The cycle must start on a designation anniversary, no later than the review date.");
  const due = new Date(Date.parse(addCalendarYears(start + "T00:00:00+05:30", 1)) + 330 * 60_000).toISOString().slice(0, 10);
  if (!v["dpo"]?.trim() || v["dpoLocation"]?.trim().toLowerCase() !== "india" || !v["reporting"]?.trim() || !v["auditor"]?.trim() || !v["cyclePlan"]?.trim()) issues.push("Complete India-based DPO, governing-body reporting, independent auditor and cycle-plan evidence.");
  for (const key of ["dpiaCompleted", "auditCompleted"]) if (v[key] && (!validReviewDate(v[key]) || v[key]! < start || v[key]! >= due || v[key]! > today)) issues.push("Completed DPIA/data audit must be dated within this cycle and not in the future.");
  if (due <= today) issues.push("The recorded annual cycle has ended. Record completion and open the current cycle with prior-cycle evidence.");
  if ((v["dpiaCompleted"] || v["auditCompleted"]) && !v["boardReport"]?.trim()) issues.push("Record significant-observation reporting evidence for completed DPIA/data audit work.");
  return { due, issues };
}
export function recordIssues(run: AssessmentRun, record: AssessmentRecord, today: string, workspace?: PrivacyWorkspace): string[] {
  const issues = currentRecordEvidence(run, record, today), v = record.values;
  const definition = recordDefinitions[record.kind];
  for (const field of definition.fields as RecordField[]) if (field.required && !v[field.key]?.trim()) issues.push("Complete: " + field.label + ".");
  if (workspace && record.binding !== recordBinding(record, workspace)) issues.push("The linked operational record changed or was removed. Reconcile it and review again.");
  if (record.kind === "notice") {
    if (v["legacy"] === "undetermined") issues.push("Resolve existing-customer notice applicability.");
    if (v["legacy"] === "planned" && (!validReviewDate(v["legacyTarget"]) || v["legacyTarget"]! <= today)) issues.push("Record a future internal legacy-notice rollout target and track completion.");
    if (v["legacy"] === "complete" && !v["legacyEvidence"]?.trim()) issues.push("Record legacy-notice delivery and failure follow-up evidence.");
  }
  if (record.kind === "retention") issues.push(...retentionCalculation(record, today).issues);
  if (record.kind === "governance") {
    if (v["designation"] === "undetermined" || v["consentManager"] === "undetermined") issues.push("Resolve SDF designation and Consent Manager scope.");
    issues.push(...sdfCycle(record, today).issues);
  }
  if (record.kind === "verification") {
    const verified = time(v["verifiedAt"]), processing = time(v["processingAt"]);
    if (verified === null || processing === null || verified > processing) issues.push("Authority verification must precede or accompany the start of processing.");
    if (verified !== null && verified >= Date.parse(today + "T00:00:00+05:30") + 86_400_000) issues.push("Verification cannot be recorded in the future.");
    const event = workspace?.consent?.events.find(e => e.id === record.reference);
    if (event && (event.action !== "grant" || verified === null || verified > Date.parse(event.at) || !workspace?.consent?.notices.some(n => n.id === event.noticeId && n.purposeId === record.purposeId))) issues.push("Bind verification to a grant for this purpose and verify authority before the grant.");
  }
  if (record.kind === "rights") {
    if (v["kind"] === "access" && (!v["processingSummary"]?.trim() || !v["recipients"]?.trim())) issues.push("Reconcile the processing summary and recipient/disclosure information.");
    if (v["kind"] === "nomination" && (!v["nominationAuthority"]?.trim() || v["nomineeActivation"] === "not_applicable")) issues.push("Record nomination authority and registration/activation status.");
    if (v["nomineeActivation"] === "activated" && !v["activationEvidence"]?.trim()) issues.push("Record the nominee activation evidence reference.");
    if (v["kind"] === "grievance" && (!/^\d+$/.test(v["grievanceDays"] ?? "") || Number(v["grievanceDays"]) > 90)) issues.push("Record the published grievance response period from 0 to 90 days.");
    const c = workspace?.rightsCases?.find(c => c.request.id === record.reference), response = c?.events.find(e => e.stage === "responded");
    if (c && (c.request.kind !== v["kind"] || !response || !response.businessContact?.trim() || response.businessContact.trim() !== v["contact"]?.trim())) issues.push("Reconcile the request kind and the business contact actually included in the response.");
    if (c?.request.kind === "grievance" && c.targetDays !== Number(v["grievanceDays"])) issues.push("The case target differs from the reviewed published grievance period.");
  }
  if (record.kind === "transfer" && (v["decision"] === "undetermined" || v["implemented"] !== "yes")) issues.push("Resolve the transfer decision and verify required controls or stopped-flow evidence.");
  if (record.kind === "source") {
    if (v["verification"] !== "verified") issues.push("Verify the official source before relying on it.");
    if (v["change"] === "open" || v["change"] === "resolved" && !v["actionEvidence"]?.trim()) issues.push("Resolve and evidence the source-change actions.");
    try { const url = new URL(v["url"]!); if (url.protocol !== "https:" || url.username || url.password) issues.push("Use an HTTPS source URL without credentials."); } catch { issues.push("Enter a valid official source URL."); }
    if (v["affectedQuestions"]?.split(",").some(id => !assessmentQuestions.some(q => q.id === id.trim()))) issues.push("Use known question IDs for the source impact.");
  }
  if (record.kind === "government") {
    const received = time(v["receivedAt"]), due = time(v["dueAt"]), responded = time(v["respondedAt"]);
    if (received === null || due === null || due < received) issues.push("Record receipt and an order deadline after receipt.");
    if (v["restricted"] === "yes" && (v["disclosure"] === "permission_pending" || v["disclosure"] === "permission_obtained" && !v["permission"]?.trim())) issues.push("Resolve written permission before any restricted disclosure.");
    if (v["status"] === "responded" && (responded === null || received !== null && responded < received || !v["receipt"]?.trim())) issues.push("Record the response time and receipt evidence.");
    if (responded !== null && responded >= Date.parse(today + "T00:00:00+05:30") + 86_400_000) issues.push("A recorded response cannot be in the future.");
    if (v["status"] === "open" && due !== null && due < Date.parse(today + "T00:00:00+05:30")) issues.push("Government-request deadline passed without a recorded response.");
    if (responded !== null && due !== null && responded > due) issues.push("Response was after the recorded order deadline; record the revised authority/deadline and review the incident.");
  }
  return [...new Set(issues)];
}
export function validateAssessmentRecords(run: AssessmentRun): string | null {
  if (run.records === undefined) return null;
  if (!Array.isArray(run.records) || run.records.length > 300) return "Keep at most 300 assessment review records per round.";
  const ids = new Set<string>(), keys = new Set<string>();
  for (const raw of run.records) {
    if (!objectWithKeys(raw, ["id", "kind", "purposeId", "reference", "status", "values", "binding", "evidenceIds", "reviewer", "reviewedOn", "reviewDue", "archiveReason", "sourceImpact"]) ||
      !isText(raw.id) || !/^[a-zA-Z0-9_-]{1,100}$/.test(raw.id) || ids.has(raw.id) || !Object.hasOwn(recordDefinitions, String(raw.kind))) return "Invalid assessment record identity or type.";
    const r = raw as unknown as AssessmentRecord, def = recordDefinitions[r.kind], fields = def.fields as RecordField[];
    if (!isText(r.reference) || !isText(r.purposeId, !def.scoped) || (def.scoped && r.status === "reviewed" && !run.inventoryScope?.purposes.some(p => p.id === r.purposeId)) || (!def.scoped && r.purposeId !== "") ||
      !["draft", "reviewed", "archived"].includes(r.status) || (r.archiveReason !== undefined && !isText(r.archiveReason, true)) || (r.status === "archived" && !isText(r.archiveReason)) || !objectWithKeys(r.values, fields.map(f => f.key)) || fields.some(f => !isText(r.values[f.key], true)) ||
      typeof r.binding !== "string" || r.binding.length > 100_000 || !Array.isArray(r.evidenceIds) || r.evidenceIds.length > 200 || new Set(r.evidenceIds).size !== r.evidenceIds.length ||
      r.evidenceIds.some(id => !run.evidenceItems?.some(e => e.id === id)) || !isText(r.reviewer, true) ||
      ![r.reviewedOn, r.reviewDue].every(d => d === "" || validReviewDate(d))) return "Check record scope, fields, evidence and dates.";
    const key = JSON.stringify([r.kind, r.purposeId, r.reference]); if (r.status !== "archived" && keys.has(key)) return "A review record already exists for this type, scope and reference.";
    const impactIssue = validateSourceImpact(run, r); if (impactIssue) return impactIssue;
    ids.add(r.id); if (r.status !== "archived") keys.add(key);
    for (const field of fields) {
      const value = r.values[field.key]!;
      if (field.options && !field.options.includes(value) || value && field.type === "date" && !validReviewDate(value) ||
        value && field.type === "timestamp" && !parseIsoWithOffset(value).ok || value && field.type === "number" && (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)))) return "Check the options, dates and numbers in " + def.title + ".";
    }
    if (r.status === "reviewed") { const issue = recordIssues(run, r, r.reviewedOn)[0]; if (issue) return def.title + ": " + issue; }
  }
  return null;
}
export const requiredSourceIds = legalSources.slice(0, 4).map(s => s.id);
