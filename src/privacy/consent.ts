import { isText, objectWithKeys, type PrivacyWorkspace, type ProcessingPurpose } from "./model";
import { parseIsoWithOffset } from "../core/time";

export interface NoticeScope { serviceId: string; serviceName: string; purpose: string; categories: string[] }
export function captureNoticeScope(p: ProcessingPurpose): NoticeScope {
  return { serviceId: p.serviceId, serviceName: p.serviceName, purpose: p.purpose, categories: [...p.categories] };
}
export function scopeMatches(scope: NoticeScope, p: ProcessingPurpose): boolean {
  return scope.serviceId === p.serviceId && scope.serviceName === p.serviceName && scope.purpose === p.purpose &&
    scope.categories.length === p.categories.length && scope.categories.every(c => p.categories.includes(c));
}

export interface PurposeNotice {
  issuedScope?: NoticeScope;
  id: string; purposeId: string; version: string; language: string; wording: string; operator: string; at: string;
}
export interface ConsentRequest {
  format: "dpdp-consent-request"; id: string; subjectRef: string; noticeId: string; action: "grant" | "withdraw"; at: string;
}
export interface ConsentEvent extends ConsentRequest {
  operator: string; recordedAt: string; evidence: string; destinations: string[];
}
export interface ConsentDelivery {
  eventId: string; destination: string; status: "confirmed" | "failed"; at: string; reference: string;
}
export interface ConsentRecords {
  notices: PurposeNotice[]; events: ConsentEvent[]; deliveries: ConsentDelivery[];
}
export function emptyConsent(): ConsentRecords { return { notices: [], events: [], deliveries: [] }; }
const requestKeys = ["format", "id", "subjectRef", "noticeId", "action", "at"];
const validTime = (value: unknown): value is string => typeof value === "string" && parseIsoWithOffset(value).ok;

function requestFields(r: Record<string, unknown>): boolean {
  return r["format"] === "dpdp-consent-request" && isText(r["id"]) && isText(r["noticeId"]) && typeof r["subjectRef"] === "string" &&
    /^[A-Za-z0-9_-]{1,120}$/.test(r["subjectRef"]) && ["grant", "withdraw"].includes(String(r["action"])) && validTime(r["at"]);
}
export function parseConsentRequest(text: string): ConsentRequest {
  if (new TextEncoder().encode(text).length > 16000) throw new Error("Consent request exceeds 16 KB.");
  let r: unknown;
  try { r = JSON.parse(text); } catch { throw new Error("Choose a valid consent request JSON."); }
  if (!objectWithKeys(r, requestKeys) || !requestFields(r)) throw new Error("The consent request has invalid or unexpected fields.");
  return r as unknown as ConsentRequest;
}
export function validateConsent(raw: unknown, inventory: ProcessingPurpose[]): string | null {
  if (!objectWithKeys(raw, ["notices", "events", "deliveries"]) ||
    !Array.isArray(raw["notices"]) || !Array.isArray(raw["events"]) || !Array.isArray(raw["deliveries"])) return "Invalid consent workspace.";
  const notices = new Map<string, PurposeNotice>(), versionKeys = new Set<string>();
  for (const n of raw["notices"]) {
    if (!objectWithKeys(n, ["id", "purposeId", "version", "language", "wording", "operator", "at", "issuedScope"]) ||
      !["id","purposeId","version","language","wording","operator"].every(k => isText(n[k])) || !validTime(n["at"])) return "Check the notice version, wording, language, date and role.";
    const notice = n as unknown as PurposeNotice, key = JSON.stringify([notice.purposeId, notice.language, notice.version]);
    if (!inventory.some(p => p.id === notice.purposeId) || notices.has(notice.id) || versionKeys.has(key)) return "Notice versions need a known purpose and unique language/version combination.";
    if (notice.issuedScope !== undefined) {
      const scope = notice.issuedScope;
      if (!objectWithKeys(scope, ["serviceId","serviceName","purpose","categories"]) ||
        ![scope.serviceId, scope.serviceName, scope.purpose].every(v => isText(v)) ||
        !Array.isArray(scope.categories) || !scope.categories.every(c => isText(c)) || new Set(scope.categories).size !== scope.categories.length) return "Invalid issued notice scope.";
    }
    notices.set(notice.id, notice); versionKeys.add(key);
  }
  const events = new Map<string, ConsentEvent>(), latest = new Map<string, ConsentEvent>();
  for (const value of raw["events"]) {
    if (!objectWithKeys(value, [...requestKeys, "operator", "recordedAt", "evidence", "destinations"]) || !requestFields(value) ||
      !isText(value["operator"]) || !isText(value["evidence"]) || !validTime(value["recordedAt"]) || !Array.isArray(value["destinations"]) ||
      !value["destinations"].every(x => isText(x)) || new Set(value["destinations"]).size !== value["destinations"].length) return "Invalid consent event or downstream destination.";
    const event = value as unknown as ConsentEvent, n = notices.get(event.noticeId);
    if (!n || events.has(event.id) || Date.parse(event.at) < Date.parse(n.at) || Date.parse(event.recordedAt) < Date.parse(event.at)) return "Check the consent notice, unique request reference and event times.";
    const key = JSON.stringify([event.subjectRef, n.purposeId]), previous = latest.get(key);
    if (previous && Date.parse(previous.at) > Date.parse(event.at)) return "Reconcile an out-of-order consent request before recording it.";
    if (event.action === "withdraw" && previous?.action !== "grant") return "Withdrawal requires a recorded grant for this subject and purpose.";
    if (event.action === "grant" && previous?.action === "grant" && previous.noticeId === event.noticeId) return "Consent for this version is already recorded.";
    latest.set(key, event); events.set(event.id, event);
  }
  for (const d of raw["deliveries"]) {
    if (!objectWithKeys(d, ["eventId","destination","at","status","reference"]) || !isText(d["eventId"]) || !isText(d["destination"]) ||
      !validTime(d["at"]) || !["confirmed","failed"].includes(String(d["status"])) || !isText(d["reference"])) return "A downstream result requires an event, date, system and evidence reference.";
    const e = events.get(d["eventId"]);
    if (!e || !e.destinations.includes(d["destination"]) || Date.parse(d["at"]) < Date.parse(e.at)) return "Downstream evidence must refer to a recorded destination after the consent event.";
  }
  return null;
}

