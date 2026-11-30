import { describe, expect, it } from "vitest";
import { emptyPrivacyWorkspace, inventoryPrefill, parsePrivacyWorkspace, validatePrivacyWorkspace, type ProcessingPurpose } from "../src/privacy/model";

const row: ProcessingPurpose = { id: "purpose-1", serviceId: "service-1", serviceName: "Accounts", purpose: "Provide account access",
  ground: "consent", groundReference: "notice-v1", categories: ["Contact details", "Login history"], ownerRole: "Accounts",
  systems: ["Accounts database"], processors: [], destinations: [], retention: "Review on closure" };

describe("local privacy inventory", () => {
  it("round trips a workspace and preserves immutable purpose references", () => {
    const w = emptyPrivacyWorkspace(); w.inventory.push(row);
    expect(parsePrivacyWorkspace(JSON.stringify(w))).toEqual(w);
    expect(inventoryPrefill(row, ["contact details"])).toEqual(["Login history"]);
  });
  it("rejects unknown fields, invalid grounding, duplicate IDs and incompatible data", () => {
    const w = emptyPrivacyWorkspace();
    expect(validatePrivacyWorkspace({ ...w, cases: [] })).toBeTruthy();
    expect(validatePrivacyWorkspace({ ...w, inventory: [{ ...row, ground: "legitimate_use", groundReference: "" }] })).toBeTruthy();
    expect(validatePrivacyWorkspace({ ...w, inventory: [row, row] })).toBeTruthy();
    expect(() => parsePrivacyWorkspace('{"schemaVersion":2}')).toThrow();
    expect(() => parsePrivacyWorkspace("a".repeat(1000001))).toThrow();
  });
});
