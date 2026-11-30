import type { RightsCase } from "./rights";
import { isText, objectWithKeys, type PrivacyWorkspace, type ProcessingPurpose } from "./model";
import { parseIsoWithOffset } from "../core/time";

export type ErasureTaskState = "sent" | "confirmed" | "failed";
export interface ErasureEvent { kind: ErasureTaskState | "hold" | "release"; target: string; at: string; role: string; reference: string }
export interface ErasureBinding { serviceId: string; serviceName: string; subjectRef: string; requestService: string; confirmedAt: string; role: string; evidence: string }

export function matchesService(service: string, purpose: ProcessingPurpose): boolean {
  const key = service.trim().toLowerCase();
  return [purpose.serviceId, purpose.serviceName].some(s => s.trim().toLowerCase() === key);
}

export function bindErasureRequest(caseFile: RightsCase, purpose: ProcessingPurpose, scopeRef: string, role: string, evidence: string, at: string): ErasureBinding {
  if (caseFile.request.kind !== "erasure" || !caseFile.events.some(e => e.stage === "verified")) throw Error("Verify the erasure request first.");
  if (scopeRef !== caseFile.request.subjectRef || !matchesService(caseFile.request.service, purpose)) throw Error("The purpose service and subject must match the verified erasure request.");
  if (!role.trim() || !evidence.trim() || !parseIsoWithOffset(at).ok) throw Error("Enter a verifying role, time and evidence reference for the scope.");
  return { serviceId: purpose.serviceId, serviceName: purpose.serviceName, subjectRef: scopeRef,
    requestService: caseFile.request.service, role: role.trim(), evidence: evidence.trim(), confirmedAt: at };
}

export interface ErasureJob {
  binding?: ErasureBinding;
  id: string; purposeId: string; requestId: string; scopeRef: string; rule: string; createdAt: string;
  dueAt: string; owner: string; targets: string[]; events: ErasureEvent[];
}

const timestamp = (s: unknown): s is string => typeof s === "string" && parseIsoWithOffset(s).ok;
export function activeHold(job: ErasureJob): boolean {
  return job.events.filter(e => e.kind === "hold" || e.kind === "release").at(-1)?.kind === "hold";
}
export function targetState(job: ErasureJob, target: string): ErasureTaskState | "pending" {
  const event = job.events.filter(e => e.target === target).at(-1);
  return event ? event.kind as ErasureTaskState : "pending";
}
export function erasureStatus(job: ErasureJob): string {
  const confirmed = job.targets.filter(t => targetState(job, t) === "confirmed").length;
  return (job.requestId && !job.binding ? "Request scope requires reconfirmation" : activeHold(job) ? "On hold" : confirmed === job.targets.length ? "Complete" : confirmed ? "Partially confirmed" : "Open") +
    ` · ${confirmed}/${job.targets.length} confirmed`;
}
export function erasureTargets(purpose: ProcessingPurpose): string[] {
  return [...new Set([...(purpose.systems.length ? purpose.systems : [purpose.serviceName]).map(s => "System: " + s),
    ...purpose.processors.map(s => "Processor: " + s)])];
}

export function erasureIssue(data: unknown, inventory: readonly ProcessingPurpose[], rights: PrivacyWorkspace["rightsCases"]): string | null {
  if (data === undefined) return null;
  if (!Array.isArray(data)) return "Erasure jobs must be an array.";
  const ids = new Set<string>(), scopes = new Set<string>();
  for (const raw of data) {
    if (!objectWithKeys(raw, ["id","purposeId","requestId","scopeRef","rule","createdAt","dueAt","owner","targets","events","binding"]) ||
        !["id","purposeId","scopeRef","rule","owner"].every(k => isText(raw[k])) || !isText(raw["requestId"],true) ||
        !timestamp(raw["createdAt"]) || !timestamp(raw["dueAt"]) || !Array.isArray(raw["events"]) ||
        !Array.isArray(raw["targets"]) || !raw["targets"].length || !raw["targets"].every(t => isText(t)) ||
        new Set(raw["targets"]).size !== raw["targets"].length) return "Check the erasure scope, policy, owner, dates and destinations.";
    const job = raw as unknown as ErasureJob;
    if (!inventory.some(p => p.id === job.purposeId)) return "The erasure job must reference a known processing purpose.";
    if (job.requestId && !rights?.some(item => item.request.id === job.requestId && item.request.kind === "erasure" &&
      item.events.some(event => event.stage === "verified"))) return "Link a verified erasure request.";
    if (job.binding !== undefined) {
      const b = job.binding, c = rights?.find(item => item.request.id === job.requestId);
      if (!objectWithKeys(b, ["serviceId","serviceName","subjectRef","requestService","confirmedAt","role","evidence"]) ||
        ![b.serviceId,b.serviceName,b.subjectRef,b.requestService,b.role,b.evidence].every(value => isText(value)) || !timestamp(b.confirmedAt) ||
        !c || b.requestService !== c.request.service || b.subjectRef !== c.request.subjectRef || b.subjectRef !== job.scopeRef ||
        ![b.serviceId,b.serviceName].some(value => value.trim().toLowerCase() === b.requestService.trim().toLowerCase()) ||
        !inventory.some(p => p.id === job.purposeId && p.serviceId === b.serviceId)) return "Erasure scope does not match the verified request.";
    }
    const scope = JSON.stringify([job.purposeId,job.requestId || job.scopeRef]);
    if (ids.has(job.id) || scopes.has(scope)) return "This purpose and request or scope already has an erasure job.";
    ids.add(job.id); scopes.add(scope);
    let held = false, last = Date.parse(job.createdAt);
    const states = new Map<string,ErasureTaskState>();
    for (const e of raw["events"]) {
      if (!objectWithKeys(e, ["at","kind","target","role","reference"]) || !timestamp(e["at"]) || !isText(e["role"]) ||
          !isText(e["reference"]) || !isText(e["target"],true) || Date.parse(e["at"]) < last) return "Each erasure event needs a time, role and evidence reference.";
      const kind = e["kind"], target = e["target"];
      if (kind === "hold" || kind === "release") {
        if (target || (kind === "hold") === held) return "Hold and release events must alternate.";
        if (kind === "hold" && [...states.values()].filter(s => s === "confirmed").length === job.targets.length) return "The job has already finished.";
        held = kind === "hold";
      } else {
        const prior = states.get(target);
        if ((kind === "sent" && held) || !job.targets.includes(target) || !(kind === "sent" && (!prior || prior === "failed") ||
          (kind === "failed" || kind === "confirmed") && prior === "sent")) return "Release active holds and record dispatch before an outcome. Retry failed destinations individually.";
        states.set(target,kind);
      }
      last = Date.parse(e["at"]);
    }
  }
  return null;
}
