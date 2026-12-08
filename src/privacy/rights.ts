import { isText, objectWithKeys } from "./model";
import { parseIsoWithOffset } from "../core/time";

export const requestKinds = ["access", "correction", "completion", "update", "erasure", "nomination", "grievance"] as const;
export type RequestKind = typeof requestKinds[number];
export interface RightsRequest {
  format: "dpdp-rights-request/1"; id: string; kind: RequestKind; subjectRef: string;
  service: string; details: string; nomineeRef: string; createdAt: string;
}
export interface RightsEvent {
  businessContact?: string;
  stage: "assigned" | "awaiting_information" | "verified" | "responded" | "closed"; at: string; role: string; evidence: string; response: string;
}
export interface RightsCase {
  request: RightsRequest; receivedAt: string; targetDays: number | null; events: RightsEvent[];
  portalSubmission?: { actor: string; role: string; authority: string };
}
export interface RightsReply {
  businessContact?: string;
  format: "dpdp-rights-reply/1" | "dpdp-rights-reply/2"; id: string; kind: RequestKind; at: string; response: string;
}

function time(value: unknown): value is string { return typeof value === "string" && parseIsoWithOffset(value).ok; }
function kind(value: unknown): value is RequestKind { return requestKinds.some(k => k === value); }

export function validRequest(value: unknown): value is RightsRequest {
  return objectWithKeys(value, ["format","id","kind","subjectRef","service","details","nomineeRef","createdAt"]) &&
    value["format"] === "dpdp-rights-request/1" && kind(value["kind"]) && time(value["createdAt"]) &&
    ["id","subjectRef","service"].every(k => isText(value[k])) && isText(value["details"], true) &&
    isText(value["nomineeRef"], value["kind"] !== "nomination");
}
export function validReply(value: unknown): value is RightsReply {
  return objectWithKeys(value, ["format","id","kind","at","response","businessContact"]) &&
    (value["format"] === "dpdp-rights-reply/1" && value["businessContact"] === undefined || value["format"] === "dpdp-rights-reply/2" && isText(value["businessContact"])) &&
    isText(value["id"]) && kind(value["kind"]) && time(value["at"]) && isText(value["response"]);
}
export function rightsCasesIssue(data: unknown): string | null {
  if (data === undefined) return null;
  if (!Array.isArray(data)) return "Rights cases must be an array.";
  const ids = new Set<string>();
  for (const item of data) {
    if (!objectWithKeys(item, ["request","receivedAt","targetDays","events","portalSubmission"]) || !validRequest(item["request"]) ||
        !time(item["receivedAt"]) || !Array.isArray(item["events"])) return "Check the rights request and receipt time.";
    const submission = item["portalSubmission"];
    if (submission !== undefined && (!objectWithKeys(submission,["actor","role","authority"]) || !isText(submission["actor"]) ||
        !["self","representative","guardian","nominee"].includes(String(submission["role"])) || !isText(submission["authority"],submission["role"] === "self"))) return "Check the authenticated portal submission reference.";
    const request = item["request"], days = item["targetDays"];
    if (ids.has(request.id)) return "Duplicate rights request reference.";
    ids.add(request.id);
    if ((request.kind === "grievance" && days === null) ||
        (days !== null && (typeof days !== "number" || !Number.isInteger(days) || days < 0 ||
        (request.kind === "grievance" && days > 90) || !Number.isFinite(new Date(Date.parse(item["receivedAt"]) + days * 86400000).getTime())))) return "Enter the published grievance period (0–90 days) or a valid internal target.";
    let previous = "received", last = Date.parse(item["receivedAt"]);
    for (const event of item["events"]) {
      if (!objectWithKeys(event, ["at","stage","role","evidence","response","businessContact"]) || !time(event["at"]) || Date.parse(event["at"]) < last ||
          !isText(event["role"]) || !isText(event["evidence"], true) || !isText(event["response"], true)) return "Check case event fields, role and time.";
      if (event["businessContact"] !== undefined && (!isText(event["businessContact"]) || event["stage"] !== "responded")) return "Business contact belongs to a response.";
      const stage = event["stage"];
      if (!((stage === "assigned" && (previous === "received" || previous === "assigned" || previous === "awaiting_information")) ||
            (stage === "awaiting_information" && previous === "assigned" && isText(event["evidence"])) ||
            (stage === "verified" && (previous === "assigned" || previous === "awaiting_information") && isText(event["evidence"])) ||
            (stage === "responded" && previous === "verified" && isText(event["response"])) ||
            (stage === "closed" && previous === "responded" && isText(event["evidence"])))) return "Assign the case, verify identity or authority, record a response and confirm delivery in order.";
      if (stage !== "responded" && event["response"] !== "") return "Keep the reply in the response event.";
      previous = stage;
      last = Date.parse(event["at"]);
    }
  }
  return null;
}

export function receiveRequest(cases: readonly RightsCase[], raw: unknown, days: number | null, at: string): RightsCase {
  if (!validRequest(raw)) throw Error("Choose a valid rights request.");
  const prior = cases.find(item => item.request.id === raw.id);
  if (prior) {
    const same = (Object.keys(raw) as (keyof RightsRequest)[]).every(key => raw[key] === prior.request[key]);
    throw Error(same ? "This request has already been received." : "This reference already exists with different contents.");
  }
  const accepted = { request: raw, receivedAt: at, targetDays: days, events: [] };
  const issue = rightsCasesIssue([accepted]); if (issue) throw Error(issue);
  return accepted;
}

export function rightsDueAt(item: RightsCase): string | null {
  return item.targetDays === null ? null : new Date(Date.parse(item.receivedAt) + item.targetDays * 86400000).toISOString();
}

export function replyFor(item: RightsCase): RightsReply | null {
  const event = item.events.find(e => e.stage === "responded");
  return event ? { ...(event.businessContact ? { businessContact: event.businessContact } : {}), format: event.businessContact ? "dpdp-rights-reply/2" : "dpdp-rights-reply/1", id: item.request.id, kind: item.request.kind, at: event.at, response: event.response } : null;
}
