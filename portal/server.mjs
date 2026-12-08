import { createServer, request } from "node:https";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { RequestError } from "../shared/store.mjs";

const clientId = /^[a-zA-Z0-9_-]{1,120}$/;
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const fingerprint = value => String(value).replaceAll(":","").toLowerCase();
const assetTypes = new Map([["/",["index.html","text/html; charset=utf-8"]],["/client.js",["client.js","application/javascript"]],["/styles.css",["styles.css","text/css"]]]);
const denied = () => new RequestError(403,"This account is not authorised for the requested portal action.");

function parsePolicy(raw) {
  if (!Array.isArray(raw.identities) || !Array.isArray(raw.proxyFingerprints) || !Array.isArray(raw.delegations)) throw Error("Invalid portal policy.");
  const certificates = new Map();
  function add(cert, subject) {
    const fp = fingerprint(cert);
    if (!/^[a-f0-9]{64}$/.test(fp) || certificates.has(fp)) throw Error("Invalid portal certificate mapping.");
    certificates.set(fp,subject);
  }
  for (const mapping of raw.identities) {
    if (typeof mapping.subject !== "string" || !clientId.test(mapping.subject)) throw Error("Invalid portal account reference.");
    add(mapping.fingerprint,mapping.subject);
  }
  for (const fp of raw.proxyFingerprints) add(fp,null);
  const pairs = new Set();
  for (const d of raw.delegations) {
    const key = JSON.stringify([d.actor,d.subject]);
    if (![d.actor,d.subject].every(v => typeof v === "string" && clientId.test(v)) || d.actor === d.subject || pairs.has(key) ||
        !["guardian","nominee","representative"].includes(d.role) || typeof d.consent !== "boolean" || typeof d.rights !== "boolean" ||
        !(d.consent || d.rights) || typeof d.reference !== "string" || !d.reference.trim() || d.reference.length > 500 ||
        ![d.begins,d.expires].every(v => typeof v === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(v) && Number.isFinite(Date.parse(v)) && new Date(v).toISOString() === v) ||
        d.expires <= d.begins) throw Error("Invalid approved portal delegation.");
    pairs.add(key);
  }
  return {certificates, delegations:raw.delegations};
}

function livePolicy(path) {
  let previous, policy;
  const load = () => {
    const file = readFileSync(path,"utf8");
    if (file !== previous) { policy = parsePolicy(JSON.parse(file)); previous = file; }
    return policy;
  };
  load();
  return () => {
    try { return load(); } catch { throw new RequestError(503,"Portal access policy is temporarily unavailable."); }
  };
}

function authorize(req, policy, selected, now) {
  const fp = fingerprint(req.socket.getPeerCertificate()?.fingerprint256);
  if (!req.socket.authorized || !policy.certificates.has(fp)) throw denied();
  const bound = policy.certificates.get(fp);
  const actor = bound ?? req.headers["x-portal-subject"];
  if (bound !== null && req.headers["x-portal-subject"] !== undefined) throw denied();
  if (typeof actor !== "string" || !clientId.test(actor)) throw denied();
  const grants = [{subject:actor, role:"self", consent:true, rights:true}, ...policy.delegations.filter(d => d.actor === actor && d.begins <= now && d.expires > now)];
  const grant = grants.find(d => d.subject === (selected ?? actor));
  if (!grant) throw denied();
  return {actor,subject:grant.subject,role:grant.role,authority:grant.reference ?? "",rights:grant.rights,consent:grant.consent,
    actingFor:grants.map(({subject,role}) => ({subject,role}))};
}

export function portalConfig(path) {
  const dir = dirname(resolve(path)), raw = JSON.parse(readFileSync(path,"utf8"));
  const file = key => readFileSync(resolve(dir,raw[key]));
  const upstream = new URL(raw.workspaceOrigin);
  if (upstream.protocol !== "https:" || upstream.username || upstream.password || upstream.pathname !== "/" || upstream.search || upstream.hash ||
      !uuid.test(raw.workspaceId) || !Array.isArray(raw.serviceIds) || !raw.serviceIds.length || !raw.serviceIds.every(id => typeof id === "string" && id.trim()) ||
      !Number.isInteger(raw.grievanceDays) || raw.grievanceDays < 0 || raw.grievanceDays > 90) throw Error("Check portal workspace, published services and grievance period.");
  return { host:raw.host ?? "127.0.0.1",port:raw.port ?? 8444,tls:{cert:file("tlsCert"),key:file("tlsKey"),ca:file("clientCA")},
    upstream:{origin:upstream.origin,workspaceId:raw.workspaceId,cert:file("workspaceCert"),key:file("workspaceKey"),ca:file("workspaceCA")},
    policy:livePolicy(resolve(dir,raw.policyFile)),serviceIds:raw.serviceIds,grievanceDays:raw.grievanceDays };
}

