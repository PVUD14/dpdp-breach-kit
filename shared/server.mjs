import https from "node:https";
import { readFileSync, existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { openStore, decodeKey, RequestError } from "./store.mjs";
import { workspaceApi } from "./api.mjs";
import { liveAccessFile, parseAccess } from "./access.mjs";
import { createServiceHealth } from "./service-health.mjs";
import { createNoticeProvider } from "./notice-provider.mjs";
import { createProviders } from "./providers.mjs";

const defaultMaxRecordBytes = 1_000_000;
const base = new URL("./",import.meta.url);
const assessmentAssets = new Map([
  ["/assessment/", [new URL("assessment.html", base), "text/html; charset=utf-8"]],
  ["/assessment/app.js", [new URL("../dist/shared/assessment.js", base), "application/javascript"]],
  ["/assessment/styles.css", [new URL("../dist/shared/assessment.css", base), "text/css"]],
  ["/assessment/guide/assessment-sources.html", [new URL("../public/guide/assessment-sources.html", base), "text/html; charset=utf-8"]],
]);

export function configFromFile(path) {
  const absolute = resolve(path), dir = dirname(absolute);
  const c = JSON.parse(readFileSync(absolute, "utf8"));
  const file = name => readFileSync(resolve(dir,c[name]));
  if (c.accessFile && c.principals !== undefined) throw Error("Choose accessFile or inline principals.");
  const access = c.accessFile ? liveAccessFile(resolve(dir,c.accessFile)) : null;
  const principals = access ? access() : parseAccess(c,true);
  if (!access && !principals.size) throw Error("Configure at least one certificate mapping.");
  const maxRecordBytes = c.maxRecordBytes ?? defaultMaxRecordBytes;
  if (!Number.isSafeInteger(maxRecordBytes) || maxRecordBytes < 1) throw Error("Configure a positive maxRecordBytes.");
  return { maxRecordBytes, noticeDelivery:c.noticeDeliveryFile ? JSON.parse(file("noticeDeliveryFile").toString("utf8")) : null, providers:c.providersFile ? JSON.parse(file("providersFile").toString("utf8")) : null,
    cert:file("tlsCert"),key:file("tlsKey"),ca:file("clientCA"),storageKey:decodeKey(file("storageKey").toString()),
    database:resolve(dir,c.database),principals,access,retentionDays:c.retentionDays,host:c.host ?? "127.0.0.1",port:c.port ?? 8443 };
}

const send = (res,status,data) => { res.writeHead(status,{"Content-Type":"application/json"}); res.end(JSON.stringify(data)); };

export function sharedServer(c, validators) {
  const store = openStore(c.database,c.storageKey,c.retentionDays);
  const handleApi = workspaceApi(store, validators, c.maxRecordBytes, createProviders(c.providers), createNoticeProvider(c.noticeDelivery));
  const health = createServiceHealth();
  const shell = readFileSync(new URL("index.html",base)), script = readFileSync(new URL("client.js",base));
  const server = https.createServer({cert:c.cert,key:c.key,ca:c.ca,requestCert:true,rejectUnauthorized:true,minVersion:"TLSv1.3"}, async (req,res) => {
    res.setHeader("Cache-Control","no-store");
    res.setHeader("X-Content-Type-Options","nosniff");
    res.setHeader("Referrer-Policy","no-referrer");
    res.setHeader("Content-Security-Policy","default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    try {
      const cert = req.socket.getPeerCertificate(), fp = cert.raw ? createHash("sha256").update(cert.raw).digest("hex") : "";
      const resolvePrincipal = () => (c.access ? c.access() : c.principals).get(fp);
      const principal = resolvePrincipal();
      if (!req.socket.authorized || !principal) throw new RequestError(403,"Certificate unavailable to this service.");
      if (health.handle(req,res,principal,() => store.recordsPage(principal.tenant,{after:"",limit:1}))) return;
      health.observe(req,res);
      const path = req.url, method = req.method;
      if (method === "GET" && path === "/assessment") { res.writeHead(302, { Location: "/assessment/" }); res.end(); return; }
      if (method === "GET" && assessmentAssets.has(path)) {
        const [file, type] = assessmentAssets.get(path);
        if (!existsSync(file)) throw new RequestError(503, "Build the application before opening the shared assessment workspace.");
        res.setHeader("Content-Type", type); res.end(readFileSync(file)); return;
      }
      if (method === "GET" && (path === "/" || path === "/client.js")) {
        res.setHeader("Content-Type",path === "/" ? "text/html; charset=utf-8" : "application/javascript");
        res.end(path === "/" ? shell : script); return;
      }
      const started = performance.now();
      const result = await handleApi(req, principal, resolvePrincipal);
      res.setHeader("Server-Timing", "app;dur=" + (performance.now() - started).toFixed(1));
      send(res, 200, result);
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
