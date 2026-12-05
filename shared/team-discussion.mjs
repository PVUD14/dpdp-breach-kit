import { RequestError } from "./store.mjs";

export function readDiscussion(store, principal, id) {
  const row = store.read(principal.tenant, id);
  if (row.data.format !== "dpdp-privacy-workspace") throw new RequestError(422, "Choose a privacy workspace.");
  const comments = store.history(principal.tenant).filter(e => e.id === id && e.action === "team_comment").map(e => ({
    ...JSON.parse(e.evidence), actor: e.actor, fingerprint: e.fingerprint, at: e.at, revision: e.revision, seq: e.seq,
  }));
  return { id, revision: row.revision, comments };
}
export function writeDiscussion(store, principal, id, revision, body, validators) {
  if (!["editor", "reviewer", "custodian"].includes(principal.role)) throw new RequestError(403, "This role cannot contribute to discussions.");
  if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).some(k => !["assessmentId", "questionId", "text"].includes(k)) ||
    typeof body.assessmentId !== "string" || typeof body.questionId !== "string" || !validators.assessmentQuestions.some(q => q.id === body.questionId) ||
    typeof body.text !== "string" || !body.text.trim() || body.text.length > 2000) throw new RequestError(422, "Supply the assessment, question and comment text. The service assigns author and time.");
  const row = store.read(principal.tenant, id);
  if (row.revision !== revision) throw new RequestError(409, "This workspace changed. Reload it before adding a comment.");
  if (row.held) throw new RequestError(409, "Record is under hold.");
  if (row.data.format !== "dpdp-privacy-workspace" || !row.data.assessments?.some(a => a.id === body.assessmentId)) throw new RequestError(404, "Assessment unavailable.");
  if (readDiscussion(store, principal, id).comments.length >= 200) throw new RequestError(422, "This workspace has reached its limit of 200 discussion comments.");
  return store.write(principal, id, revision, "team_comment", { evidence: JSON.stringify({ assessmentId: body.assessmentId, questionId: body.questionId, text: body.text.trim() }) });
}
