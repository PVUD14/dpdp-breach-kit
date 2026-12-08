import { createHmac } from "node:crypto";
import { processWithdrawal } from "../scripts/tsi-withdrawal.mjs";

const unknown = () => ({state:"unknown"});
const absent = () => ({state:"absent"});
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const positive = id => Number.isSafeInteger(id) && id > 0;
const text = s => typeof s === "string" && s.trim().length > 0;
const field = (map,key) => Object.hasOwn(map,key) ? map[key] : null;

function validateDestination(d) {
  const url = new URL(d.baseUrl);
  if (url.username || url.password || url.search || url.hash || (url.protocol !== "https:" &&
      !(url.protocol === "http:" && ["127.0.0.1","[::1]","localhost"].includes(url.hostname)))) throw Error("Use an HTTPS provider origin or a loopback test endpoint.");
  if (![d.tenant,d.destination].every(text) || !uuid.test(d.workspaceId) || !["listmonk","tsi"].includes(d.type) ||
      ![d.subjects,d.purposes].every(m => m && typeof m === "object" && !Array.isArray(m))) throw Error("Invalid provider scope.");
  const envNames = d.type === "listmonk" ? [d.usernameEnv,d.tokenEnv] : [d.keyEnv,d.secretEnv];
  if (!envNames.every(n => typeof n === "string" && /^[A-Za-z_][A-Za-z0-9_]*$/.test(n))) throw Error("Name the environment variables containing provider credentials.");
  const purposes = Object.values(d.purposes), subjects = Object.values(d.subjects);
  if (d.type === "listmonk") {
    if (!purposes.every(p => p && positive(p.listId) && (p.exclusive === undefined || typeof p.exclusive === "boolean")) ||
        !subjects.every(s => s && positive(s.id) && uuid.test(s.uuid)) ||
        new Set(purposes.map(p=>p.listId)).size !== purposes.length || new Set(subjects.map(s=>s.id)).size !== subjects.length ||
        new Set(subjects.map(s=>s.uuid.toLowerCase())).size !== subjects.length) throw Error("Supply distinct list and subscriber bindings.");
  } else if (!purposes.every(p => p && text(p.policyId) && text(p.purposeId)) || !subjects.every(text) ||
      new Set(purposes.map(p=>JSON.stringify([p.policyId,p.purposeId]))).size !== purposes.length || new Set(subjects).size !== subjects.length) {
    throw Error("Supply distinct TSI policy/purpose and user bindings.");
  }
}

function credential(name) {
  const value = process.env[name];
  if (!value) throw Error("Provider credentials unavailable.");
  return value;
}

async function listmonk(d, job, authorize, call) {
  const person = d.subjects[job.subjectRef], purpose = d.purposes[job.purposeId], path = "api/subscribers/"+person.id;
  const token = credential(d.tokenEnv);
  const headers = {Authorization:"Basic " + Buffer.from(credential(d.usernameEnv)+":"+token).toString("base64"), "Content-Type":"application/json"};
  const ref = "observed-" + createHmac("sha256",token).update(JSON.stringify(["adapter-v1",d.baseUrl,person.id,person.uuid,purpose.listId,
    job.key,job.tenant,job.workspaceId,job.kind,job.subjectRef,job.purposeId,job.destination])).digest("hex");
  function send(path,method="GET",body) {
    return call(new URL(path,d.baseUrl.replace(/\/?$/,"/")), {method,headers,signal:AbortSignal.timeout(15_000),redirect:"error",
      ...(body ? {body:JSON.stringify(body)} : {})});
  }
  async function inspect(verifiedBeforeErase = false) {
    const resp = await send(path);
    if (resp.status === 400 || resp.status === 404) {
      // Some listmonk versions report a missing subscriber as a 400. A generic route error is inconclusive.
      const error = await resp.json().catch(() => ({}));
      const missing = String(error.message).toLowerCase() === "subscriber ("+person.id+": ) not found";
      return missing && job.kind === "erase" && (verifiedBeforeErase || job.reference === ref) ? {state:"confirmed",reference:ref} : unknown();
    }
    if (!resp.ok) throw Error("Subscriber readback returned HTTP "+resp.status);
    const {data} = await resp.json();
    if (data?.id !== person.id || data.uuid?.toLowerCase() !== person.uuid.toLowerCase() || !Array.isArray(data.lists)) return unknown();
    const membership = data.lists.filter(l => l.id === purpose.listId);
    if (membership.length !== 1 || !["confirmed","unconfirmed","unsubscribed"].includes(membership[0].subscription_status)) return unknown();
    if (job.kind !== "withdraw" && (purpose.exclusive !== true || data.lists.length !== 1)) return unknown();
    const done = job.kind === "withdraw" ? membership[0].subscription_status === "unsubscribed" : job.kind === "correct" && data.name === job.input.name;
    return done ? {state:"confirmed",reference:ref} : absent();
  }
  const observed = await inspect();
  if (!authorize || observed.state !== "absent") return observed;
  authorize(job.kind === "erase" ? ref : undefined);
  let response;
  if (job.kind === "withdraw") response = await send("api/subscribers/lists","PUT",{ids:[person.id],target_list_ids:[purpose.listId],action:"unsubscribe"});
  else if (job.kind === "correct") response = await send(path,"PATCH",{name:job.input.name});
  else response = await send("api/subscribers?id="+person.id,"DELETE");
  if (!response.ok) throw Error("Subscriber operation returned HTTP "+response.status);
  const after = await inspect(job.kind === "erase");
  return after.state === "confirmed" ? after : unknown();
}

