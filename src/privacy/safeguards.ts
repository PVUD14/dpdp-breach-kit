import { isText, objectWithKeys, type ProcessingPurpose } from "./model";
import { parseIsoWithOffset } from "../core/time";

export interface Safeguard {
  id: string; purposeId: string; processor: string; owner: string; responsibility: string; control: string;
  contractRef: string; due: string; createdAt: string;
}
export interface SafeguardReview {
  id: string; controlId: string; role: string; at: string; outcome: "gap" | "implemented" | "verified";
  finding: string; evidence: string; due: string; incidentId: string; actionId: string;
}
export interface Safeguards {
  controls: Safeguard[];
  reviews: SafeguardReview[];
}
export const emptySafeguards = (): Safeguards => ({ controls: [], reviews: [] });

function dateOrEmpty(value: unknown): boolean {
  return value === "" || typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && parseIsoWithOffset(value + "T00:00:00Z").ok;
}
export function validateSafeguards(raw: unknown, inventory: ProcessingPurpose[]): string | null {
  if (!objectWithKeys(raw, ["controls","reviews"]) || !Array.isArray(raw["controls"]) || !Array.isArray(raw["reviews"])) return "Invalid safeguard register.";
  const controls = new Map<string, Safeguard>();
  for (const item of raw["controls"]) {
    if (!objectWithKeys(item, ["id","purposeId","processor","owner","responsibility","control","contractRef","due","createdAt"]) ||
      !["id","purposeId","owner","responsibility","control"].every(k => isText(item[k])) ||
      !["processor","contractRef"].every(k => isText(item[k], true)) || !dateOrEmpty(item["due"]) ||
      !isText(item["createdAt"]) || !parseIsoWithOffset(item["createdAt"]).ok) return "Check safeguard scope, role, responsibility and review dates.";
    const control = item as unknown as Safeguard;
    if (!inventory.some(p => p.id === control.purposeId) || controls.has(control.id)) return "Choose a known purpose and distinct safeguard ID.";
    controls.set(control.id, control);
  }
  const ids = new Set<string>();
  for (const item of raw["reviews"]) {
    if (!objectWithKeys(item, ["id","controlId","role","at","outcome","finding","evidence","due","incidentId","actionId"]) ||
      !["id","controlId","role","finding"].every(k => isText(item[k])) || !["evidence","incidentId","actionId"].every(k => isText(item[k], true)) ||
      !dateOrEmpty(item["due"]) || !isText(item["at"]) || !parseIsoWithOffset(item["at"]).ok ||
      !["gap","implemented","verified"].includes(String(item["outcome"]))) return "Check the review details, evidence and date.";
    const r = item as unknown as SafeguardReview, control = controls.get(r.controlId);
    if (!control || ids.has(r.id) || Date.parse(r.at) < Date.parse(control.createdAt)) return "Review requires a known safeguard, distinct reference and valid event time.";
    if (r.outcome === "verified" && !r.evidence.trim()) return "A verified safeguard needs an evidence reference.";
    if (r.actionId && !r.incidentId) return "Link the incident reference for its corrective action.";
    ids.add(r.id);
  }
  return null;
}
