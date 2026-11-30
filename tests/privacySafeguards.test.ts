import { describe, expect, it } from "vitest";
import { emptyPrivacyWorkspace, parsePrivacyWorkspace, type ProcessingPurpose, type PrivacyWorkspace } from "../src/privacy/model";
import { emptySafeguards, type SafeguardReview } from "../src/privacy/safeguards";
const at = "2026-11-30T10:00:00Z";
const purpose: ProcessingPurpose = { id: "p", serviceId: "a", serviceName: "Accounts", purpose: "Provide service", ground: "pending", groundReference: "",
  ownerRole: "Accounts", categories: [], systems: [], processors: ["Host"], destinations: [], retention: "" };
const control = { id: "c", purposeId: "p", processor: "Host", owner: "Platform", responsibility: "Review restore results",
  control: "Restore test", contractRef: "C-1", due: "2026-12-31", createdAt: at };
const finding: SafeguardReview = { id: "r", controlId: "c", role: "Operations", at, outcome: "verified",
  finding: "Restored", evidence: "Audit-1", due: "", incidentId: "INC-1", actionId: "ACT-1" };
function setup(): PrivacyWorkspace {
  return { ...emptyPrivacyWorkspace(), inventory: [purpose], safeguards: { ...emptySafeguards(), controls: [control], reviews: [finding] } };
}
describe("safeguards and processor oversight", () => {
  it("preserves processor obligations, evidence and incident/action links on backup", () => {
    expect(parsePrivacyWorkspace(JSON.stringify(setup()))).toEqual(setup());
  });
  it("requires evidence for verification and an incident reference for a linked action", () => {
    const w = setup();
    w.safeguards!.reviews = [{ ...finding, evidence: "" }];
    expect(() => parsePrivacyWorkspace(JSON.stringify(w))).toThrow("evidence");
    w.safeguards!.reviews = [{ ...finding, incidentId: "" }];
    expect(() => parsePrivacyWorkspace(JSON.stringify(w))).toThrow("incident");
    w.safeguards!.reviews = [{ ...finding, due: "2026-02-30" }];
    expect(() => parsePrivacyWorkspace(JSON.stringify(w))).toThrow();
  });
});
