import { describe, expect, it } from "vitest";
import { emptyPrivacyWorkspace, parsePrivacyWorkspace, type PrivacyWorkspace, type ProcessingPurpose } from "../src/privacy/model";
import { emptyConsent, parseConsentRequest, recordConsent, type ConsentRequest } from "../src/privacy/consent";
const at = "2026-11-30T10:00:00Z";
const purpose: ProcessingPurpose = { id: "p1", serviceId: "accounts", serviceName: "Accounts", purpose: "Publish updates",
  ground: "consent", groundReference: "N1", categories: [], ownerRole: "Manager", systems: ["Newsletter"], processors: ["Mailer"], destinations: [], retention: "" };
const grant: ConsentRequest = { format: "dpdp-consent-request", id: "r1", subjectRef: "opaque-551", noticeId: "n1", at, action: "grant" };
function workspace(): PrivacyWorkspace {
  return { ...emptyPrivacyWorkspace(), inventory: [purpose], consent: { ...emptyConsent(), notices: [
    { id: "n1", purposeId: purpose.id, version: "v1", language: "English", wording: "Updates. Withdraw using your account.",
      operator: "Notice reviewer", at }] } };
}
describe("purpose-specific consent", () => {
  it("keeps captured terms and recipients, including former processors after withdrawal", () => {
    const w = recordConsent(workspace(), parseConsentRequest(JSON.stringify(grant)), "Operator", "Verified-1", at);
    const altered = { ...w, inventory: [{ ...purpose, systems: [], processors: ["Mail B"] }] };
    const withdrawn = recordConsent(altered, { ...grant, id: "r2", action: "withdraw" }, "Operator", "Verified-2", at);
    expect(withdrawn.consent?.events[1]?.destinations).toEqual(["Mail B", "Newsletter", "Mailer"]);
    withdrawn.consent!.deliveries.push({ eventId: "r2", destination: "Mailer", status: "confirmed", reference: "Receipt-2", at });
    expect(parsePrivacyWorkspace(JSON.stringify(withdrawn))).toEqual(withdrawn);
    expect(() => recordConsent(w, grant, "Operator", "Duplicate", at)).toThrow("already recorded");
  });
  it("rejects a mismatched purpose, unsupported ground, ungrounded withdrawal and unknown downstream system", () => {
    const w = workspace();
    expect(() => recordConsent(w, { ...grant, action: "withdraw" }, "Operator", "E", at)).toThrow("requires a recorded grant");
    expect(() => recordConsent({ ...w, inventory: [{ ...purpose, ground:"pending" }] }, grant, "Operator", "E", at)).toThrow();
    expect(() => recordConsent(w, { ...grant, noticeId: "unknown" }, "Operator", "E", at)).toThrow();
    expect(() => parseConsentRequest(JSON.stringify({ ...grant, email: "unexpected" }))).toThrow();
    w.consent!.deliveries.push({ eventId: "unknown", destination: "other", at, status: "confirmed", reference: "R" });
    expect(() => parsePrivacyWorkspace(JSON.stringify(w))).toThrow("Downstream evidence");
  });
});
