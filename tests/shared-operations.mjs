import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID, createHash, X509Certificate } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm, writeFile, readFile, readdir, rename } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { DatabaseSync } from "node:sqlite";
import https from "node:https";
import { gunzipSync } from "node:zlib";
import { build } from "vite";
import { sharedServer, configFromFile } from "../shared/server.mjs";
import { archive } from "../shared/backup.mjs";
import { openStore } from "../shared/store.mjs";
import { completedScopeReview } from "../scripts/assessment-fixtures.mjs";
import { checkNoticeService } from "./notice-service.mjs";
import { checkConnectorService } from "./connector-service.mjs";

async function checkGateway(send, config, data) {
  const api = "/api/v1";
  const get = async (resource, actor = "other") => {
    const response = await send(actor, "GET", api + resource);
    assert.equal(response.status, 200, resource);
    assert.match(response.headers["server-timing"], /\bapp;dur=\d+(?:\.\d+)?\b/);
    assert.equal(response.headers["cache-control"], "no-store");
    return response.body;
  };
  const id = randomUUID();
  const endpoint = api + "/records/" + id;
  assert.equal((await send("unknown", "GET", api + "/records")).status, 403);
  assert.equal((await send("reader", "GET", api + "/history", undefined, undefined, {"X-Workspace-Client": ""})).status, 403);
  assert.equal((await send("reader", "PUT", endpoint, data, 0)).status, 403);
  assert.equal((await send("other", "PUT", endpoint, data, 0, {"Sec-Fetch-Site": "cross-site"})).status, 403);
  assert.equal((await send("other", "PUT", endpoint, data)).status, 428);
  assert.equal((await send("other", "PUT", endpoint, data, 0, {"Content-Type": "text/plain"})).status, 415);
  assert.equal((await send("other", "PUT", endpoint, {}, 0)).status, 422);
  const oversized = " ".repeat(2 * config.maxRecordBytes);
  for (const [label, headers] of [["Content-Length", {}], ["chunked", {"Transfer-Encoding": "chunked"}]]) {
    await assert.doesNotReject(async () => {
      assert.equal((await send("other", "PUT", endpoint, oversized, 0, headers)).status, 413);
    }, label + " must return the configured upload-limit response");
  }
  assert.equal((await send("other", "PUT", endpoint, data, 0)).status, 200);
  assert.equal((await send("other", "PUT", endpoint, data, 0)).status, 409);
  assert.equal((await send("other", "POST", endpoint + "/hold", {evidence: "review"}, 1)).status, 403);
  assert.equal((await send("reader", "GET", endpoint)).status, 404);
  assert.deepEqual((await get("/records/" + id)).data, data);
  assert.equal((await send("other", "GET", "/api/records/" + id)).body.revision, 1);

  // Seed a tenant beyond the largest allowed page using the same transactional store.
  const store = openStore(config.database, config.storageKey, config.retentionDays);
  try {
    const actor = [...config.principals.values()].find(p => p.actor === "other");
    for (let n = 0; n < 102; n++) store.write(actor, randomUUID(), 0, "save", data);
  } finally { store.close(); }

  for (const [resource, field, cursorKey] of [["records", "records", "id"], ["history", "events", "seq"]]) {
    const legacy = (await send("other", "GET", "/api/" + resource)).body;
    const allRows = resource === "records" ? legacy.records : legacy;
    const first = await get("/" + resource);
    if (field === "records") {
      for (const key of ["role", "tenant", "maxRecordBytes"]) assert.equal(first[key], legacy[key]);
    }
    assert.deepEqual(first[field], allRows.slice(0, 50));
    assert.equal(first.nextCursor, String(first[field].at(-1)[cursorKey]));
    const last = await get("/" + resource + "?limit=100&after=" + first.nextCursor);
    assert.deepEqual(first[field].concat(last[field]), allRows);
    assert.equal(last.nextCursor, null);
    const empty = await get("/" + resource + "?after=" + allRows.at(-1)[cursorKey]);
    assert.deepEqual(empty[field], []);
    assert.equal(empty.nextCursor, null);
    const one = await get("/" + resource + "?limit=1");
    assert.equal(one[field].length, 1);
    assert.equal(one.nextCursor, String(one[field][0][cursorKey]));
    const maximum = await get("/" + resource + "?limit=100");
    assert.equal(maximum[field].length, 100);
    assert.equal(maximum.nextCursor, String(allRows[99][cursorKey]));
    for (const query of ["limit=0", "limit=101", "limit=1.5", "after=invalid"]) {
      assert.equal((await send("other", "GET", api + "/" + resource + "?" + query)).status, 400, query);
    }
  }
  for (const cursor of ["0", "9007199254740992"]) {
    assert.equal((await send("other", "GET", api + "/history?after=" + cursor)).status, 400);
  }
  assert.deepEqual((await get("/records", "reader")).records, []);
  const isolated = await get("/history", "reader");
  assert.deepEqual(isolated.events, (await send("reader", "GET", "/api/history")).body);
  assert.equal(isolated.nextCursor, null);
}