export function recordConsent(workspace: PrivacyWorkspace, request: ConsentRequest, operator: string, evidence: string, when: string): PrivacyWorkspace {
  const records = workspace.consent ?? emptyConsent();
  const notice = records.notices.find(n => n.id === request.noticeId), purpose = workspace.inventory.find(p => p.id === notice?.purposeId);
  if (!purpose || (request.action === "grant" && purpose.ground !== "consent")) throw new Error("New grants require a purpose currently processed on consent.");
  if (request.action === "grant" && (!notice?.issuedScope || !scopeMatches(notice.issuedScope, purpose))) {
    throw new Error("Issue a notice for the confirmed processing scope before accepting a new grant.");
  }
  if (records.events.some(e => e.id === request.id)) throw new Error("This request reference was already recorded.");
  const purposeNotices = new Set(records.notices.filter(n => n.purposeId === purpose.id).map(n => n.id));
  const activeDestinations = new Set<string>();
  for (const prior of records.events) {
    if (prior.subjectRef !== request.subjectRef || !purposeNotices.has(prior.noticeId)) continue;
    if (prior.action === "withdraw") activeDestinations.clear();
    else for (const system of prior.destinations) activeDestinations.add(system);
  }
  const destinations = [...new Set([...purpose.systems, ...purpose.processors, ...(request.action === "withdraw" ? activeDestinations : [])])];
  const event: ConsentEvent = { ...request, operator, recordedAt: when, evidence, destinations };
  const next = { ...records, events: [...records.events, event] };
  const error = validateConsent(next, workspace.inventory);
  if (error) throw new Error(error);
  return { ...workspace, consent: next };
}
export interface PublicPurposeNotice {
  format: "dpdp-public-purpose-notice/1"; noticeId: string; purposeId: string; service: string; purpose: string;
  version: string; language: string; wording: string; issuedAt: string;
}
export function publicPurposeNotice(notice: PurposeNotice, scope: ProcessingPurpose): PublicPurposeNotice {
  if (scope.id !== notice.purposeId) throw new Error("The purpose does not match the notice.");
  return { format: "dpdp-public-purpose-notice/1", noticeId: notice.id, purposeId: scope.id, service: notice.issuedScope?.serviceName ?? "Historical service unverified",
    purpose: notice.issuedScope?.purpose ?? "Historical purpose unverified", version: notice.version, language: notice.language, wording: notice.wording, issuedAt: notice.at };
}
export function parsePublicNotice(text: string): PublicPurposeNotice {
  if (new TextEncoder().encode(text).length > 64_000) throw new Error("The notice file exceeds 64 KB.");
  let v: unknown;
  try { v = JSON.parse(text); } catch { throw new Error("Choose a public purpose notice JSON file."); }
  if (!objectWithKeys(v, ["format","noticeId","purposeId","service","purpose","version","language","wording","issuedAt"]) ||
      v["format"] !== "dpdp-public-purpose-notice/1" || !validTime(v["issuedAt"]) ||
      !["noticeId","purposeId","service","purpose","version","language","wording"].every(k => isText(v[k]))) {
    throw new Error("Check the public notice format and fields.");
  }
  return v as unknown as PublicPurposeNotice;
}
