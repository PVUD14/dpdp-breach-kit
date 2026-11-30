import { describe, expect, it } from "vitest";
import { trackWithoutDelay } from "../src/core/withoutDelay";
import { baseIncident } from "./fixtures";
import { emptyResponse } from "../src/core/response";
import { recordDelivery, type ReviewedNotice } from "../src/core/communications";
import { parseIncidentFile, exportIncident } from "../src/ui/model";
import { validateIncident } from "../src/core/validate";
import { responsePack } from "../src/ui/responsePack";

const at = "2026-11-30T10:00:00+05:30";
const later = "2026-11-30T11:00:00+05:30";
const notice: ReviewedNotice = { id: "v1", kind: "board_initial", at, wording: "Original reviewed wording",
  version: "Initial", reviewer: "Privacy", language: "English" };
const dispatch = { id: "d1", noticeId: notice.id, recipient: "Data Protection Board", channel: "External", sentAt: at, reference: "OUT-1" };
const group = { group: "Cohort", at, version: "v1", language: "English", channel: "email", reference: "Batch",
  targeted: 100, retries: 0, delivered: 90, failed: 10 };
function incident() { return { ...baseIncident(), schemaVersion: 2 as const, response: emptyResponse() }; }

describe("communication history", () => {
  it("preserves the first imported snapshot plus later updates and corrections", () => {
    const i = incident();
    i.response.deliveryGroups = [{ ...group }];
    const next = { ...group, at: later, retries: 6, delivered: 96, failed: 4 };
    recordDelivery(i.response, 0, next, later);
    recordDelivery(i.response, 0, { ...next, failed: 3 }, later);
    expect(i.response.deliveryRevisions?.[0]?.before).toEqual(group);
    expect(i.response.deliveryRevisions?.[0]?.after.failed).toBe(4);
    expect(i.response.deliveryRevisions?.[1]?.after.failed).toBe(3);
    const file = exportIncident(i);
    const loaded = parseIncidentFile(file.text, file.text.length);
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) throw new Error("Reimport failed");
    expect(loaded.incident.response).toEqual(i.response);
    expect(responsePack(loaded.incident, later)).toContain("106 attempts");
  });
  it("uses actual first dispatch and preserves unknown times after retries", () => {
    const i = incident(); i.awareness.fiduciaryAwareAt = at; i.noticesSent = [];
    i.response.deliveryGroups = [{ ...group, at: later }];
    const report = () => trackWithoutDelay(i, { basis: "fiduciary", now: later });
    expect(report().entries[0]?.status).toBe("sent_time_unknown");
    i.response.deliveryGroups[0]!.firstSentAt = at;
    expect(report().entries[0]?.elapsedMs).toBe(0);
    expect(report().principals.notified).toBe(90);
  });
  it("preserves separate Board filings, their wording and individual acknowledgement references", () => {
    const i = incident();
    i.response.noticeVersions = [notice, { ...notice, id: "v2", at: later, wording: "Corrected reviewed wording" }];
    i.response.dispatches = [dispatch, { ...dispatch, id: "d2", noticeId: "v2", sentAt: later, reference: "OUT-2" }];
    i.response.correspondence = [{ dispatchId: "d1", kind: "acknowledgement", at: later, reference: "ACK-1" },
      { dispatchId: "d2", kind: "acknowledgement", at: later, reference: "ACK-2" }];
    expect(validateIncident(i).ok).toBe(true);
    const text = responsePack(i, later);
    expect(text).toMatch(/Original reviewed wording[\s\S]*OUT-1[\s\S]*ACK-1[\s\S]*Corrected reviewed wording[\s\S]*OUT-2[\s\S]*ACK-2/);
    i.response.correspondence[0]!.dispatchId = "unknown";
    expect(validateIncident(i).ok).toBe(false);
  });
});
