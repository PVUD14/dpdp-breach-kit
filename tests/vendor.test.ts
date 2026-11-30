import { describe, expect, it } from "vitest";
import { baseIncident } from "./fixtures";
import { emptyResponse } from "../src/core/response";
import { acceptVendorUpdate, vendorSummary, type VendorUpdate } from "../src/core/vendor";
import { validateIncident } from "../src/core/validate";
import { exportIncident, parseIncidentFile } from "../src/ui/model";
import { responsePack } from "../src/ui/responsePack";

const incident = () => ({ ...baseIncident(), schemaVersion: 2 as const, response: emptyResponse() });
const update: VendorUpdate = { format: "dpdp-vendor-update/1", incidentId: incident().incidentId, source: "Vendor A",
  updateId: "A-1", practice: false, service: "Billing", categories: "email addresses", containment: "access revoked",
  unknowns: "number affected", awareAt: "2026-10-21T18:05:00+05:30", notifiedAt: null, nextUpdateAt: null };

describe("vendor handoff", () => {
  it("rejects malformed, unrelated and cross-practice files without changing the current incident", () => {
    const record = incident();
    const original = JSON.stringify(record);
    for (const value of [null, { ...update, unknown: 1 }, { ...update, source: " " }, { ...update, awareAt: "invalid" },
      { ...update, incidentId: "other" }, { ...update, practice: true }]) expect(acceptVendorUpdate(record, value).added).toBe(false);
    expect(JSON.stringify(record)).toBe(original);
  });
  it("round trips the report and keeps clock and organisation facts independent", () => {
    const record = incident();
    record.response.basis = "fiduciary";
    record.awareness.processorAwareAt = "2026-10-21T15:05:00+05:30";
    const original = structuredClone(record.awareness);
    const result = acceptVendorUpdate(record, update);
    expect(result.added).toBe(true);
    if (!result.added) throw Error(result.message);
    record.response.vendorUpdates = [result.update];
    expect(acceptVendorUpdate(record, { ...update })).toEqual({ added: false, message: "This update was already imported." });
    expect(acceptVendorUpdate(record, { ...update, unknowns: "revised scope" }).added).toBe(false);
    expect(acceptVendorUpdate(record, { ...update, updateId: "A-2" }).added).toBe(true);
    const file = exportIncident(record);
    const loaded = parseIncidentFile(file.text, file.text.length);
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) throw Error(loaded.errors.join(" "));
    expect(loaded.incident.response?.basis).toBe("fiduciary");
    expect(loaded.incident.awareness).toEqual(original);
    expect(loaded.incident.response?.vendorUpdates).toEqual([update]);
    expect(vendorSummary(update, loaded.incident)).toContain("discrepancy");
    expect(responsePack(loaded.incident, update.awareAt!)).toContain("Vendor A / A-1");
    record.response.vendorUpdates.push(update);
    expect(validateIncident(record).ok).toBe(false);
  });
});
