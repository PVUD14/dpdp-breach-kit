import { describe, expect, it } from "vitest";
import { captureNoticeScope, parseConsentRequest, parsePublicNotice, publicPurposeNotice, recordConsent, emptyConsent, type PurposeNotice } from "../src/privacy/consent";
import { emptyPrivacyWorkspace, type ProcessingPurpose, type PrivacyWorkspace } from "../src/privacy/model";
import { validReply, type RightsReply } from "../src/privacy/rights";
const at = "2026-11-30T12:00:00Z";
const p: ProcessingPurpose = { id: "p", serviceId: "s", serviceName: "Service", purpose: "Updates", ground: "consent",
  systems: ["System A"], processors: [], destinations: [], categories: [], ownerRole: "Office", groundReference: "", retention: "" };
const n: PurposeNotice = { id: "n", issuedScope: captureNoticeScope(p), purposeId: "p", language: "English", wording: "You can choose updates or withdraw.", operator: "Case reviewer", version: "v1", at };
describe("portable individual channels", () => {
  it("round trips a minimal public notice and allows withdrawal of an old grant", () => {
    const published = parsePublicNotice(JSON.stringify(publicPurposeNotice(n,p)));
    expect(Object.keys(published).sort()).toEqual(["format","noticeId","purposeId","service","purpose","version","language","wording","issuedAt"].sort());
    const w: PrivacyWorkspace = { ...emptyPrivacyWorkspace(), inventory: [p], consent: { ...emptyConsent(), notices: [n, { ...n, id:"n2",version:"v2" }] } };
    const input = parseConsentRequest(JSON.stringify({ format:"dpdp-consent-request", subjectRef:"account-1", id:"r1", at, noticeId:published.noticeId, action:"grant" }));
    const active = recordConsent(w,input,"Office","E",at);
    const result = recordConsent(active,{ ...input, id:"r2", action:"withdraw" },"Office","F",at);
    expect(result.consent?.events.at(-1)?.action).toBe("withdraw");
    expect(() => parsePublicNotice(JSON.stringify({ ...published, operator: "private" }))).toThrow();
  });
  it("renders historical replies and requires a business contact on new ones", () => {
    const legacy: RightsReply = { format: "dpdp-rights-reply/1", id:"r", at, kind:"access", response:"Completed" };
    expect(validReply(legacy)).toBe(true);
    expect(validReply({ ...legacy, format:"dpdp-rights-reply/2" })).toBe(false);
    expect(validReply({ ...legacy, format:"dpdp-rights-reply/2", businessContact:"Privacy office, support portal" })).toBe(true);
  });
});
