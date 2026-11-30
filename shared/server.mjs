import https from "node:https";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { openStore, decodeKey, RequestError } from "./store.mjs";

const defaultMaxRecordBytes = 1_000_000;
const roles = new Set(["reader","editor","custodian"]);
const base = new URL("./",import.meta.url);

export function configFromFile(path) {
  const absolute = resolve(path), dir = dirname(absolute);
  const c = JSON.parse(readFileSync(absolute, "utf8"));
  const file = name => readFileSync(resolve(dir,c[name]));
  const principals = new Map();
  for (const p of c.principals ?? []) {
    const fp = String(p.fingerprint).replaceAll(":","").toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(fp) || principals.has(fp) || !roles.has(p.role) ||
        ![p.actor,p.tenant].every(v => typeof v === "string" && v.trim())) throw Error("Invalid certificate mapping.");
    principals.set(fp,{fingerprint:fp,actor:p.actor,tenant:p.tenant,role:p.role});
  }
  if (!principals.size) throw Error("Configure at least one certificate mapping.");
  const maxRecordBytes = c.maxRecordBytes ?? defaultMaxRecordBytes;
  if (!Number.isSafeInteger(maxRecordBytes) || maxRecordBytes < 1) throw Error("Configure a positive maxRecordBytes.");
  return { maxRecordBytes, cert:file("tlsCert"),key:file("tlsKey"),ca:file("clientCA"),storageKey:decodeKey(file("storageKey").toString()),
    database:resolve(dir,c.database),principals,retentionDays:c.retentionDays,host:c.host ?? "127.0.0.1",port:c.port ?? 8443 };
}

async function jsonBody(req, limit) {
  if (req.headers["content-type"]?.split(";")[0] !== "application/json") throw new RequestError(415,"Expected a JSON body.");
  let length = 0; const chunks = [];
  for await (const chunk of req) {
    length += chunk.length;
    if (length > limit) throw new RequestError(413,"File exceeds the configured upload limit.");
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { throw new RequestError(400,"Invalid JSON."); }
}
const send = (res,status,data) => { res.writeHead(status,{"Content-Type":"application/json"}); res.end(JSON.stringify(data)); };

export function sharedServer(c, {validateIncident, validatePrivacyWorkspace}) {
  const store = openStore(c.database,c.storageKey,c.retentionDays);
  const shell = readFileSync(new URL("index.html",base)), script = readFileSync(new URL("client.js",base));
  const server = https.createServer({cert:c.cert,key:c.key,ca:c.ca,requestCert:true,rejectUnauthorized:true,minVersion:"TLSv1.3"}, async (req,res) => {
    res.setHeader("Cache-Control","no-store");
    res.setHeader("X-Content-Type-Options","nosniff");
    res.setHeader("Referrer-Policy","no-referrer");
    res.setHeader("Content-Security-Policy","default-src 'none'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    try {
      const cert = req.socket.getPeerCertificate(), fp = cert.raw ? createHash("sha256").update(cert.raw).digest("hex") : "";
      const principal = c.principals.get(fp);
      if (!req.socket.authorized || !principal) throw new RequestError(403,"Certificate unavailable to this service.");
      const path = req.url, method = req.method;
      if (method === "GET" && (path === "/" || path === "/client.js")) {
        res.setHeader("Content-Type",path === "/" ? "text/html; charset=utf-8" : "application/javascript");
        res.end(path === "/" ? shell : script); return;
      }
      if (req.headers["x-workspace-client"] !== "1" || req.headers["sec-fetch-site"] === "cross-site")
        throw new RequestError(403,"Open the shared workspace on its own origin.");
      if (method === "GET" && path === "/api/records") { send(res,200,{role:principal.role,tenant:principal.tenant,maxRecordBytes:c.maxRecordBytes,records:store.list(principal.tenant)}); return; }
      if (method === "GET" && path === "/api/history") { send(res,200,store.history(principal.tenant)); return; }
      const match = /^\/api\/records\/([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})(?:\/(hold|release|retain|purge))?$/.exec(path);
      if (!match) throw new RequestError(404,"Unknown path.");
      const [,id,operation="save"] = match;
      if (method === "GET" && operation === "save") { send(res,200,store.read(principal.tenant,id)); return; }
      if (method !== (operation === "save" ? "PUT" : "POST")) throw new RequestError(405,"Unsupported method.");
      if (principal.role === "reader" || (operation !== "save" && principal.role !== "custodian")) throw new RequestError(403,"Role lacks permission.");
      const rev = req.headers["if-match"];
      if (!/^"(0|[1-9][0-9]*)"$/.test(rev ?? "")) throw new RequestError(428,"Supply the revision you reviewed.");
      const body = await jsonBody(req,c.maxRecordBytes);
      if (operation === "save") {
        if (body?.format === "dpdp-privacy-workspace") {
          if (validatePrivacyWorkspace(body)) throw new RequestError(422,"Invalid privacy workspace.");
        } else if (!validateIncident(body).ok) throw new RequestError(422,"Invalid incident backup.");
      } else {
        if (!body || typeof body.evidence !== "string" || !body.evidence.trim() || body.evidence.length > 2000) throw new RequestError(422,"Enter the decision or authority reference.");
        if (operation === "retain" && (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(body.expires) ||
          !Number.isFinite(Date.parse(body.expires)) || new Date(body.expires).toISOString() !== body.expires)) throw new RequestError(422,"Use a valid UTC retention deadline.");
      }
      send(res,200,store.write(principal,id,Number(rev.slice(1,-1)),operation,body));
    } catch(error) {
      if (!res.destroyed && !res.headersSent) send(res,error instanceof RequestError ? error.status : 500,{error:error instanceof RequestError ? error.message : "The operation could not be completed."});
    }
  });
  server.requestTimeout = 30000; server.headersTimeout = 15000;
  server.on("close",() => store.close());
  return server;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.umask(0o077);
  const config = configFromFile(process.argv[2]);
  const validators = await import("../dist/dpdp-breach-core.js");
  sharedServer(config,validators).listen(config.port,config.host,() => console.log("Shared workspace listening on HTTPS."));
}
