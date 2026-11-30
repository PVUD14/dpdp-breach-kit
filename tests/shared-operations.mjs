import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID, createHash, X509Certificate } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm, writeFile, readFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import https from "node:https";
import { build } from "vite";
import { sharedServer, configFromFile } from "../shared/server.mjs";
import { archive } from "../shared/backup.mjs";

test("mTLS roles, tenant isolation, revision races, holds, encryption and disaster recovery", async t => {
  const dir = await mkdtemp(join(tmpdir(),"dpdp-shared-"));
  t.after(async () => { await rm(dir,{recursive:true,force:true}); });
  const bundle = join(dir,"build");
  await build({ configFile:false,publicDir:false,logLevel:"error",build:{outDir:bundle,lib:{entry:resolve("src/index.ts"),formats:["es"],fileName:()=>"core.mjs"}} });
  const validators = await import(pathToFileURL(join(bundle,"core.mjs")).href);
  const openssl = args => execFileSync("openssl",args,{cwd:dir,stdio:"ignore"});
  openssl(["req","-x509","-newkey","rsa:2048","-nodes","-days","2","-subj","/CN=Fixture CA","-keyout","ca.key","-out","ca.pem"]);
  for (const [id,usage] of [["server","serverAuth"],["editor","clientAuth"],["reader","clientAuth"],["other","clientAuth"],["custodian","clientAuth"],["unknown","clientAuth"]]) {
    openssl(["req","-new","-newkey","rsa:2048","-nodes","-subj","/CN="+id,"-keyout",id+".key","-out",id+".csr"]);
    await writeFile(join(dir,"extensions"),"basicConstraints=CA:FALSE\nextendedKeyUsage="+usage+"\nsubjectAltName=DNS:localhost,IP:127.0.0.1\n");
    openssl(["x509","-req","-in",id+".csr","-CA","ca.pem","-CAkey","ca.key","-CAcreateserial","-days","2","-extfile","extensions","-out",id+".pem"]);
  }
  const key = randomBytes(32), archiveKey = randomBytes(32);
  await writeFile(join(dir,"storage.hex"),key.toString("hex"));
  const principals = [];
  for (const id of ["editor","reader","custodian","other"]) {
    const fp = new X509Certificate(await readFile(join(dir,id+".pem"))).fingerprint256;
    principals.push({fingerprint:fp,actor:id,role:id === "other" ? "editor" : id,tenant:id === "other" ? "tenant-b" : "tenant-a"});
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
  async function send(id,method,path,body,revision,extra={},requestPort=port) {
    const auth = id ? {cert:await readFile(join(dir,id+".pem")),key:await readFile(join(dir,id+".key"))} : {};
    return new Promise((accept,reject) => {
      const req = https.request({host:"127.0.0.1",port:requestPort,method,path,...auth,ca,agent:false,
        headers:{"X-Workspace-Client":"1","Content-Type":"application/json",...(revision === undefined ? {} : {"If-Match":'"'+revision+'"'}),...extra}},
      res => { const chunks=[]; res.on("data",chunk => chunks.push(chunk)); res.on("end",() => {
        const text = Buffer.concat(chunks).toString(); accept({status:res.statusCode,body:res.headers["content-type"]?.includes("application/json") ? JSON.parse(text):text});
      }); }); req.on("error",reject); req.end(body === undefined ? undefined : JSON.stringify(body));
    });
  }
  const path = "/api/records/" + randomUUID();
  const data = {format:"dpdp-privacy-workspace",version:1,inventory:[]};
  await assert.rejects(send(null,"GET","/api/records"));
  assert.equal((await send("unknown","GET","/api/records")).status,403);
  assert.equal((await send("reader","GET","/")).status,200);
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
  await new Promise(r => server.close(r)); live = false;
});