async function tsi(d, job, authorize, call) {
  if (!authorize && !job.reference) return unknown();
  const task = {format:"dpdp-tsi-withdrawal/1",destination:job.destination,purposeId:job.purposeId,eventId:job.sourceId,
    subjectRef:d.subjects[job.subjectRef],createdAt:new Date().toISOString()};
  const key = credential(d.keyEnv), secret = credential(d.secretEnv), purpose = d.purposes[job.purposeId];
  const config = {...d,key,secret};
  async function guarded(url, options) {
    if (JSON.parse(options.body)._func === "withdraw_consent") authorize();
    return call(url,options);
  }
  let ref = job.reference;
  try {
    const receipt = await processWithdrawal(task,config,guarded,ref);
    ref = receipt.reference;
    const check = await call(new URL("api/v1/client/consent",d.baseUrl.replace(/\/?$/,"/")), {method:"POST",redirect:"error",signal:AbortSignal.timeout(15_000),
      headers:{"Content-Type":"application/json","X-API-Key":key,"X-API-Secret":secret},
      body:JSON.stringify({_func:"validate_consent",user_id:task.subjectRef,required_purpose_id:purpose.purposeId})});
    if (check.ok && (await check.json()).consent_granted === false) return {state:"confirmed",reference:ref};
    return {state:"unknown",reference:ref};
  } catch (e) {
    if (e.recordId || ref) return {state:"unknown",reference:e.recordId ?? ref};
    throw e;
  }
}

export function createProviders(config, call = fetch) {
  const entries = config == null ? [] : config.destinations;
  if (!Array.isArray(entries)) throw Error("Configure a destinations array.");
  const byScope = new Map();
  const key = a => JSON.stringify([a.tenant,a.workspaceId,a.destination]);
  for (const d of entries) {
    validateDestination(d);
    if (byScope.has(key(d))) throw Error("Duplicate provider destination.");
    byScope.set(key(d),d);
  }
  function binding(job, candidate = false) {
    const d = byScope.get(key(job)), p = d && field(d.purposes,job.purposeId);
    if (!d || !p || !field(d.subjects,job.subjectRef)) return null;
    if (job.kind === "withdraw") return d;
    if (d.type !== "listmonk" || !p.exclusive) return null;
    const validName = job.input && Object.keys(job.input).length === 1 && text(job.input.name) && job.input.name.length <= 200;
    return job.kind === "erase" || (job.kind === "correct" && (validName || (candidate && job.input === undefined))) ? d : null;
  }
  function run(job, authorize) {
    const d = binding(job);
    if (!d) throw Error("No approved provider binding for this operation.");
    return d.type === "tsi" ? tsi(d,job,authorize,call) : listmonk(d,job,authorize,call);
  }
  return {supports:job=>Boolean(binding(job,true)),readback:job=>run(job,null),apply(job,{authorize}) {
    if (typeof authorize !== "function") throw Error("A live authorization check is required.");
    return run(job,authorize);
  }};
}
