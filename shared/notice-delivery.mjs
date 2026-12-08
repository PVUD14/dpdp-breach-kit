import {createHash,randomUUID} from "node:crypto";
import {RequestError} from "./store.mjs";

const reject = (status,message) => { throw new RequestError(status,message); };
const digest = value => createHash("sha256").update(value).digest("hex");
const sameActor = (a,b) => a.trim().toLowerCase() === b.trim().toLowerCase();
const isEditor = p => ["editor","custodian"].includes(p.role);
const sameGroup = (row,job) => row.group === job.group && row.channel === job.channel && row.language === job.language && row.version === job.version;
// Distinct imported notice IDs can still describe one reviewed delivery. Reserve its
// displayed group and its frozen cohort so changing a display name cannot start a second send.
const reserved = (jobs,job) => [...jobs.values()].some(other => other.key !== job.key && other.state !== "cancelled" &&
  (sameGroup(other,job) || (other.cohort === job.cohort && other.cohortVersion === job.cohortVersion &&
    (!other.cohortBinding || !job.cohortBinding || other.cohortBinding === job.cohortBinding) &&
    other.channel === job.channel && other.language === job.language && other.version === job.version)));

function sources(row,tenant,routes,events) {
  const r = row.data.response;
  if (!r || r.practice || r.closureEvents?.at(-1)?.decision === "closed") return [];
  const choices = [];
  for (const notice of r.noticeVersions ?? []) {
    if (notice.kind !== "people" || !notice.wording.trim() || !notice.reviewer.trim() || Date.parse(notice.at) > Date.now()) continue;
    const wordingRevision=events.findLast(e => e.action === "save" && (e.noticeChanges?.includes(notice.id) ?? true))?.revision;
    for (const route of routes) {
      if (route.language !== notice.language || row.data.affectedPrincipals.identified !== null && route.targeted > row.data.affectedPrincipals.identified) continue;
      const job = {...route,tenant,recordId:row.id,incidentId:row.data.incidentId,noticeId:notice.id,
        version:notice.version,language:notice.language,wording:notice.wording,wordingHash:digest(notice.wording),reviewer:notice.reviewer,reviewedAt:new Date(notice.at).toISOString(),wordingRevision};
      job.key = digest(JSON.stringify([tenant,row.id,notice.id,route.routeId]));
      job.binding = digest(JSON.stringify([job.incidentId,job.noticeId,job.version,job.language,job.wordingHash,job.reviewer,job.reviewedAt,wordingRevision,route.routeBinding]));
      if (r.deliveryGroups?.some(g => sameGroup(g,job)) || r.dispatches?.some(d => d.noticeId === notice.id && d.recipient === route.group && d.channel === route.channel)) continue;
      choices.push(job);
    }
  }
  return choices;
}

