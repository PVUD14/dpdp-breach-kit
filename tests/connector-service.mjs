import http from "node:http";
import assert from "node:assert/strict";
import { once } from "node:events";
import { randomBytes,randomUUID,X509Certificate } from "node:crypto";
import { writeFile,readFile } from "node:fs/promises";
import { join } from "node:path";
import { sharedServer } from "../shared/server.mjs";
import { portalConfig,personServer } from "../portal/server.mjs";
import { drain } from "../ops/drain-execution.mjs";

export async function checkConnectorService(config,core,send,dir) {
  const tenant="tenant-a", subject="synthetic-subject", id=randomUUID(), subscriberId=randomUUID(), destination="Pilot mailing";
  let opted=true, sends=0;
  const provider=http.createServer(async(req,res)=>{
    res.setHeader("content-type","application/json");
    let body="";for await(const chunk of req)body+=chunk;
    if(req.method==="GET" && req.url==="/api/subscribers/42"){res.end(JSON.stringify({data:{id:42,uuid:subscriberId,lists:[
      {id:7,subscription_status:opted?"confirmed":"unsubscribed"},{id:9,subscription_status:"confirmed"}]}}));return;}
    if(req.method==="PUT" && req.url==="/api/subscribers/lists"){
      const mutation=JSON.parse(body);
      if(mutation.action==="unsubscribe" && JSON.stringify(mutation.ids)==="[42]" && JSON.stringify(mutation.target_list_ids)==="[7]"){
        opted=false;sends++;res.end("{}");return;
      }
    }
    res.writeHead(422);res.end("{}");
  });
  provider.listen(0,"127.0.0.1");await once(provider,"listening");
  process.env.DPDP_FIXTURE_API_USER="fixture";process.env.DPDP_FIXTURE_API_TOKEN=randomBytes(24).toString("hex");
  const providers={destinations:[{tenant,workspaceId:id,destination,type:"listmonk",baseUrl:"http://127.0.0.1:"+provider.address().port,
    usernameEnv:"DPDP_FIXTURE_API_USER",tokenEnv:"DPDP_FIXTURE_API_TOKEN",purposes:{marketing:{listId:7}},subjects:{[subject]:{id:42,uuid:subscriberId}}}]};
  const server=sharedServer({...config,providers},core);
  let person;
  try {
    server.listen(0,"127.0.0.1");await once(server,"listening");const port=server.address().port;
    const purpose={id:"marketing",serviceId:"service",serviceName:"Shop",purpose:"Marketing updates",ground:"consent",groundReference:"scope",categories:["contact"],ownerRole:"CRM",systems:[destination],processors:[],destinations:[],retention:"policy"};
    const at=new Date().toISOString();
    const w={format:"dpdp-privacy-workspace",version:1,inventory:[purpose],consent:{notices:[
      {id:"published",purposeId:purpose.id,issuedScope:{serviceId:"service",serviceName:"Shop",purpose:purpose.purpose,categories:["contact"]},version:"v1",language:"en",wording:"Fictional notice",operator:"Operator",at}],events:[],deliveries:[]}};
    const record="/api/v1/records/"+id,path=record+"/execution";
    const call=(who,method,url,body,revision)=>send(who,method,url,body,revision,{},port);
    assert.equal((await call("editor","PUT",record,w,0)).status,200);
    const fingerprint=new X509Certificate(await readFile(join(dir,"unknown.pem"))).fingerprint256;
    await writeFile(join(dir,"pilot-portal-policy.json"),JSON.stringify({identities:[{fingerprint,subject}],proxyFingerprints:[],delegations:[]}));
    const portalPath=join(dir,"pilot-portal.json");
    await writeFile(portalPath,JSON.stringify({tlsCert:"server.pem",tlsKey:"server.key",clientCA:"ca.pem",policyFile:"pilot-portal-policy.json",serviceIds:["service"],grievanceDays:30,
      workspaceOrigin:"https://127.0.0.1:"+port,workspaceId:id,workspaceCert:"editor.pem",workspaceKey:"editor.key",workspaceCA:"ca.pem"}));
    person=personServer(portalConfig(portalPath),core);
    person.listen(0,"127.0.0.1");await once(person,"listening");
    const personCall=(method,route,body)=>send("unknown",method,"/api/portal/"+route,body,undefined,{"X-Portal-Client":"1"},person.address().port);
    for(const action of ["grant","withdraw"]) assert.equal((await personCall("POST","consent",{id:randomUUID(),action,noticeId:"published"})).status,200);
    assert.equal((await personCall("GET","session")).body.choices[0].delivery,"pending");
    const listing=(await call("editor","GET",path)).body;
    assert.equal(listing.candidates.length,1);const [candidate]=listing.candidates;
    const queued=await call("editor","POST",path,{action:"queue",kind:"withdraw",sourceId:candidate.sourceId,purposeId:"marketing",destination},listing.revision);
    assert.equal(queued.status,200);const job=queued.body.jobs[0];
    const approved=await call("reviewer","POST",path,{action:"approve",key:job.key},queued.body.revision);
    assert.equal(approved.status,200);
    const worker=join(dir,"worker.json");
    await writeFile(worker,JSON.stringify({origin:"https://127.0.0.1:"+port,cert:"editor.pem",key:"editor.key",ca:"ca.pem",workspaces:[id]}));
    assert.deepEqual(await drain(worker),{confirmed:1,pending:0,conflicts:0});
    assert.deepEqual(await drain(worker),{confirmed:0,pending:0,conflicts:0});
    assert.equal(sends,1);assert.equal(opted,false);
    assert.equal((await personCall("GET","session")).body.choices[0].delivery,"confirmed");
    assert.equal((await call("other","GET",path)).status,404);
  } finally {
    if(person){person.closeAllConnections();await new Promise(r=>person.close(r));}
    server.closeAllConnections();await new Promise(r=>server.close(r));
    provider.closeAllConnections();await new Promise(r=>provider.close(r));
    delete process.env.DPDP_FIXTURE_API_USER;delete process.env.DPDP_FIXTURE_API_TOKEN;
  }
}
