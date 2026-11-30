import { expect, it } from "vitest";
import { emptyPrivacyWorkspace } from "../src/privacy/model";
import { accountability } from "../src/privacy/accountability";
import { baseIncident } from "./fixtures";
import { emptyResponse } from "../src/core/response";

it("uses unresolved outcomes, due dates and destination-level records for accountability", () => {
  const w = emptyPrivacyWorkspace(), i = baseIncident();
  i.response = emptyResponse();
  i.response.deliveryGroups = [{ group: "Group A", targeted: 100, delivered: 96, failed: 3, retries: 6, at: "2026-11-01T11:00:00Z",
    channel: "registered", version: "1", language: "English", reference: "mail" }];
  w.rightsCases = [{ request: { id: "q", format: "dpdp-rights-request/1", service: "App", details: "", nomineeRef: "",
    subjectRef: "demo", kind: "access", createdAt: "2026-11-01T01:00:00Z" }, receivedAt: "2026-11-01T01:00:00Z", targetDays: 1, events: [] }];
  w.erasureJobs = [{ id: "E", purposeId: "purpose", requestId: "", scopeRef: "batch", rule: "expiry", owner: "Records",
    createdAt: "2026-11-01T01:00:00Z", dueAt: "2026-11-04T01:00:00Z", targets: ["System: A","Processor: B"],
    events: [{ kind: "sent", target: "System: A", at: "2026-11-01T01:00:00Z", role: "Records", reference: "cmd" },
      { kind: "confirmed", target: "System: A", at: "2026-11-01T01:01:00Z", role: "Records", reference: "ack" }] }];
  const data = accountability(w, i, Date.parse("2026-11-03T00:00:00Z"));
  expect(data.find(g => g.unit === "requests")?.rows.map(r => r.id)).toEqual(["q"]);
  expect(data.find(g => g.unit === "destinations")?.rows.map(r => r.title)).toEqual(["Processor: B · batch"]);
  expect(data.find(g => g.unit === "groups")?.rows[0]?.details).toContain("3 failed · 1 unknown");
  expect(accountability(w, null, Date.parse("2026-11-01T12:00:00Z")).find(g => g.unit === "requests")?.rows).toEqual([]);
});
