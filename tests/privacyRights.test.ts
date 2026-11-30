import { expect, it } from "vitest";
import { emptyPrivacyWorkspace, parsePrivacyWorkspace, validatePrivacyWorkspace } from "../src/privacy/model";
import { receiveRequest, replyFor, rightsCasesIssue, rightsDueAt, validReply, type RightsRequest } from "../src/privacy/rights";
const now = "2026-11-30T10:00:00Z";
const request: RightsRequest = { format: "dpdp-rights-request/1", id: "case-1", kind: "erasure",
  subjectRef: "account-1", service: "Billing", details: "Remove my stored address", nomineeRef: "", createdAt: now };

it("tracks an offline request from verified intake to a scoped reply and closure", () => {
  const item = receiveRequest([], request, null, now);
  expect(rightsDueAt(item)).toBeNull();
  expect(() => receiveRequest([item], { ...request }, null, now)).toThrow("already been received");
  expect(() => receiveRequest([item], { ...request, details: "changed" }, null, now)).toThrow("different contents");
  const event = { at: now, role: "Privacy lead", evidence: "", response: "" };
  expect(rightsCasesIssue([{...item, events:[{...event,stage:"responded",response:"Pending verification"}]}])).toBeTruthy();
  expect(replyFor(item)).toBeNull();
  item.events.push({...event,stage:"assigned"}, {...event,stage:"awaiting_information", evidence:"verification requested"},
    {...event,stage:"verified",evidence:"verification-2"}, {...event,stage:"responded",response:"Your address was erased"},
    {...event,stage:"closed",evidence:"Delivery confirmed"});
  const work = { ...emptyPrivacyWorkspace(), rightsCases:[item] };
  expect(validatePrivacyWorkspace(work)).toBeNull();
  expect(parsePrivacyWorkspace(JSON.stringify(work)).rightsCases).toEqual([item]);
  expect(validReply(replyFor(item))).toBe(true);
  expect(JSON.stringify(replyFor(item))).not.toContain("verification-2");
});

it("applies the published grievance ceiling only to grievance cases", () => {
  const grievance = { ...request, kind: "grievance" };
  expect(() => receiveRequest([], grievance, null, now)).toThrow("grievance period");
  expect(() => receiveRequest([], grievance, 91, now)).toThrow("grievance period");
  expect(rightsDueAt(receiveRequest([], grievance, 10, now))).toBe("2026-12-10T10:00:00.000Z");
  expect(() => receiveRequest([], request, 91, now)).not.toThrow();
  expect(() => receiveRequest([], {...request,kind:"nomination"}, null, now)).toThrow("valid rights request");
  expect(receiveRequest([], {...request,kind:"nomination",nomineeRef:"verified-by-customer"}, null, now).request.nomineeRef).toBe("verified-by-customer");
  expect(validatePrivacyWorkspace({...emptyPrivacyWorkspace(),rightsCases:[{bad:1}]})).toBeTruthy();
});
