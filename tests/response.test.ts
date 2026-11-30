import { evaluateContentCompleteness } from "../src/core/content";
import { describe, expect, it } from "vitest";
import { baseIncident } from "./fixtures";
import { emptyResponse, responseAssessment } from "../src/core/response";
import { validateIncident } from "../src/core/validate";
import { exportIncident, parseIncidentFile, incidentToForm, formToIncident } from "../src/ui/model";
import { responsePack } from "../src/ui/responsePack";
import { scenarios, practiceNow } from "../src/ui/workspace";
import { generateDataPrincipalNotice } from "../src/generators/dataPrincipalNotice";
import { generateBoardReports } from "../src/generators/boardReports";
import v2Schema from "../src/core/incident.v2.schema.json";
import responseSchema from "../src/core/response.schema.json";

const now = "2026-10-21T09:00:00+05:30";
function record() { return { ...baseIncident(), schemaVersion: 2 as const, response: emptyResponse() }; }
describe("response workspace", () => {
  it("publishes the same response schema used by incident validation", () => {
    expect(v2Schema.properties.response).toEqual(responseSchema);
  });
  it("round trips response work, clock assumptions, and action history through form and file", () => {
    const i = record(); i.response.basis = "processor"; i.response.basisReason = "Review vendor awareness";
    i.response.actions.push({ id: "a1", description: "Check containment", ownerRole: "IT", status: "done", updatedAt: now });
    i.response.history.push({ at: now, description: "Containment reviewed" });
    const converted = formToIncident(incidentToForm(i)); expect(converted.errors).toEqual([]);
    const file = exportIncident(converted.incident!); const loaded = parseIncidentFile(file.text, file.text.length);
    expect(loaded.ok).toBe(true); if (loaded.ok) expect(loaded.incident.response).toEqual(i.response);
  });
  it("accepts legacy files and rejects missing or unexpected response data", () => {
    expect(validateIncident(baseIncident()).ok).toBe(true);
    expect(validateIncident({ ...baseIncident(), schemaVersion: 2 }).ok).toBe(false);
    const i = record();
    expect(validateIncident({ ...i, response: { ...i.response, principalNames: [] } }).ok).toBe(false);
    expect(validateIncident({ ...i, response: { ...i.response, childrenCount: -1 } }).ok).toBe(false);
    expect(validateIncident({ ...i, response: { ...i.response, reviewedAt: "2026-10-24T10:00:00" } }).ok).toBe(false);
    expect(validateIncident({ ...i, schemaVersion: 3 }).ok).toBe(false);
  });
  it("identifies contradictions without changing recorded facts", () => {
    const i = record(); i.response.containment = "contained"; i.response.accessActive = "yes";
    i.affectedPrincipals.identified = 200;
    const before = JSON.stringify(i); const a = responseAssessment(i, now);
    expect(a.issues.map(x => x.path)).toContain("response.containment");
    expect(a.issues.map(x => x.path)).toContain("affectedPrincipals.identified");
    expect(JSON.stringify(i)).toBe(before);
  });
  it("surfaces guardian and joint-fiduciary questions in individual drafts and the response pack", () => {
    const i = record(); i.response.childrenCount = 3; i.response.jointFiduciaries = "yes";
    const draft = generateDataPrincipalNotice(i);
    expect(draft.ambiguities.map(a => a.id)).toEqual(expect.arrayContaining(["AMB-19", "AMB-20"]));
    const board = generateBoardReports(i);
    for (const report of [board.initial, board.detailed]) expect(report.ambiguities.map(a => a.id)).toEqual(expect.arrayContaining(["AMB-19", "AMB-20"]));
    const pack = responsePack(i, now);
    expect(pack).toContain("AMB-19"); expect(pack).toContain("AMB-20");
    expect(pack).toContain("ACTION REGISTER"); expect(pack).toContain("INTERNAL SUMMARY");
    expect(pack).toContain("Clock basis: not selected");
  });
  it("practice includes all six scenarios, advances a virtual clock and labels drafts", () => {
    expect(scenarios).toHaveLength(6);
    for (const s of scenarios) {
      expect(s.injects.length).toBeGreaterThan(2); expect(s.injects[0]?.hours).toBe(0);
      expect(s.injects.at(-1)?.hours).toBe(72);
      const i = record(); i.response.practice = { scenario: s.id, step: s.injects.length - 1, startedAt: now };
      expect(Date.parse(practiceNow(i.response)) - Date.parse(now)).toBe(72 * 3_600_000);
      expect(generateDataPrincipalNotice(i).text).toContain("FICTIONAL PRACTICE");
      expect(responsePack(i, practiceNow(i.response))).toContain("PRACTICE DEBRIEF");
    }
  });
});

it("preserves delivery outcomes, retries and Board references through export", () => {
  const incident = record();
  const group = { group: "Members", version: "v1", language: "English", channel: "email", at: now,
    targeted: 100, retries: 6, delivered: 96, failed: 4, reference: "batch-14" };
  incident.response.deliveryGroups = [group];
  incident.response.initialBoardReference = "ack-51";
  const file = exportIncident(incident);
  const loaded = parseIncidentFile(file.text, file.text.length);
  expect(loaded.ok).toBe(true);
  if (!loaded.ok) throw new Error("Delivery register did not round trip");
  expect(loaded.incident.response).toEqual(incident.response);
  const pack = responsePack(loaded.incident, now);
  expect(pack).toContain("100 targeted | 106 attempts | 96 delivered | 4 unresolved failures | 0 unknown");
  expect(pack).toContain("Initial Board acknowledgement: ack-51");
  group.failed = 5;
  expect(validateIncident(incident).ok).toBe(false);
  group.failed = 0;
  expect(responsePack(incident, now)).toContain("4 unknown");
  incident.response.deliveryGroups.push({ ...group, group: " members " });
  expect(validateIncident(incident).ok).toBe(false);
});

it("uses the same delivery evidence in completeness, the reviewer checklist and Board drafts", () => {
  const incident = record();
  const status = () => evaluateContentCompleteness(incident).boardDetailed.find(item => item.requirementId === "BR-BD-07");
  expect(status()?.status).toBe("missing");
  incident.response.deliveryGroups = [{ group: "Members", version: "1", language: "English", channel: "email", at: now,
    targeted: 100, retries: 6, delivered: 96, failed: 4, reference: "dispatch-1" }];
  expect(status()?.status).toBe("present");
  expect(generateBoardReports(incident).detailed.missingFields).not.toContain("noticesSent[kind=dp_intimation]");
  expect(evaluateContentCompleteness(incident).interpretation.map(entry => entry.ambiguityId)).not.toContain("AMB-10");
  incident.noticesSent.push({ kind: "dp_intimation", sentAt: now, channel: "registered_mode", recipientCount: 96 });
  expect(status()?.status).toBe("needs_review");
  expect(responseAssessment(incident, now).reviewQuestions).toContain(status()?.note);
  expect(responsePack(incident, now)).toContain("may overlap");
  expect(generateBoardReports(incident).detailed.text).toContain("96 delivered");
  delete incident.response.deliveryGroups;
  expect(status()?.status).toBe("present");
  expect(generateBoardReports(incident).detailed.text).not.toContain("may overlap");
});
