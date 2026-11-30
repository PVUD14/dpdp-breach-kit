import { describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { processWithdrawal } from "../scripts/tsi-withdrawal.mjs";
import { captureNoticeScope, recordConsent } from "../src/privacy/consent";
import { withdrawalTask, importTsiReceipt } from "../src/privacy/tsi";
import { parsePrivacyWorkspace } from "../src/privacy/model";

const id = randomUUID();
function decisions() {
  const purpose = { id: "local", serviceId: "email", serviceName: "Email", purpose: "News", ground: "consent",
    groundReference: "", categories: [], ownerRole: "", systems: ["TSI"], processors: [], destinations: [], retention: "" };
  const time = "2026-10-01T12:00:00Z";
  const notice = { issuedScope: captureNoticeScope(purpose), id: "notice", purposeId: "local", version: "1", language: "English", wording: "Receive news.", operator: "Support", at: time };
  let workspace = { format: "dpdp-privacy-workspace", version: 1, inventory: [purpose], consent: { notices: [notice], events: [], deliveries: [] } };
  for (const action of ["grant","withdraw"]) workspace = recordConsent(workspace, { format: "dpdp-consent-request", id: action, noticeId: "notice",
    subjectRef: "synthetic7", at: time, action }, "Support", "verification record", time);
  return workspace;
}
const setting = { baseUrl: "http://127.0.0.1", key: "fixture-key", secret: "fixture-secret", destination: "TSI",
  purposes: { local: { policyId: "policy7", purposeId: "news" } } };

describe("TSI purpose withdrawal handoff", () => {
  it("exports a verified decision, withdraws one purpose and links the checked provider record to its case", async () => {
    const workspace = decisions();
    const task = withdrawalTask(workspace, workspace.consent.events[1], "TSI");
    const requests = [];
    const server = createServer(async (req,res) => {
      let body = ""; for await (const chunk of req) body += chunk;
      const message = JSON.parse(body);
      requests.push([req.url, req.headers["x-api-key"], req.headers["x-api-secret"], message]);
      res.setHeader("Content-Type","application/json");
      res.end(JSON.stringify(message._func === "withdraw_consent" ? { success: true, record_id: id, action: "CONSENT_WITHDRAWN" } :
        { id, policy_id: "policy7", user_id: "synthetic7", data_point_consents: [{ data_point_id: "news", consent_granted: false }] }));
    });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    try {
      const cfg = { ...setting, baseUrl: "http://127.0.0.1:" + server.address().port };
      const receipt = await processWithdrawal(task,cfg);
      expect(requests[0]).toEqual(["/api/v1/client/consent", setting.key, setting.secret,
        { _func: "withdraw_consent", policy_id: "policy7", purpose_ids: ["news"], user_id: "synthetic7" }]);
      expect(requests[1][3]).toEqual({ _func: "get_consent_record_details", record_id: id });
      const next = importTsiReceipt(workspace, receipt);
      expect(parsePrivacyWorkspace(JSON.stringify(next)).consent.deliveries[0].reference).toBe("TSI " + id);
      expect(importTsiReceipt(next, receipt)).toBe(next);
      expect(() => importTsiReceipt(next, { ...receipt, subjectRef: "other" })).toThrow();
      await processWithdrawal(task, cfg, fetch, id);
      expect(requests.map(r => r[3]._func)).toEqual(["withdraw_consent","get_consent_record_details","get_consent_record_details"]);
    } finally { await new Promise(resolve => server.close(resolve)); }
  });
  it("keeps rejected writes and mismatched provider records out of the workspace", async () => {
    const w = decisions(), task = withdrawalTask(w, w.consent.events[1], "TSI");
    await expect(processWithdrawal(task, setting, async () => Response.json({ success: false }))).rejects.toThrow();
    await expect(processWithdrawal(task, setting, async () => Response.json({ id, user_id: "other" }), id)).rejects.toThrow();
    await expect(processWithdrawal({ ...task, createdAt: "invalid" }, setting)).rejects.toThrow();
    await expect(processWithdrawal(task, { ...setting, purposes: {} })).rejects.toThrow();
    expect(w.consent.deliveries).toEqual([]);
  });
});