export function noticeDeliveryApi(store,core,provider) {
  function context(p,id) {
    const row = store.read(p.tenant,id);
    if (row.data.format === "dpdp-privacy-workspace") reject(422,"Choose an incident with reviewed affected-person wording.");
    const events = store.recordHistory(p.tenant,id,["save","notice_delivery"]);
    const jobs = new Map();
    for (const e of events) if (e.action === "notice_delivery") {
      const job = JSON.parse(e.evidence);
      jobs.set(job.key,job);
    }
    return {row,events,jobs,choices:sources(row,p.tenant,provider.routes(p.tenant,id),events)};
  }
  function view(p,id) {
    const {row,choices,jobs} = context(p,id);
    return {revision:row.revision,held:row.held,role:p.role,candidates:choices.filter(c =>
      (!jobs.has(c.key) || jobs.get(c.key).state === "cancelled") && !reserved(jobs,c)),jobs:[...jobs.values()]};
  }
  function active(c,job) {
    if (reserved(c.jobs,job)) reject(409,"This group and version already have a delivery reservation.");
    const source = c.choices.find(candidate => candidate.key === job.key && candidate.binding === job.binding);
    if (!source) reject(409,"Reviewed wording, recipient scope, incident status or prior delivery changed. Reload the incident.");
  }
  function commit(p,id,rev,job,incident) {
    if (incident && !core.validateIncident(incident).ok) reject(422,"Provider outcome cannot be recorded against this incident.");
    return store.write(p,id,rev,"notice_delivery",{evidence:JSON.stringify(job),incident});
  }
  function record(incident,job) {
    const r=incident.response, result=job.outcome, now=new Date().toISOString();
    (r.dispatches ??= []).push({id:job.key,noticeId:job.noticeId,recipient:job.group,channel:job.channel,sentAt:result.firstSentAt,reference:job.reference});
    core.recordDelivery(r,r.deliveryGroups?.length ?? 0,{group:job.group,version:job.version,language:job.language,channel:job.channel,
      at:result.at,firstSentAt:result.firstSentAt,targeted:result.targeted,retries:result.retries,delivered:result.delivered,failed:result.failed,reference:job.reference},now);
    return incident;
  }
  function check(c,revision) {
    if (c.row.revision !== revision || c.row.held) reject(409,"Incident revision or hold changed. Reload the current incident.");
  }
  async function deliver(p,id,c,job,action,resolvePrincipal) {
    const sending=action === "dispatch";
    if (sending ? job.state !== "approved" : !["running","uncertain"].includes(job.state)) reject(409,"Delivery is unavailable in this state.");
    if (!sending && job.state === "running" && Date.now()-Date.parse(job.startedAt) < 120000) reject(409,"Another operator has an active delivery reservation.");
    if (sending) active(c,job);
    const claim={...job,state:"running",attempt:randomUUID(),startedAt:new Date().toISOString()};
    const revision=commit(p,id,c.row.revision,claim).revision;
    const authorize=() => {
      if (resolvePrincipal() !== p) reject(403,"Staff access changed before delivery.");
      const latest=context(p,id); check(latest,revision); active(latest,job);
    };
    let result;
    try {
      if (sending) {authorize(); result=await provider.apply(claim,{authorize});}
      else result=await provider.readback(claim);
    } catch {result={state:"unknown"};}
    const latest=context(p,id), owner=latest.jobs.get(job.key);
    if (resolvePrincipal() !== p || owner?.state !== "running" || owner.attempt !== claim.attempt) reject(409,"Delivery reservation or staff access changed. Reconcile the provider receipt.");
    const current=latest.choices.some(candidate => candidate.key === job.key && candidate.binding === job.binding);
    if (result.state !== "confirmed" || !current || latest.row.held) {
      const observedReceipt=result.state === "confirmed" ? {reference:result.reference,outcome:result.outcome} : claim.observedReceipt;
      commit(p,id,latest.row.revision,{...claim,state:"uncertain",observedReceipt});
    } else {
      const confirmed={...claim,state:"confirmed",reference:result.reference,outcome:result.outcome};
      commit(p,id,latest.row.revision,confirmed,record(latest.row.data,confirmed));
    }
  }
  async function change(p,id,revision,body,resolvePrincipal) {
    if (!body || typeof body !== "object" || Array.isArray(body)) reject(422,"Choose a notice delivery action.");
    const {action}=body, fields=action === "queue" ? ["action","noticeId","routeId"] : ["action","key"];
    if (Object.keys(body).some(k=>!fields.includes(k))) reject(422,"Unexpected delivery field.");
    if (action === "approve" ? !["reviewer","custodian"].includes(p.role) : !isEditor(p)) reject(403,"Role lacks permission for this delivery action.");
    const c=context(p,id); check(c,revision);
    if (action === "queue") {
      const job=c.choices.find(v=>v.noticeId === body.noticeId && v.routeId === body.routeId);
      if (!job) reject(422,"Choose reviewed affected-person wording and its configured recipient group.");
      if (reserved(c.jobs,job)) reject(409,"This group and version already have a delivery reservation.");
      if (c.jobs.has(job.key) && c.jobs.get(job.key).state !== "cancelled") reject(409,"This notice and group already have a delivery.");
      commit(p,id,revision,{...job,state:"queued",queuedBy:p.actor,queuedCertificate:p.fingerprint});
    } else {
      const job=c.jobs.get(body.key);
      if (!job) reject(404,"Notice delivery unavailable.");
      if (action === "approve") {
        if (job.state !== "queued") reject(409,"Only a queued notice can be approved.");
        const uploader=c.events.findLast(e => e.action === "save" && (e.noticeChanges?.includes(job.noticeId) ?? true));
        if (!uploader || sameActor(p.actor,job.queuedBy) || p.fingerprint === job.queuedCertificate ||
          sameActor(p.actor,uploader.actor) || p.fingerprint === uploader.fingerprint) reject(403,"A reviewer independent of the wording uploader and queuing operator must approve.");
        active(c,job); commit(p,id,revision,{...job,state:"approved",approvedBy:p.actor,approvedCertificate:p.fingerprint});
      } else if (action === "cancel") {
        if (!["queued","approved"].includes(job.state)) reject(409,"Only unstarted deliveries can be cancelled.");
        commit(p,id,revision,{...job,state:"cancelled"});
      } else if (["dispatch","reconcile"].includes(action)) await deliver(p,id,c,job,action,resolvePrincipal);
      else reject(400,"Unknown delivery action.");
    }
    return view(p,id);
  }
  return {view,change};
}
