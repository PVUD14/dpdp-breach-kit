import { expect, it } from "vitest";
import { baseIncident } from "./fixtures";
import { emptyResponse } from "../src/core/response";
import { caseIsClosed, recordClosure } from "../src/core/closure";
import { validateIncident } from "../src/core/validate";
import { parseIncidentFile, exportIncident } from "../src/ui/model";
import { responsePack } from "../src/ui/responsePack";

const now = "2026-11-30T01:00:00Z";
function record() {
  const state = emptyResponse();
  state.actions.push({ id: "A1", description: "Repair access rule", ownerRole: "IT", status: "done", updatedAt: now });
  return { ...baseIncident(), schemaVersion: 2 as const, response: state };
}

it("requires residual risk acceptance for an unverified legacy action and preserves decisions", () => {
  const i = record(), r = i.response;
  expect(validateIncident(i).ok).toBe(true);
  expect(recordClosure(r, "Lead", "Reviewed", "", now)).toContain("outstanding");
  expect(caseIsClosed(r)).toBe(false);
  expect(recordClosure(r, "Lead", "Reviewed", "Independent check due tomorrow", now)).toBeNull();
  expect(caseIsClosed(r)).toBe(true);
  expect(recordClosure(r, "Lead", "New evidence", "", now)).toBeNull();
  expect(caseIsClosed(r)).toBe(false);
  const file = exportIncident(i);
  const parsed = parseIncidentFile(file.text, file.text.length);
  expect(parsed.ok).toBe(true);
  if (!parsed.ok) throw Error(parsed.errors.join(" "));
  const pack = responsePack(parsed.incident, now);
  expect(pack).toContain("Independent check due tomorrow");
  expect(pack).toContain("reopened by Lead: New evidence");
});

it("validates verification evidence and closes a verified action", () => {
  const i = record(), r = i.response;
  const task = r.actions[0]!;
  task.corrective = { cause: "Excess access", safeguard: "Least privilege", dueAt: now,
    evidence: "", verifiedAt: now, verifier: "Security" };
  expect(validateIncident(i).ok).toBe(false);
  task.corrective.evidence = "Review ticket 12";
  expect(validateIncident(i).ok).toBe(true);
  expect(recordClosure(r, "Incident lead", "All fixes checked", "", now)).toBeNull();
  expect(r.closureEvents?.[0]?.outstanding).toEqual([]);
  expect(responsePack(i, now)).toContain("Review ticket 12");
});
