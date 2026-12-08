import { createHash } from "node:crypto";

const digest = value => createHash("sha256").update(value).digest("hex");
const text = v => typeof v === "string" && v.length <= 200 && v.trim() !== "" && !/[\u0000-\u001f\u007f]/u.test(v);
const count = v => Number.isSafeInteger(v) && v >= 0;
const timestamp = v => typeof v === "string" && Number.isFinite(Date.parse(v)) && new Date(v).toISOString() === v;
const unknown = () => ({state:"unknown"});

async function receiptBody(response) {
  const max = 16_384;
  if (!response.ok || !response.body || Number(response.headers.get("content-length")) > max) {
    await response.body?.cancel(); return null;
  }
  const chunks = [], reader = response.body.getReader();
  let size = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.length;
      if (size > max) { await reader.cancel(); return null; }
      chunks.push(part.value);
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch { return null; }
  finally { reader.releaseLock(); }
}

function verifiedReceipt(data, expected, reviewedAt) {
  if (data?.state !== "complete" || !text(data.reference) ||
      !Object.entries(expected).every(([k,v]) => data[k] === v)) return unknown();
  const o = data.outcome;
  if (!o || o.targeted !== expected.targeted || ![o.delivered,o.failed,o.retries].every(count) ||
      !Number.isSafeInteger(o.targeted + o.retries) || o.delivered + o.failed !== o.targeted ||
      !timestamp(o.firstSentAt) || !timestamp(o.at) || o.firstSentAt < reviewedAt || o.at < o.firstSentAt ||
      Date.parse(o.at) > Date.now()) return unknown();
  return {state:"confirmed",reference:data.reference,outcome:{targeted:o.targeted,delivered:o.delivered,
    failed:o.failed,retries:o.retries,firstSentAt:o.firstSentAt,at:o.at}};
}

export function createNoticeProvider(config, call = fetch) {
  const routes = config == null ? [] : config.routes;
  if (!Array.isArray(routes)) throw Error("Configure an array of notice delivery routes.");
  const bindings = new Map(), cohorts = new Set(), groups = new Set();
  const scope = r => JSON.stringify([r.tenant,r.recordId,r.routeId]);
  for (const r of routes) {
    const url = new URL(r.baseUrl);
    if (url.username || url.password || url.search || url.hash || (url.protocol !== "https:" &&
        !(url.protocol === "http:" && ["127.0.0.1","[::1]","localhost"].includes(url.hostname)))) throw Error("Use an HTTPS delivery endpoint or a loopback test endpoint.");
    if (![r.tenant,r.routeId,r.group,r.channel,r.language,r.cohort,r.cohortVersion].every(text) ||
        !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(r.recordId) || !count(r.targeted) || !r.targeted ||
        typeof r.tokenEnv !== "string" || !/^[A-Za-z_][A-Za-z_0-9]*$/.test(r.tokenEnv)) throw Error("Incomplete notice delivery binding.");
    const base = url.href.replace(/\/?$/, "/");
    const cohort = JSON.stringify([r.tenant,r.recordId,base,r.channel,r.cohort]);
    const group = JSON.stringify([r.tenant,r.recordId,r.group,r.channel,r.language]);
    if (bindings.has(scope(r)) || cohorts.has(cohort) || groups.has(group)) throw Error("Duplicate notice route, group or provider cohort.");
    cohorts.add(cohort); groups.add(group);
    const {routeId,group:label,channel,language,cohort:cohortId,cohortVersion,targeted} = r;
    const view = {routeId,group:label,channel,language,cohort:cohortId,cohortVersion,targeted};
    view.routeBinding = digest(JSON.stringify([r.tenant,r.recordId,view,base,r.tokenEnv]));
    view.cohortBinding = digest(JSON.stringify([r.tenant,r.recordId,base,channel,cohortId,cohortVersion]));
    bindings.set(scope(r),{tenant:r.tenant,recordId:r.recordId,base,tokenEnv:r.tokenEnv,view});
  }
  async function deliver(job, authorize) {
    const route = bindings.get(scope(job));
    if (!route || !Object.entries(route.view).every(([k,v]) => job[k] === v || k === "cohortBinding" && job[k] === undefined) ||
        !/^[a-f0-9]{64}$/.test(job.key) || !text(job.noticeId) || !text(job.version) || !timestamp(job.reviewedAt) ||
        typeof job.wording !== "string" || !job.wording.trim() || digest(job.wording) !== job.wordingHash)
      throw Error("The approved notice or provider route has changed.");
    const token = process.env[route.tokenEnv];
    if (!token) throw Error("Notice delivery credentials unavailable.");
    const endpoint = new URL("deliveries/" + job.key,route.base);
    const headers = {Authorization:"Bearer " + token, "Content-Type":"application/json"};
    const expected = {key:job.key,cohort:job.cohort,cohortVersion:job.cohortVersion,targeted:job.targeted,
      noticeId:job.noticeId,version:job.version,language:job.language,wordingHash:job.wordingHash};
    const request = (method, body) => call(endpoint,{method,headers,redirect:"error",signal:AbortSignal.timeout(10_000),
      ...(body ? {body:JSON.stringify(body)} : {})});
    if (authorize) {
      authorize();
      const accepted = await request("PUT",{...expected,wording:job.wording});
      await accepted.body?.cancel();
      if (![200,201,202,204].includes(accepted.status)) return unknown();
    }
    return verifiedReceipt(await receiptBody(await request("GET")),expected,job.reviewedAt);
  }
  return {
    routes(tenant,id) { return [...bindings.values()].filter(r=>r.tenant === tenant && r.recordId === id).map(r=>({...r.view})); },
    apply(job,{authorize}) {
      if (typeof authorize !== "function") throw Error("A current notice authorization is required.");
      return deliver(job,authorize);
    },
    readback(job) { return deliver(job,null); },
  };
}
