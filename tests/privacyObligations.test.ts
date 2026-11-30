import { describe, expect, it } from "vitest";
import { emptyPrivacyWorkspace, parsePrivacyWorkspace, validatePrivacyWorkspace } from "../src/privacy/model";
import { obligationGuidance, type ObligationAssessment } from "../src/privacy/obligations";

const pending: ObligationAssessment = {
  id: "review-1", kind: "transfers", purposeId: "", owner: "Privacy reviewer", result: "undetermined",
  basis: "", evidence: "", nextAction: "Verify destination and sector orders", reviewedOn: "2026-11-30", reviewDue: "2026-12-04",
};
describe("conditional obligations", () => {
  it("keeps older privacy records free of inferred obligations and round trips human decisions", () => {
    const base = emptyPrivacyWorkspace();
    expect(validatePrivacyWorkspace(base)).toBeNull();
    const record = { ...base, obligations: [pending] };
    expect(parsePrivacyWorkspace(JSON.stringify(record))).toEqual(record);
    for (const kind of Object.keys(obligationGuidance)) {
      const assessed = { ...pending, kind, result: "applies", evidence: "Legal review 12", basis: "Reviewed statutory trigger." };
      expect(validatePrivacyWorkspace({ ...base, obligations: [assessed] })).toBeNull();
      expect(validatePrivacyWorkspace({ ...base, obligations: [{ ...assessed, evidence: "" }] })).toBeTruthy();
    }
  });
  it("rejects unsupported classifications, broken purpose links, duplicate IDs, unsafe keys and invalid review dates", () => {
    const base = emptyPrivacyWorkspace();
    for (const patch of [{ result: "automatic" }, { kind: "__proto__" }, { purposeId: "missing" },
      { result: "exception_claimed" }, { reviewedOn: "2026-02-30" }, { reviewDue: "2025-12-01" },
      { name: "Unknown field" }, { owner: "" }, { nextAction: "" }]) {
      expect(validatePrivacyWorkspace({ ...base, obligations: [{ ...pending, ...patch }] })).toBeTruthy();
    }
    expect(validatePrivacyWorkspace({ ...base, obligations: [pending, pending] })).toBeTruthy();
  });
});