test("existing purges survive migration, concurrent handles and encrypted recovery", async t => {
  const dir = await mkdtemp(join(tmpdir(), "dpdp-store-upgrade-"));
  t.after(() => rm(dir, {recursive: true, force: true}));
  const database = join(dir, "legacy.sqlite"), key = randomBytes(32), ref = randomUUID();
  const tenantA = {tenant: "a", actor: "operator", role: "custodian", fingerprint: "test"};
  const tenantB = {...tenantA, tenant: "b"};
  const data = {format: "dpdp-privacy-workspace", version: 1, inventory: []};
  function purge(store, actor, id) {
    store.write(actor, id, 1, "retain", {expires: "2025-01-01T00:00:00.000Z", evidence: "fixture policy"});
    store.write(actor, id, 2, "purge", {evidence: "fixture expiry"});
  }
  const original = openStore(database, key, 365);
  try {
    original.write(tenantA, ref, 0, "save", data);
    purge(original, tenantA, ref);
    original.write(tenantB, ref, 0, "save", data);
  } finally { original.close(); }
  // Older databases contain only the encrypted chain and current record table.
  const legacy = new DatabaseSync(database);
  try { legacy.exec("DROP TABLE IF EXISTS retired_records"); } finally { legacy.close(); }
  const first = openStore(database, key, 365);
  try {
    const second = openStore(database, key, 365);
    try {
      assert.throws(() => second.write(tenantA, ref, 0, "save", data), {status: 409});
      assert.equal(first.read(tenantB.tenant, ref).revision, 1);
      const newRef = randomUUID();
      second.write(tenantA, newRef, 0, "save", data);
      purge(second, tenantA, newRef);
      assert.throws(() => first.write(tenantA, newRef, 0, "save", data), {status: 409});
      first.write(tenantB, newRef, 0, "save", data);
      assert.equal(second.read(tenantB.tenant, newRef).revision, 1);
    } finally { second.close(); }
  } finally { first.close(); }
  const snapshot = join(dir, "snapshot.enc"), restored = join(dir, "restored.sqlite"), archiveKey = randomBytes(32);
  await archive("backup", database, snapshot, archiveKey);
  await archive("restore", snapshot, restored, archiveKey, key);
  const recovered = openStore(restored, key, 365);
  try {
    assert.throws(() => recovered.write(tenantA, ref, 0, "save", data), {status: 409});
    assert.deepEqual(recovered.read(tenantB.tenant, ref).data, data);
  } finally { recovered.close(); }
});

