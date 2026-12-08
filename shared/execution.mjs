import { createHash, randomUUID } from "node:crypto";
import { RequestError } from "./store.mjs";

const reject = (code, text) => { throw new RequestError(code,text); };
const sum = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const same = (a,b) => a.kind === b.kind && a.sourceId === b.sourceId && a.purposeId === b.purposeId && a.destination === b.destination;
const editor = p => ["editor","custodian"].includes(p.role);
const reviewer = p => ["reviewer","custodian"].includes(p.role);
const today = when => new Date(when + 330 * 60000).toISOString().slice(0,10);
const matchesService = (p, value) => [p.serviceId,p.serviceName].some(s => s.trim().toLowerCase() === value.trim().toLowerCase());

// Work is derived from a verified source and an exact configured destination. Neither subject nor provider URL comes from the API request.
function candidates(workspace, tenant, workspaceId, core, adapters, when) {
  const found = [], records = workspace.consent;
  const purposes = new Map(workspace.inventory.map(p => [p.id,p]));
  const notices = new Map((records?.notices ?? []).map(n => [n.id,n]));
  function add(kind, sourceId, subjectRef, purpose, destination, binding) {
    const candidate = {tenant,workspaceId,kind,sourceId,subjectRef,purposeId:purpose.id,destination,
      binding:sum([purpose,binding])};
    if (adapters.supports(candidate)) found.push(candidate);
  }
  const lastChoice = new Map(), currentPurposeChoice = new Map();
  for (const event of records?.events ?? []) {
    const purpose = notices.get(event.noticeId)?.purposeId;
    currentPurposeChoice.set(JSON.stringify([event.subjectRef,purpose]),event);
    for (const destination of event.destinations) lastChoice.set(JSON.stringify([event.subjectRef,purpose,destination]),event);
  }
  for (const [key,event] of lastChoice) {
    const [,id,destination] = JSON.parse(key), purpose = purposes.get(id);
    if (event.action !== "withdraw" || !purpose || currentPurposeChoice.get(JSON.stringify([event.subjectRef,id]))?.action !== "withdraw") continue;
    const latest = records.deliveries.filter(d => d.eventId === event.id && d.destination === destination).at(-1);
    if (latest?.status !== "confirmed") add("withdraw",event.id,event.subjectRef,purpose,destination,[event,notices.get(event.noticeId)]);
  }
  const verified = new Map((workspace.rightsCases ?? []).filter(c => c.events.some(e => e.stage === "verified")).map(c => [c.request.id,c]));
  for (const c of verified.values()) {
    if (!["correction","update","completion"].includes(c.request.kind) || c.events.at(-1)?.stage !== "verified") continue;
    for (const p of workspace.inventory.filter(p => matchesService(p,c.request.service))) {
      for (const destination of new Set([...p.systems,...p.processors])) add("correct",c.request.id,c.request.subjectRef,p,destination,c);
    }
  }
  const rounds = workspace.assessments ?? [], current = rounds.filter(r => !rounds.some(n => n.previousId === r.id));
  for (const item of workspace.erasureJobs ?? []) {
    const c = verified.get(item.requestId), p = purposes.get(item.purposeId);
    if (!p || !item.binding || c?.request.kind !== "erasure" || c.request.subjectRef !== item.scopeRef ||
      item.binding.serviceId !== p.serviceId || !matchesService(p,c.request.service) || core.activeHold(item) || Date.parse(item.dueAt) > when) continue;
    const plans = current.flatMap(run => (run.records ?? []).filter(r => r.status !== "archived" && r.kind === "retention" &&
      r.purposeId === p.id && [item.id,item.scopeRef].includes(r.reference)).map(r => ({run,r})));
    // Any outstanding scoped hold, draft, superseded catalogue or unelapsed retention minimum blocks execution.
    if (!plans.length || plans.some(({run,r}) => {
      const day = today(when), calc = core.retentionCalculation(r,day);
      return !core.isCurrentCatalogue(run) || r.status !== "reviewed" || core.recordIssues(run,r,day,workspace).length ||
        calc.held || [r.values.eraseAt,calc.minimumUntil,calc.candidateAt].some(t => t && Date.parse(t) > when);
    })) continue;
    for (const target of item.targets) {
      if (item.targets.filter(t => t.replace(/^(System|Processor): /,"") === target.replace(/^(System|Processor): /,"")).length !== 1 ||
        !core.erasureTargets(p).includes(target) || !["pending","failed"].includes(core.targetState(item,target))) continue;
      add("erase",item.id,item.scopeRef,p,target.replace(/^(System|Processor): /,""),[item,c.request,plans.map(({r})=>r),target]);
    }
  }
  return found;
}

