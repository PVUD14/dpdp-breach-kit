import { createHash } from "node:crypto";
import { RequestError } from "./store.mjs";
import { assessmentScopeHash, assessmentScopeVersion } from "./assessment-scope.mjs";

const hash = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const todayIst = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
const reviewingRole = principal => ["reviewer","custodian"].includes(principal.role);
const changed = (event, assessmentId) => event.assessmentChanges?.includes(assessmentId) ?? (event.action === "save");

function context(store, principal, id, validators) {
  const row = store.read(principal.tenant, id);
  if (row.data.format !== "dpdp-privacy-workspace") throw new RequestError(422, "Choose a privacy workspace containing assessments.");
  const history = store.recordHistory(principal.tenant,id,["save","execution","assessment_review"]);
  const contentHash = hash(row.data), today = todayIst();
  const assessments = (row.data.assessments ?? []).map(run => {
    const author = history.findLast(e => changed(e,run.id));
    const independent = Boolean(author && author.fingerprint !== principal.fingerprint && author.actor.trim().toLowerCase() !== principal.actor.trim().toLowerCase());
    return { id:run.id, title:run.title, run, independent, canReview:reviewingRole(principal) && independent && !row.held,
      scopeVersion:assessmentScopeVersion, scopeHash:assessmentScopeHash(row.data,run), scopedRevision:author?.revision,
      blockers:validators.assessmentBlockers(run,today,row.data.inventory,false,row.data) };
  });
  const decisions = history.filter(e => e.action === "assessment_review").map(event => ({event,detail:JSON.parse(event.evidence)}));
  const receipts = decisions.map(({event,detail}) => {
    const target = assessments.find(a => a.id === detail.assessmentId);
    const superseded = decisions.some(next => next.event.seq > event.seq && next.detail.assessmentId === detail.assessmentId);
    const sameScope = detail.scopeVersion === undefined
      ? contentHash === detail.contentHash && !history.some(e => e.seq > event.seq && e.action === "save")
      : detail.scopeVersion === assessmentScopeVersion && detail.scopeHash === target?.scopeHash && detail.scopedRevision === target?.scopedRevision;
    return { ...detail, actor:event.actor, fingerprint:event.fingerprint, role:event.role, at:event.at, revision:event.revision,
      current:Boolean(target && sameScope && !superseded && (detail.decision !== "approve" || target.blockers.length === 0)) };
  });
  return { row,contentHash,assessments,receipts };
}
export function readAssessmentReview(store, principal, id, validators) {
  const c = context(store, principal, id, validators);
  return { id, revision:c.row.revision, held:c.row.held, identity:{ actor:principal.actor, fingerprint:principal.fingerprint, role:principal.role },
    canReview:c.assessments.some(a => a.canReview), independent:c.assessments.some(a => a.independent),
    contentHash:c.contentHash, assessments:c.assessments, receipts:c.receipts };
}
export function writeAssessmentReview(store, principal, id, revision, body, validators) {
  if (!reviewingRole(principal)) throw new RequestError(403, "An independent reviewer or custodian is required.");
  if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).some(k => !["assessmentId", "decision", "note"].includes(k)) ||
    typeof body.assessmentId !== "string" || !["approve", "changes_requested"].includes(body.decision) || typeof body.note !== "string" || !body.note.trim() || body.note.length > 2000)
    throw new RequestError(422, "Supply an assessment reference, review decision and conclusion only. Identity and time are assigned by the service.");
  const c = context(store, principal, id, validators);
  if (c.row.revision !== revision) throw new RequestError(409, "Another reviewer changed this record. Reload before trying again.");
  const target = c.assessments.find(a => a.id === body.assessmentId);
  if (!target) throw new RequestError(404, "Assessment unavailable.");
  if (!target.independent) throw new RequestError(403, "The reviewer must differ from the last person who changed this assessment or its dependencies by both actor and certificate.");
  if (c.row.held) throw new RequestError(409, "Record is under hold.");
  if (body.decision === "approve" && target.blockers.length) throw new RequestError(422, target.blockers.join(" "));
  const evidence = JSON.stringify({ assessmentId:target.id, decision:body.decision, note:body.note.trim(),
    scopeVersion:target.scopeVersion, scopeHash:target.scopeHash, scopedRevision:target.scopedRevision, contentHash:c.contentHash, reviewedRevision:revision });
  return store.write(principal, id, revision, "assessment_review", {evidence});
}
