import { createHash } from "node:crypto";
import { RequestError } from "./store.mjs";

const hash = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const todayIst = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
function context(store, principal, id, validators) {
  const row = store.read(principal.tenant, id);
  if (row.data.format !== "dpdp-privacy-workspace") throw new RequestError(422, "Choose a privacy workspace containing assessments.");
  const history = store.history(principal.tenant).filter(e => e.id === id);
  const author = history.findLast(e => e.action === "save");
  const independent = Boolean(author && author.fingerprint !== principal.fingerprint && author.actor.trim().toLowerCase() !== principal.actor.trim().toLowerCase());
  const contentHash = hash(row.data);
  const assessments = (row.data.assessments ?? []).map(run => ({ id: run.id, title: run.title, run,
    blockers: validators.assessmentBlockers(run, todayIst(), row.data.inventory, false, row.data) }));
  const receipts = history.filter(e => e.action === "assessment_review").map(e => {
    const detail = JSON.parse(e.evidence);
    const target = assessments.find(a => a.id === detail.assessmentId);
    const later = history.some(next => next.seq > e.seq && (next.action === "save" || next.action === "assessment_review" && JSON.parse(next.evidence).assessmentId === detail.assessmentId));
    return { ...detail, actor: e.actor, fingerprint: e.fingerprint, role: e.role, at: e.at, revision: e.revision,
      current: !later && contentHash === detail.contentHash && Boolean(target) && (detail.decision !== "approve" || target.blockers.length === 0) };
  });
  return { row, contentHash, assessments, receipts, independent };
}
export function readAssessmentReview(store, principal, id, validators) {
  const c = context(store, principal, id, validators);
  return { id, revision: c.row.revision, held: c.row.held, identity: { actor: principal.actor, fingerprint: principal.fingerprint, role: principal.role },
    canReview: ["reviewer", "custodian"].includes(principal.role) && c.independent && !c.row.held,
    independent: c.independent, contentHash: c.contentHash, assessments: c.assessments, receipts: c.receipts };
}
export function writeAssessmentReview(store, principal, id, revision, body, validators) {
  if (!["reviewer", "custodian"].includes(principal.role)) throw new RequestError(403, "An independent reviewer or custodian is required.");
  if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).some(k => !["assessmentId", "decision", "note"].includes(k)) ||
    typeof body.assessmentId !== "string" || !["approve", "changes_requested"].includes(body.decision) || typeof body.note !== "string" || !body.note.trim() || body.note.length > 2000)
    throw new RequestError(422, "Supply an assessment reference, review decision and conclusion only. Identity and time are assigned by the service.");
  const c = context(store, principal, id, validators);
  if (c.row.revision !== revision) throw new RequestError(409, "Another reviewer changed this record. Reload before trying again.");
  if (!c.independent) throw new RequestError(403, "The reviewer must differ from the last uploader by both actor and certificate.");
  if (c.row.held) throw new RequestError(409, "Record is under hold.");
  const target = c.assessments.find(a => a.id === body.assessmentId);
  if (!target) throw new RequestError(404, "Assessment unavailable.");
  if (body.decision === "approve" && target.blockers.length) throw new RequestError(422, target.blockers.join(" "));
  const evidence = JSON.stringify({ assessmentId: target.id, decision: body.decision, note: body.note.trim(), contentHash: c.contentHash, reviewedRevision: revision });
  // write() rechecks the revision in its transaction, closing the read/write race.
  return store.write(principal, id, revision, "assessment_review", { evidence });
}