test("mTLS roles, tenant isolation, revision races, holds, encryption and disaster recovery", async t => {
  const dir = await mkdtemp(join(tmpdir(),"dpdp-shared-"));
  t.after(async () => { await rm(dir,{recursive:true,force:true}); });
  const bundle = join(dir,"build");
  await build({ configFile:false,publicDir:false,logLevel:"error",build:{outDir:bundle,lib:{entry:{core:resolve("src/index.ts"),fixtures:resolve("tests/fixtures.ts")},formats:["es"],fileName:(_format,name)=>name+".mjs"}} });
  const validators = await import(pathToFileURL(join(bundle,"core.mjs")).href);
  const openssl = args => execFileSync("openssl",args,{cwd:dir,stdio:"ignore"});
  openssl(["req","-x509","-newkey","rsa:2048","-nodes","-days","2","-subj","/CN=Fixture CA","-keyout","ca.key","-out","ca.pem"]);
  for (const [id,usage] of [["server","serverAuth"],["editor","clientAuth"],["reader","clientAuth"],["other","clientAuth"],["custodian","clientAuth"],["unknown","clientAuth"],["reviewer","clientAuth"],["sameactor","clientAuth"]]) {
    openssl(["req","-new","-newkey","rsa:2048","-nodes","-subj","/CN="+id,"-keyout",id+".key","-out",id+".csr"]);
    await writeFile(join(dir,"extensions"),"basicConstraints=CA:FALSE\nextendedKeyUsage="+usage+"\nsubjectAltName=DNS:localhost,IP:127.0.0.1\n");
    openssl(["x509","-req","-in",id+".csr","-CA","ca.pem","-CAkey","ca.key","-CAcreateserial","-days","2","-extfile","extensions","-out",id+".pem"]);
  }
  const key = randomBytes(32), archiveKey = randomBytes(32);
  await writeFile(join(dir,"storage.hex"),key.toString("hex"));
  const principals = [];
  for (const id of ["editor","reader","custodian","other","reviewer","sameactor"]) {
    const fp = new X509Certificate(await readFile(join(dir,id+".pem"))).fingerprint256;
    principals.push({fingerprint:fp,actor:id === "sameactor" ? "editor" : id,role:id === "other" ? "editor" : id === "sameactor" ? "reviewer" : id,tenant:id === "other" ? "tenant-b" : "tenant-a"});
  }
  const configPath = join(dir,"config.json");
  await writeFile(configPath, JSON.stringify({tlsCert:"server.pem",tlsKey:"server.key",clientCA:"ca.pem",storageKey:"storage.hex",
    database:"tenant.db",principals,retentionDays:365}));
  const config = configFromFile(configPath);
  const server = sharedServer(config,validators);
  server.listen(0,"127.0.0.1"); await once(server,"listening");
  let live = true;
  t.after(async () => { if (live) await new Promise(r => server.close(r)); });
  const port = server.address().port, ca = await readFile(join(dir,"ca.pem"));
  async function send(id,method,path,body,revision,extra={},requestPort=port,agent=false) {
    const auth = id ? {cert:await readFile(join(dir,id+".pem")),key:await readFile(join(dir,id+".key"))} : {};
    return new Promise((accept,reject) => {
      const req = https.request({host:"127.0.0.1",port:requestPort,method,path,...auth,ca,agent,
        headers:{"X-Workspace-Client":"1","Content-Type":"application/json",...(revision === undefined ? {} : {"If-Match":'"'+revision+'"'}),...extra}},
      res => { const chunks=[]; res.on("data",chunk => chunks.push(chunk)); res.on("end",() => {
        const bytes = Buffer.concat(chunks);
        const text = (res.headers["content-encoding"] === "gzip" ? gunzipSync(bytes) : bytes).toString();
        accept({status:res.statusCode,reused:req.reusedSocket,headers:res.headers,bytes:bytes.length,body:res.headers["content-type"]?.includes("application/json") ? JSON.parse(text):text});
      }); }); req.on("error",reject); req.end(body === undefined ? undefined : JSON.stringify(body));
    });
  }
  const path = "/api/records/" + randomUUID();
  const data = {format:"dpdp-privacy-workspace",version:1,inventory:[]};
  await assert.rejects(send(null,"GET","/api/records"));
  assert.equal((await send("unknown","GET","/api/records")).status,403);
  assert.equal((await send("reader","GET","/")).status,200);
  const encoded = (actor,path,value) => send(actor,"GET",path,undefined,undefined,{"Accept-Encoding":value});
  const plain = await encoded("reader","/client.js","*;q=1, gzip;q=0");
  const compressed = await encoded("reader","/client.js","br, gzip");
  assert.equal(plain.headers["content-encoding"],undefined);
  assert.equal(compressed.headers["content-encoding"],"gzip");
  assert.equal(compressed.headers.vary,"Accept-Encoding");
  assert.equal(compressed.headers["cache-control"],"no-store");
  assert.equal(compressed.body,plain.body);
  assert.ok(compressed.bytes < plain.bytes / 2);
  assert.equal((await encoded("unknown","/client.js","gzip")).status,403);
  assert.equal((await encoded("reader","/api/v1/identity","gzip")).headers["content-encoding"],undefined);
  assert.equal((await send("editor","PUT",path,{},0)).status,422);
  assert.equal((await send("editor","PUT",path,data,0,{"Sec-Fetch-Site":"cross-site"})).status,403);
  assert.equal((await send("reader","PUT",path,data,0)).status,403);
  assert.equal((await send("editor","PUT",path,data,0)).status,200);
  assert.deepEqual((await send("reader","GET",path)).body.data,data);
  assert.equal((await send("editor","PUT",path,{...data,unrecognised:"field"},1)).status,422);
  assert.equal((await send("reader","GET",path)).body.revision,1);
  assert.equal((await send("other","GET",path)).status,404);
  assert.deepEqual((await send("other","GET","/api/records")).body.records,[]);
  assert.deepEqual((await send("other","GET","/api/history")).body,[]);
  const incidentPath = "/api/records/" + randomUUID();
  const incident = JSON.parse(await readFile("docs/tabletop/examples/scenario-2-storage-bucket.json","utf8"));
  assert.equal((await send("other","PUT",incidentPath,incident,0)).status,200);
  assert.equal((await send("other","PUT",incidentPath,{...incident,incidentId:"Different incident"},1)).status,409);
  assert.equal((await send("other","PUT",incidentPath,data,1)).status,409);
  assert.equal((await send("other","GET",incidentPath)).body.revision,1);
  const results = await Promise.all([send("editor","PUT",path,data,1),send("editor","PUT",path,data,1)]);
  assert.deepEqual(results.map(r => r.status).sort(),[200,409]);
  assert.equal((await send("editor","POST",path+"/hold",{evidence:"case"},2)).status,403);
  assert.equal((await send("custodian","POST",path+"/hold",{evidence:"case"},2)).status,200);
  assert.equal((await send("editor","PUT",path,data,3)).status,409);
  assert.equal((await send("custodian","POST",path+"/purge",{evidence:"case"},3)).status,409);
  const db = config.database, backup = join(dir,"restore.enc"), recovered = join(dir,"restored.db");
  await archive("backup",db,backup,archiveKey);
  assert.ok(!(await readFile(db)).includes(Buffer.from("dpdp-privacy-workspace")));
  assert.ok(!(await readFile(backup)).includes(Buffer.from("SQLite format")));
  await assert.rejects(archive("restore",backup,recovered,randomBytes(32),key));
  await assert.rejects(archive("restore",backup,recovered,archiveKey,randomBytes(32)));
  assert.ok(!(await readdir(dir)).includes("restored.db"));
  await archive("restore",backup,recovered,archiveKey,key);
  const original = createHash("sha256").update(await readFile(recovered)).digest("hex");
  await assert.rejects(archive("restore",backup,recovered,archiveKey,key));
  assert.equal(createHash("sha256").update(await readFile(recovered)).digest("hex"),original);
  const restoredServer = sharedServer({...config,database:recovered},validators); restoredServer.listen(0,"127.0.0.1"); await once(restoredServer,"listening");
  try {
    const recoveredRecord = await send("reader","GET",path,undefined,undefined,{},restoredServer.address().port);
    assert.deepEqual(recoveredRecord.body.data,data); assert.equal(recoveredRecord.body.revision,3); assert.equal(recoveredRecord.body.held,true);
    assert.equal((await send("other","GET",path,undefined,undefined,{},restoredServer.address().port)).status,404);
  } finally { await new Promise(r => restoredServer.close(r)); }
  await send("custodian","POST",path+"/release",{evidence:"Released"},3);
  assert.equal((await send("custodian","POST",path+"/purge",{evidence:"reviewed"},4)).status,409);
  await send("custodian","POST",path+"/retain",{evidence:"policy exception",expires:"2025-01-01T00:00:00.000Z"},4);
  assert.equal((await send("custodian","POST",path+"/purge",{evidence:"reviewed"},5)).status,200);
  assert.equal((await send("editor","PUT",path,data,0)).status,409);
  const history = (await send("reader","GET","/api/history")).body;
  assert.deepEqual(history.map(e => e.action),["save","save","hold","release","retain","purge"]);
  assert.equal(history.at(-1).actor,"custodian");
  await t.test("v1 gateway enforces role and revision checks and returns complete tenant-scoped pages", () => checkGateway(send, config, data));
  await t.test("authenticated affected-person notice handoff and readback recovery",async () => {
    const {baseIncident}=await import(pathToFileURL(join(bundle,"fixtures.mjs")).href);
    await checkNoticeService(config,validators,send,baseIncident());
  });
  await t.test("authenticated execution queue confirms a portal withdrawal at a scoped provider", () => checkConnectorService(config,validators,send,dir));
  await t.test("authenticated assessment reviews bind independent identity, revision and content", async () => {
    const today = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
    const run = completedScopeReview(validators, today);
    const workspace = { ...data, assessments: [run] }, endpoint = "/api/v1/records/" + randomUUID(), review = endpoint + "/assessment-review";
    const approval = { assessmentId: "round", decision: "approve", note: "Independent evidence review" };
    assert.equal((await send("editor", "PUT", endpoint, workspace, 0)).status, 200);
    assert.equal((await send("reviewer", "PUT", endpoint, workspace, 1)).status, 403);
    for (const identity of ["reader", "editor", "sameactor"]) assert.equal((await send(identity, "POST", review, approval, 1)).status, 403);
    assert.equal((await send("other", "GET", review)).status, 404);
    assert.equal((await send("reviewer", "POST", review, { ...approval, actor: "forged" }, 1)).status, 422);
    assert.equal((await send("reviewer", "POST", review, approval)).status, 428);
    assert.equal((await send("reviewer", "POST", review, approval, 0)).status, 409);
    const initial = (await send("reviewer", "GET", review)).body;
    assert.equal(initial.canReview, true); assert.deepEqual(initial.assessments[0].blockers, []);
    assert.equal((await send("reviewer", "POST", review, approval, 1)).status, 200);
    const receipt = (await send("reader", "GET", review)).body.receipts[0];
    assert.equal(receipt.actor, "reviewer"); assert.equal(receipt.current, true); assert.equal(receipt.contentHash, initial.contentHash);
    assert.equal(receipt.scopeVersion,1); assert.match(receipt.scopeHash,/^[a-f0-9]{64}$/); assert.equal(receipt.scopedRevision,1);
    assert.equal(receipt.fingerprint, [...config.principals.values()].find(p => p.actor === "reviewer").fingerprint);
    assert.ok(Number.isFinite(Date.parse(receipt.at))); assert.equal(receipt.reviewedRevision, 1);
    // The encrypted audit event carries the decision across an identical re-upload.
    assert.equal((await send("editor", "PUT", endpoint, workspace, 2)).status, 200);
    assert.equal((await send("reader", "GET", review)).body.receipts[0].current, true);
    workspace.assessments[0].answers[0].status = "gap";
    assert.equal((await send("editor", "PUT", endpoint, workspace, 3)).status, 200);
    assert.equal((await send("reader", "GET", review)).body.receipts[0].current, false);
    assert.equal((await send("reviewer", "POST", review, approval, 4)).status, 422);
    assert.equal((await send("reviewer", "POST", review, { ...approval, decision: "changes_requested" }, 4)).status, 200);
    assert.equal((await send("custodian", "POST", endpoint + "/hold", { evidence: "Review hold" }, 5)).status, 200);
    assert.equal((await send("reviewer", "POST", review, { ...approval, decision: "changes_requested" }, 6)).status, 409);
    const audit = (await send("reader", "GET", "/api/history")).body.filter(e => e.id === endpoint.split("/").at(-1));
    assert.deepEqual(audit.map(e => e.action), ["save", "assessment_review", "save", "save", "assessment_review", "hold"]);
    const reloaded = openStore(config.database, config.storageKey, config.retentionDays);
    try { assert.equal(reloaded.history("tenant-a").filter(e => e.action === "assessment_review").length, 2); } finally { reloaded.close(); }
    const discussion = endpoint + "/discussion", comment = { assessmentId: "round", questionId: "security", text: "Please attach the access review." };
    assert.equal((await send("reviewer", "POST", discussion, comment, 6)).status, 409);
    assert.equal((await send("custodian", "POST", endpoint + "/release", { evidence: "Hold released" }, 6)).status, 200);
    assert.equal((await send("reader", "POST", discussion, comment, 7)).status, 403);
    assert.equal((await send("reviewer", "POST", discussion, { ...comment, actor: "someone else" }, 7)).status, 422);
    assert.equal((await send("reviewer", "POST", discussion, { ...comment, questionId: "unknown" }, 7)).status, 422);
    assert.equal((await send("reviewer", "POST", discussion, comment, 6)).status, 409);
    assert.equal((await send("other", "GET", discussion)).status, 404);
    assert.equal((await send("reviewer", "POST", discussion, comment, 7)).status, 200);
    const comments = (await send("reader", "GET", discussion)).body.comments;
    assert.equal(comments.length, 1); assert.equal(comments[0].actor, "reviewer"); assert.equal(comments[0].text, comment.text);
    assert.equal(comments[0].fingerprint, receipt.fingerprint); assert.ok(Number.isFinite(Date.parse(comments[0].at)));
    assert.equal((await send("editor", "GET", "/api/v1/identity")).body.actor, "editor");
    assert.equal((await send("editor", "GET", "/assessment/")).status, 200);
    assert.equal((await send("unknown", "GET", "/assessment/")).status, 403);
    assert.equal((await send("editor", "GET", "/assessment/../../shared/server.mjs")).status, 404);
  });
  await t.test("department and case grants restrict every API and revocation applies to active connections", async () => {
    const hr = randomUUID(), legal = randomUUID(), finance = randomUUID();
    const accessPath = join(dir,"staff.json");
    const operator = principals.find(p => p.actor === "editor");
    const policy = {principals:[{...operator,departments:["HR"],records:[legal]}],
      departments:[{tenant:"tenant-a",name:"HR",records:[hr]}]};
    async function publish(value) {
      await writeFile(accessPath+".new", JSON.stringify(value));
      await rename(accessPath+".new", accessPath);
    }
    await publish(policy);
    const serviceConfig = JSON.parse(await readFile(configPath,"utf8"));
    delete serviceConfig.principals;
    const file = join(dir,"scoped-config.json");
    await writeFile(file, JSON.stringify({...serviceConfig,accessFile:"staff.json"}));
    const scoped = sharedServer(configFromFile(file), validators);
    scoped.listen(0,"127.0.0.1"); await once(scoped,"listening");
    const scopedPort = scoped.address().port;
    const agent = new https.Agent({keepAlive:true,maxSockets:1});
    const call = (method,path,body,revision) => send("editor",method,path,body,revision,{},scopedPort,agent);
    const url = id => "/api/v1/records/"+id;
    try {
      // Interleave events and keep two records from different grants visible.
      assert.equal((await call("PUT",url(hr),data,0)).status,200);
      assert.equal((await send("editor","PUT",url(finance),data,0)).status,200);
      assert.equal((await call("PUT",url(legal),data,0)).status,200);
      for (const suffix of ["","/assessment-review","/discussion"]) {
        assert.equal((await call("GET",url(finance)+suffix)).status,404);
      }
      for (const suffix of ["","/assessment-review","/discussion","/hold","/release","/retain","/purge"]) {
        assert.equal((await call(suffix ? "POST":"PUT",url(finance)+suffix,data,1)).status,404);
      }
      for (const prefix of ["/api","/api/v1"]) {
        const listed = await call("GET",prefix+"/records");
        assert.deepEqual(listed.body.records.map(r=>r.id).sort(),[hr,legal].sort());
        const events = (await call("GET",prefix+"/history")).body;
        assert.deepEqual((events.events ?? events).map(e=>e.id),[hr,legal]);
      }
      for (const [collection,field] of [["records","records"],["history","events"]]) {
        const first = (await call("GET","/api/v1/"+collection+"?limit=1")).body;
        const last = (await call("GET","/api/v1/"+collection+"?limit=1&after="+first.nextCursor)).body;
        assert.deepEqual([...first[field],...last[field]].map(r=>r.id).sort(),[hr,legal].sort());
        assert.equal(last.nextCursor,null);
      }
      // Revoke after request authentication but before the client finishes its upload.
      const received = once(scoped,"request");
      const cert = await readFile(join(dir,"editor.pem")), tlsKey = await readFile(join(dir,"editor.key"));
      const pending = https.request({host:"127.0.0.1",port:scopedPort,ca,cert,key:tlsKey,agent,method:"PUT",path:url(hr),
        headers:{"X-Workspace-Client":"1","Content-Type":"application/json","If-Match":'"1"'}});
      const response = once(pending,"response");
      pending.write(" "); await received;
      await publish({principals:[]});
      pending.end(JSON.stringify(data));
      const [denied] = await response; denied.resume(); await once(denied,"end");
      assert.equal(denied.statusCode,403);
      const revoked = await call("GET","/api/v1/identity");
      assert.equal(revoked.status,403); assert.equal(revoked.reused,true);
      assert.equal((await send("editor","GET",url(hr))).body.revision,1);
      await publish({principals:[operator]});
      assert.deepEqual((await call("GET","/api/v1/records")).body.records,[]);
      assert.equal((await call("GET","/ops/metrics")).status,403);
      await publish({principals:[{...operator,monitoring:true,role:"reader"}]});
      assert.deepEqual((await call("GET","/ops/ready")).body,{ready:true});
      const metrics = await call("GET","/ops/metrics");
      assert.equal(metrics.status,200); assert.ok(Number.isFinite(metrics.body.requests));
      assert.equal(JSON.stringify(metrics.body).includes(hr),false);
      await publish({...policy,principals:[{...operator,departments:["absent"]}]});
      assert.equal((await call("GET",url(hr))).status,503);
      await publish(policy);
      assert.equal((await call("GET",url(hr))).status,200);
      assert.equal((await call("GET","/ops/ready")).status,403);
    } finally {
      agent.destroy();
      await new Promise(resolve => scoped.close(resolve));
    }
  });
  await new Promise(r => server.close(r)); live = false;
});
