import type { Incident } from "./types";
import { validateVendorUpdate } from "./validate";

export interface VendorUpdate {
  format: "dpdp-vendor-update/1";
  practice: boolean;
  incidentId: string;
  source: string;
  updateId: string;
  awareAt: string | null;
  notifiedAt: string | null;
  nextUpdateAt: string | null;
  service: string;
  categories: string;
  containment: string;
  unknowns: string;
}

export const maxVendorBytes = 64 * 1024;

export function acceptVendorUpdate(incident: Incident, raw: unknown):
  { added: true; update: VendorUpdate } | { added: false; message: string } {
  const result = validateVendorUpdate(raw);
  if (!result.ok) return { added: false, message: result.errors.join(" ") };
  const update = result.update;
  if (update.incidentId !== incident.incidentId) return { added: false, message: "This update belongs to a different incident." };
  if (update.practice !== Boolean(incident.response?.practice))
    return { added: false, message: "The update and incident must both be practice records or both be live records." };
  const prior = incident.response?.vendorUpdates?.find(item => item.source === update.source && item.updateId === update.updateId);
  if (prior) {
    const same = (Object.keys(update) as (keyof VendorUpdate)[]).every(key => update[key] === prior[key]);
    return { added: false, message: same ? "This update was already imported." : "This reference has different contents. Ask the vendor for a revision with a new update reference." };
  }
  return { added: true, update };
}

export function vendorSummary(update: VendorUpdate, incident: Incident): string {
  const lines = [`${update.source} / ${update.updateId} — ${update.service}`,
    `Incident reference: ${update.incidentId}`, `Vendor awareness: ${update.awareAt ?? "unknown"}`,
    `Customer notified: ${update.notifiedAt ?? "unknown"}`, `Next update: ${update.nextUpdateAt ?? "unknown"}`,
    `Data categories: ${update.categories || "unknown"}`, `Containment: ${update.containment || "unknown"}`,
    `Still unknown: ${update.unknowns || "unspecified"}`];
  const recorded = incident.awareness;
  if (update.awareAt && recorded.processorAwareAt && Date.parse(update.awareAt) !== Date.parse(recorded.processorAwareAt))
    lines.push("Review discrepancy with the recorded processor awareness time.");
  if (update.notifiedAt && recorded.processorNotifiedFiduciaryAt && Date.parse(update.notifiedAt) !== Date.parse(recorded.processorNotifiedFiduciaryAt))
    lines.push("Review discrepancy with the recorded notification time.");
  return lines.join("\n");
}