function workspaceRequest(config, method, body, revision) {
  return new Promise((accept,reject) => {
    const req = request(new URL("/api/v1/records/" + config.workspaceId,config.origin), {
      method,cert:config.cert,key:config.key,ca:config.ca,minVersion:"TLSv1.3",timeout:10_000,
      headers:{"X-Workspace-Client":"1",...(body ? {"Content-Type":"application/json","If-Match":'"'+revision+'"'} : {})},
    }, res => {
      const chunks = []; let bytes = 0;
      res.on("data", chunk => {
        bytes += chunk.length;
        if (bytes > 1_100_000) res.destroy(Error("Invalid workspace response size.")); else chunks.push(chunk);
      });
      res.on("error",reject);
      res.on("end",() => {
        if (res.statusCode !== 200) {
          reject(res.statusCode === 409 ? new RequestError(409,"The workspace changed or is held. Refresh before retrying your request.") :
            new RequestError(503,"The company workspace is temporarily unavailable.")); return;
        }
        try { accept(JSON.parse(Buffer.concat(chunks).toString("utf8"))); } catch (e) { reject(e); }
      });
    });
    req.on("timeout",() => req.destroy(Error("Workspace request timed out.")));
    req.on("error",reject); req.end(body);
  });
}

async function readCommand(req) {
  if (req.headers["content-type"]?.split(";")[0] !== "application/json") throw new RequestError(415,"Expected a JSON request.");
  const chunks = []; let length = 0;
  for await (const chunk of req) { length += chunk.length; if (length <= 32_768) chunks.push(chunk); }
  if (length > 32_768) throw new RequestError(413,"The request exceeds the portal limit.");
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { throw new RequestError(400,"Invalid JSON."); }
}

export function personServer(config, core) {
  const assets = new Map([...assetTypes].map(([path,[file,type]]) => [path,{type,body:readFileSync(new URL(file,import.meta.url))}]));
  const server = createServer({...config.tls,requestCert:true,rejectUnauthorized:true,minVersion:"TLSv1.3"}, async (req,res) => {
    res.setHeader("Cache-Control","no-store");
    res.setHeader("X-Content-Type-Options","nosniff");
    res.setHeader("Referrer-Policy","no-referrer");
    res.setHeader("Content-Security-Policy","default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    function json(status,value) { res.writeHead(status,{"Content-Type":"application/json"}); res.end(JSON.stringify(value)); }
    try {
      const url = new URL(req.url,"https://portal.invalid");
      const who = () => authorize(req,config.policy(),url.searchParams.get("for"),new Date().toISOString());
      who();
      const asset = assets.get(url.pathname);
      if (req.method === "GET" && asset && !url.search) { res.writeHead(200,{"Content-Type":asset.type}); res.end(asset.body); return; }
      if (req.headers["x-portal-client"] !== "1" || req.headers["sec-fetch-site"] === "cross-site") throw denied();
      const route = {"/api/portal/session":"session","/api/portal/consent":"consent","/api/portal/rights":"rights"}[url.pathname];
      if (!["session","consent","rights"].includes(route)) throw new RequestError(404,"Portal route unavailable.");
      if (url.searchParams.size > 1 || (url.searchParams.size && !url.searchParams.has("for"))) throw new RequestError(400,"Invalid portal query.");
      if (req.method !== (route === "session" ? "GET" : "POST")) throw new RequestError(405,"Unsupported portal method.");
      const body = route === "session" ? null : await readCommand(req);
      const row = await workspaceRequest(config.upstream,"GET");
      if (row.data?.format !== "dpdp-privacy-workspace" || core.validatePrivacyWorkspace(row.data)) throw Error("Invalid company workspace.");
      const identity = who(), scope = {...identity,serviceIds:config.serviceIds,grievanceDays:config.grievanceDays};
      if (route === "session") { json(200,{...core.portalSession(row.data,scope),actingFor:identity.actingFor}); return; }
      if (!identity[route]) throw denied();
      let result;
      try { result = core.portalCommand(row.data,scope,route,body,new Date().toISOString()); }
      catch (error) { throw new RequestError(422,error.message); }
      if (result.workspace !== row.data) {
        const payload = JSON.stringify(result.workspace);
        if (Buffer.byteLength(payload) > 1_000_000) throw new RequestError(503,"The company workspace has reached its size limit. Contact the organisation.");
        await workspaceRequest(config.upstream,"PUT",payload,row.revision);
      }
      json(200,result.receipt);
    } catch (error) {
      if (!res.headersSent && !res.destroyed) json(error instanceof RequestError ? error.status : 503,
        {error:error instanceof RequestError ? error.message : "The company workspace is temporarily unavailable."});
    }
  });
  server.requestTimeout = 30_000; server.headersTimeout = 15_000;
  return server;
}

export async function startPortal(path) {
  const config = portalConfig(path), core = await import("../dist/dpdp-breach-core.js");
  const server = personServer(config,core);
  await new Promise((accept,reject) => { server.once("error",reject); server.listen(config.port,config.host,accept); });
  return server;
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.umask(0o077); await startPortal(process.argv[2]); console.log("Person portal listening on HTTPS.");
}
