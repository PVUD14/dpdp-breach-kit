// Synthetic out-of-scope review for browser/service approval tests. Never use as company evidence.
export function completedScopeReview(catalog, today, purposes = [], id = "round") {
  const due = "2099-01-01", basis = "Fictional section 3 applicability exercise; no in-scope digital personal-data processing", retained = "Reassess if processing or applicability changes";
  return {
    id, title: "Synthetic completed scope review", catalogVersion: catalog.assessmentCatalogVersion, previousId: "", signoff: null, findings: [],
    profile: { organisation: "Fictional test company", sector: "Support", scope: "Synthetic applicability review", owner: "Privacy", role: "outside_scope", roleBasis: basis,
      assessedOn: today, nextReview: due, sourceReference: "Source review", sourceReviewedOn: today, sourceReviewDue: due },
    inventoryScope: { mode: "organisation", rationale: basis, purposes: structuredClone(purposes) },
    evidenceItems: [{ id: "pack", title: "Fictional evidence pack", reference: "Synthetic fixture", version: "1", owner: "Owner", recordedOn: today, reviewDue: due, sha256: "a".repeat(64), supersedes: "" }],
    answers: catalog.assessmentQuestions.map(q => {
      const applicable = ["scope", "schedule"].includes(q.id);
      return { questionId: q.id, status: applicable ? "verified" : "not_applicable", notes: basis, evidence: "Pack", evidenceVersion: "1", evidenceDate: today, evidenceDue: due,
        reviewer: "Local reviewer", reviewedOn: today, reviewNote: basis, purposeIds: purposes.map(p => p.id),
        checks: catalog.controlsForQuestion(q.id).map(c => ({ id: c.id, result: applicable ? "pass" : "not_applicable", testedBy: "Tester", testedOn: today,
          observation: basis, evidenceIds: ["pack"], legalBasis: basis, retainedDuties: retained })) };
    }),
    records: catalog.legalSources.slice(0, 4).map(s => ({ id: "source-" + s.id, kind: "source", purposeId: "", reference: s.id, status: "reviewed", binding: "", evidenceIds: ["pack"],
      reviewer: "Local reviewer", reviewedOn: today, reviewDue: due,
      values: { url: s.url, version: s.version, verification: "verified", effectiveOn: "2027-05-13", affectedQuestions: "scope,schedule", impact: "Synthetic source review", change: "no_change", actionEvidence: "" } })),
    dpia: { applicability: "not_required", basis, processing: "", purposes: "", necessity: "", dataFlows: "", consultation: "", risks: [], decision: "approved", reviewer: "Local reviewer", reviewedOn: today, reviewDue: due },
  };
}
