import assert from "node:assert/strict";
import {createHash, randomBytes, randomUUID} from "node:crypto";
import {once} from "node:events";
import http from "node:http";
import {sharedServer} from "../shared/server.mjs";

export async function checkNoticeService(config, core, send, baseIncident) {
  const id = randomUUID(), path = "/api/v1/records/" + id, delivery = path + "/notice-delivery";
  const token = randomBytes(20).toString("hex"), tokenEnv = "DPDP_NOTICE_LOCAL_TEST_TOKEN";
  const wording = "Fictional message for the affected group.";
  const reviewAt = new Date(Date.now() - 1000).toISOString();
  const notice = {kind:"people",id:"people",version:"1",language:"English",at:reviewAt,reviewer:"Privacy reviewer",wording};
  const incident = {...baseIncident,schemaVersion:2,response:{...core.emptyResponse(),noticeVersions:[
    notice,{...notice,id:"board",kind:"board_initial"},
  ]}};
  const calls = [];
  let requestBody, ready = false;
  const transport = http.createServer(async (req,res) => {
    res.setHeader("Content-Type","application/json");
    if (req.headers.authorization !== "Bearer " + token) { res.writeHead(401); res.end("{}"); return; }
    if (!/^\/deliveries\/[a-f0-9]{64}$/.test(req.url)) { res.writeHead(404); res.end("{}"); return; }
    calls.push(req.method);
    if (req.method === "PUT") {
      const chunks = []; for await (const chunk of req) chunks.push(chunk);
      requestBody = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      res.writeHead(202); res.end("{}"); return;
    }
    if (!ready) { res.end(JSON.stringify({state:"pending"})); return; }
    const {wording: _wording,...scope} = requestBody;
    const at = new Date().toISOString();
    res.end(JSON.stringify({...scope,state:"complete",reference:"local-delivery-receipt",
      outcome:{targeted:4,delivered:3,failed:1,retries:1,firstSentAt:at,at}}));
  });
  const close = async s => { if (s?.listening) {s.closeAllConnections(); await new Promise(done => s.close(done));} };
  const original = process.env[tokenEnv];
  let server;
  try {
    process.env[tokenEnv] = token;
    transport.listen(0,"127.0.0.1"); await once(transport,"listening");
    const route = {tenant:"tenant-a",recordId:id,routeId:"registered",group:"Fictional group",channel:"registered-email",
      language:"English",cohort:"fixture-cohort",cohortVersion:"3",targeted:4,baseUrl:"http://127.0.0.1:"+transport.address().port,tokenEnv};
    async function start() {
      server = sharedServer({...config,noticeDelivery:{routes:[route]}},core);
      server.listen(0,"127.0.0.1"); await once(server,"listening");
    }
    await start();
    const call = (actor, method, url, body, rev) => send(actor,method,url,body,rev,{},server.address().port);
    const change = (actor,body,revision) => call(actor,"POST",delivery,body,revision);
    assert.equal((await call("editor","PUT",path,incident,0)).status,200);
    assert.equal((await call("other","GET",delivery)).status,404);
    const listing = await call("editor","GET",delivery);
    assert.equal(listing.status,200);
    assert.deepEqual(listing.body.candidates.map(c => c.noticeId),["people"]);
    assert.equal((await change("editor",{action:"queue",noticeId:"board",routeId:"registered"},1)).status,422);
    const queued = await change("editor",{action:"queue",noticeId:"people",routeId:"registered"},1);
    assert.equal(queued.status,200);
    const key = queued.body.jobs[0].key;
    assert.equal((await change("reader",{action:"approve",key},queued.body.revision)).status,403);
    assert.equal((await change("sameactor",{action:"approve",key},queued.body.revision)).status,403);
    const approved = await change("reviewer",{action:"approve",key},queued.body.revision);
    assert.equal(approved.status,200); assert.deepEqual(calls,[]);
    const pending = await change("editor",{action:"dispatch",key},approved.body.revision);
    assert.equal(pending.status,200); assert.equal(pending.body.jobs[0].state,"uncertain");
    assert.equal((await change("editor",{action:"dispatch",key},pending.body.revision)).status,409);
    assert.deepEqual(calls,["PUT","GET"]);
    assert.deepEqual(requestBody,{key,cohort:route.cohort,cohortVersion:"3",targeted:4,noticeId:notice.id,version:"1",language:"English",
      wordingHash:createHash("sha256").update(wording).digest("hex"),wording});
    await close(server); ready = true; await start();
    const current = await call("editor","GET",delivery);
    assert.equal(current.body.jobs[0].state,"uncertain");
    const confirmed = await change("editor",{action:"reconcile",key},current.body.revision);
    assert.equal(confirmed.status,200); assert.equal(confirmed.body.jobs[0].state,"confirmed");
    assert.deepEqual(calls,["PUT","GET","GET"]);
    assert.equal((await change("editor",{action:"reconcile",key},confirmed.body.revision)).status,409);
    const saved = (await call("editor","GET",path)).body.data;
    assert.equal(core.validateIncident(saved).ok,true);
    assert.deepEqual(saved.response.dispatches.map(d=>[d.noticeId,d.recipient,d.reference]),[["people",route.group,"local-delivery-receipt"]]);
    assert.deepEqual(saved.response.deliveryGroups.map(g=>[g.targeted,g.delivered,g.failed,g.retries]),[[4,3,1,1]]);
    assert.equal(saved.response.deliveryRevisions.length,1);
  } finally {
    await close(server); await close(transport);
    if (original === undefined) delete process.env[tokenEnv]; else process.env[tokenEnv] = original;
  }
}
