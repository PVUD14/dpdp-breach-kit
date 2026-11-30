import { version } from "../package.json";
import { expect, it } from "vitest";
import { baseIncident } from "./fixtures";
import { computeBoardReportDeadline } from "../src/core/deadline";
import { recordDelivery } from "../src/core/communications";
import { recordClosure } from "../src/core/closure";
import { emptyResponse } from "../src/core/response";
import { acceptVendorUpdate } from "../src/core/vendor";
import { exportIncident, parseIncidentFile } from "../src/ui/model";
import { responsePack } from "../src/ui/responsePack";

it("reconstructs a fictional vendor incident through correction, retries and closure after reopening its backup", () => {
  const r = emptyResponse();
  const i = { ...baseIncident(), schemaVersion: 2 as const, response: r };
  const time = (hour: string) => `2026-10-20T${hour}:00:00+05:30`;
  r.basis = "fiduciary";
  i.awareness.processorInvolved = true;
  const update = { format: "dpdp-vendor-update/1", incidentId: i.incidentId, source: "Practice processor",
    updateId: "vendor-1", practice: false, service: "Billing", categories: "contact details", containment: "Access revoked",
    unknowns: "extent pending", awareAt: time("07"), notifiedAt: time("09"), nextUpdateAt: time("13") };
  r.vendorUpdates = [];
  for (const message of [update, { ...update, updateId: "vendor-2", unknowns: "secondary review pending" }]) {
    const result = acceptVendorUpdate(i, message);
    if (!result.added) throw Error(result.message);
    r.vendorUpdates.push(result.update);
  }
  expect(acceptVendorUpdate(i, update).added).toBe(false);
  const batch = { group: "Billing users", at: time("10"), firstSentAt: time("10"), version: "1", language: "English",
    channel: "registered email", targeted: 100, retries: 0, delivered: 90, failed: 10, reference: "mail-1" };
  recordDelivery(r, 0, batch, time("10"));
  recordDelivery(r, 0, { ...batch, at: time("13"), retries: 6, delivered: 96, failed: 4, reference: "mail-2" }, time("13"));
  const original = { id: "initial", kind: "board_initial" as const, version: "1", reviewer: "Privacy", language: "English",
    at: time("09"), wording: "One export is under investigation." };
  r.noticeVersions = [original, { ...original, id: "amendment", version: "2", at: time("13"), wording: "Billing export scope confirmed." }];
  r.dispatches = r.noticeVersions.map(n => ({ id: n.id, noticeId: n.id, recipient: "Board", channel: "Recorded channel",
    sentAt: n.at, reference: "dispatch-" + n.version }));
  i.noticesSent = r.dispatches.map(n => ({ kind: "board_initial" as const, sentAt: n.sentAt, recipientCount: null, channel: null }));
  r.correspondence = [{ dispatchId: "initial", kind: "acknowledgement", at: time("10"), reference: "ack-original" },
    { dispatchId: "amendment", kind: "extension_request", at: time("14"), reference: "request-2" }];
  i.extension.requestedAt = time("14");
  const deadline = computeBoardReportDeadline(i, { basis: r.basis });
  expect(deadline.extension).toBe("requested_pending");
  expect(deadline.effectiveDeadline).toEqual(deadline.baseDeadline);
  r.actions.push({ id: "access-review", description: "Review export permissions", ownerRole: "Security", updatedAt: time("15"), status: "done",
    corrective: { cause: "Broad access", safeguard: "Role check", dueAt: time("15"), evidence: "review-2", verifier: "Assurance", verifiedAt: time("16") } });
  r.actions.push({ id: "follow-up", description: "Resolve four outstanding deliveries", ownerRole: "Support",
    updatedAt: time("16"), status: "in_progress" });
  expect(recordClosure(r, "Incident lead", "Investigation complete", "", time("17"))).toBeTruthy();
  expect(recordClosure(r, "Incident lead", "Investigation complete", "Support will follow up with the four recipients.", time("17"))).toBeNull();
  const archive = exportIncident(i);
  const reloaded = parseIncidentFile(archive.text, new TextEncoder().encode(archive.text).length);
  if (!reloaded.ok) throw Error(reloaded.errors.join(" "));
  expect(reloaded.incident.response).toEqual(r);
  const pack = responsePack(reloaded.incident, time("18"));
  expect(pack).toContain(`File schema: 2; application: ${version}`);
  for (const phrase of ["vendor-1", "vendor-2", "90 delivered", "96 delivered", "106 attempts", "4 unresolved failures",
    original.wording, "Billing export scope confirmed.", "ack-original", "request-2", "review-2", "closed by Incident lead"]) {
    expect(pack).toContain(phrase);
  }
});