function jobHistory(store,tenant,id) {
  const jobs = new Map();
  for (const e of store.history(tenant).filter(e => e.id === id && e.action === "execution")) {
    const entry = JSON.parse(e.evidence);
    jobs.set(entry.key,entry);
  }
  return jobs;
}

export function executionApi(store,core,adapters) {
  function context(principal,id) {
    const row = store.read(principal.tenant,id);
    if (row.data.format !== "dpdp-privacy-workspace") reject(422,"Choose a privacy workspace.");
    const available = candidates(row.data,principal.tenant,id,core,adapters,Date.now());
    return {row,available,jobs:jobHistory(store,principal.tenant,id)};
  }
  function view(principal,id) {
    const {row,available,jobs} = context(principal,id);
    const active = [...jobs.values()];
    return {revision:row.revision,role:principal.role,held:row.held,candidates:available.filter(c => !active.some(j => same(c,j) && j.state !== "cancelled"))
      .map(({binding,tenant,workspaceId,...item})=>item),jobs:active};
  }
  function authorized(principal,id,revision) {
    const c = context(principal,id);
    if (c.row.revision !== revision) reject(409,"Workspace changed. Reload the current work and review before continuing.");
    if (c.row.held) reject(409,"Release the workspace hold before execution.");
    return c;
  }
  function currentSource(c,job) {
    const candidate = c.available.find(v => same(v,job));
    if (!candidate || candidate.binding !== job.binding || candidate.subjectRef !== job.subjectRef) reject(409,"The source, hold, retention decision, or destination changed. Review the current source.");
  }
  function save(p,id,revision,job,workspace) {
    if (workspace && core.validatePrivacyWorkspace(workspace)) reject(422,"The destination receipt would invalidate the workspace.");
    return store.write(p,id,revision,"execution",{evidence:JSON.stringify(job),workspace});
  }
  function receipt(workspace,job) {
    const at = new Date().toISOString();
    if (job.kind === "withdraw") {
      const e = workspace.consent?.events.find(e => e.id === job.sourceId && e.subjectRef === job.subjectRef && e.action === "withdraw");
      if (!e || !workspace.consent.notices.some(n => n.id === e.noticeId && n.purposeId === job.purposeId) || !e.destinations.includes(job.destination)) reject(409,"Original withdrawal is unavailable for its receipt.");
      workspace.consent.deliveries.push({eventId:e.id,destination:job.destination,status:"confirmed",at,reference:job.reference});
    }
    if (job.kind === "erase") {
      const item = workspace.erasureJobs?.find(i => i.id === job.sourceId && i.scopeRef === job.subjectRef);
      const target = item?.targets.find(s => s.replace(/^(System|Processor): /,"") === job.destination);
      if (!item || !target || core.activeHold(item)) reject(409,"Resolve the current erasure hold or destination before recording the confirmation.");
      const state = core.targetState(item,target);
      if (state !== "confirmed") {
        const event = {at,target,role:"Confirmed provider result",reference:job.reference};
        if (state !== "sent") item.events.push({...event,kind:"sent"});
        item.events.push({...event,kind:"confirmed"});
      }
    }
    return workspace;
  }
  async function change(principal,id,revision,body,resolvePrincipal) {
    if (!body || typeof body !== "object" || Array.isArray(body)) reject(422,"Choose an execution action.");
    const {action} = body;
    const keys = action === "queue" ? ["action","kind","sourceId","purposeId","destination","input"] : action === "reconcile" ? ["action","key","reference"] : ["action","key"];
    if (Object.keys(body).some(k => !keys.includes(k))) reject(422,"Unexpected execution field.");
    if (!(action === "approve" ? reviewer(principal) : editor(principal))) reject(403,"Role lacks permission for this execution action.");
    const c = authorized(principal,id,revision);
    if (action === "queue") {
      const candidate = c.available.find(v => same(v,body));
      if (!candidate) reject(422,"Choose a current verified request and configured destination.");
      const input = body.input ?? null;
      if (candidate.kind === "correct" ? !input || Object.keys(input).length !== 1 || typeof input.name !== "string" || !input.name.trim() || input.name.length > 120 : input !== null) reject(422,"A correction requires a reviewed display name. Other actions take no input.");
      const key = sum([principal.tenant,id,candidate.kind,candidate.sourceId,candidate.purposeId,candidate.destination]);
      if (c.jobs.has(key) && c.jobs.get(key).state !== "cancelled") reject(409,"This instruction is already in the queue.");
      save(principal,id,revision,{...candidate,key,input,state:"queued",queuedBy:principal.actor,queuedCertificate:principal.fingerprint});
    } else {
      const job = c.jobs.get(body.key);
      if (!job) reject(404,"Execution job unavailable.");
      if (action === "cancel") {
        if (!["queued","approved"].includes(job.state)) reject(409,"Only unstarted jobs can be cancelled.");
        save(principal,id,revision,{...job,state:"cancelled"});
      } else if (action === "approve") {
        if (job.state !== "queued") reject(409,"Only queued jobs can be approved.");
        if (job.queuedCertificate === principal.fingerprint || job.queuedBy.trim().toLowerCase() === principal.actor.trim().toLowerCase()) reject(403,"A different reviewer must approve this instruction.");
        currentSource(c,job);
        save(principal,id,revision,{...job,state:"approved",approvedBy:principal.actor});
      } else if (action === "dispatch" || action === "reconcile") {
        const dispatch = action === "dispatch";
        if (dispatch ? job.state !== "approved" : !["running","uncertain"].includes(job.state)) reject(409,"This action is unavailable in the current job state.");
        if (body.reference !== undefined && (typeof body.reference !== "string" || !body.reference.trim() || body.reference.length > 300)) reject(422,"Enter a valid provider reference.");
        if (dispatch) currentSource(c,job);
        if (!dispatch && job.state === "running" && Date.now() - Date.parse(job.startedAt) < 120000) reject(409,"This attempt is still active. Reconcile after the two-minute reservation.");
        const claimed = {...job,state:"running",attempt:randomUUID(),startedAt:new Date().toISOString(),reference:body.reference ?? job.reference};
        let claimRevision = save(principal,id,revision,claimed).revision;
        const authorize = proof => {
          if (resolvePrincipal() !== principal) reject(403,"Staff access changed before execution.");
          const latest = authorized(principal,id,claimRevision);
          currentSource(latest,job);
          if (proof !== undefined) {
            if (typeof proof !== "string" || !proof.trim() || proof.length > 300) reject(422,"Invalid provider readback reference.");
            claimed.reference = proof;
            claimRevision = save(principal,id,claimRevision,claimed).revision;
          }
        };
        let outcome;
        try {
          if (dispatch) {
            authorize();
            outcome = await adapters.apply(claimed,{authorize});
          } else outcome = await adapters.readback(claimed);
        } catch { outcome = {state:"unknown",reference:claimed.reference}; }
        const latest = store.read(principal.tenant,id);
        const status = jobHistory(store,principal.tenant,id).get(job.key);
        if (status?.state !== "running" || status.attempt !== claimed.attempt || resolvePrincipal() !== principal) reject(409,"Execution status changed. Reconcile provider state before continuing.");
        const confirmed = outcome?.state === "confirmed" && typeof outcome.reference === "string" && outcome.reference.trim() && outcome.reference.length <= 300;
        const updated = {...claimed,reference:outcome?.reference ?? claimed.reference,state:confirmed && !latest.held ? "confirmed" :
          (!dispatch && outcome?.state === "absent" && adapters.supports(claimed) && !latest.held ? "approved" : "uncertain")};
        save(principal,id,latest.revision,updated,updated.state === "confirmed" ? receipt(latest.data,updated) : undefined);
      } else reject(400,"Unknown execution action.");
    }
    return view(principal,id);
  }
  return {view,change};
}
