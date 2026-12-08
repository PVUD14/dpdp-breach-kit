import { it, expect } from "vitest";
import { once } from "node:events";
import { request } from "node:https";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomBytes, randomUUID, X509Certificate } from "node:crypto";
import * as core from "../src/index.ts";
import { portalConfig, personServer } from "../portal/server.mjs";
import { sharedServer } from "../shared/server.mjs";
import { parseAccess } from "../shared/access.mjs";

it("isolates a hosted person's notices, consent, requests, private replies and reviewed delegation across real TLS services", async () => {
  const dir = mkdtempSync(join(tmpdir(),"dpdp-portal-")), servers = [];
  const file = (name, data) => writeFileSync(join(dir,name),data);
  const read = name => readFileSync(join(dir,name));
  const openssl = (...args) => execFileSync("openssl",args,{cwd:dir,stdio:"ignore"});
  const identity = id => ({cert:read(id+".pem"),key:read(id+".key")});
  async function start(server) {
    servers.push(server); server.listen(0,"127.0.0.1"); await once(server,"listening"); return server.address().port;
  }
  try {
    openssl("req","-x509","-newkey","ec","-pkeyopt","ec_paramgen_curve:P-256","-nodes","-days","1","-subj","/CN=PortalFixtureCA","-keyout","ca.key","-out","ca.pem");
    const fps = {};
    for (const id of ["server","staff","gateway","alice","bob","edge"]) {
      openssl("req","-new","-newkey","ec","-pkeyopt","ec_paramgen_curve:P-256","-nodes","-subj","/CN="+id,"-keyout",id+".key","-out",id+".csr");
      file("ext","basicConstraints=CA:FALSE\nextendedKeyUsage="+(id === "server" ? "serverAuth" : "clientAuth")+"\nsubjectAltName=IP:127.0.0.1\n");
      openssl("x509","-req","-in",id+".csr","-CA","ca.pem","-CAkey","ca.key","-CAcreateserial","-days","1","-extfile","ext","-out",id+".pem");
      fps[id] = new X509Certificate(read(id+".pem")).fingerprint256;
    }
    async function call(port,id,method,path,body,headers={}) {
      return new Promise((accept,reject) => {
        const req = request({hostname:"127.0.0.1",port,method,path,ca:read("ca.pem"),...identity(id),agent:false,
          headers:{"Content-Type":"application/json","X-Portal-Client":"1","X-Workspace-Client":"1",...headers}},res => {
          res.setEncoding("utf8"); let chunks=""; res.on("data",c => {chunks+=c;});
          res.on("end",() => accept({status:res.statusCode,data:res.headers["content-type"]?.includes("json") ? JSON.parse(chunks) : chunks}));
        }); req.on("error",reject); req.end(body ? JSON.stringify(body) : undefined);
      });
    }
    const id = randomUUID(), path = "/api/v1/records/"+id;
    const principals = parseAccess({principals:["staff","gateway"].map(actor => ({actor,role:"editor",tenant:"pilot",records:[id],fingerprint:fps[actor]}))});
    const staff = await start(sharedServer({...identity("server"),ca:read("ca.pem"),database:join(dir,"test.sqlite"),storageKey:randomBytes(32),
      maxRecordBytes:1_000_000,retentionDays:7,principals},core));
    const p = {id:"marketing",serviceId:"shop",serviceName:"Shop",purpose:"Offers",ground:"consent",groundReference:"",categories:["account reference"],
      systems:["CRM"],processors:["Processor"],destinations:[],retention:"",ownerRole:"Privacy"};
    const scope = {serviceId:p.serviceId,serviceName:p.serviceName,purpose:p.purpose,categories:p.categories};
    const notice = {id:"notice-v1",purposeId:p.id,version:"1",language:"English",wording:"Receive offers.",operator:"staff-private-name",at:"2025-04-05T09:10:00Z",issuedScope:scope};
    const original = {format:"dpdp-privacy-workspace",version:1,inventory:[p,{...p,id:"billing",purpose:"Invoice"}],
      consent:{notices:[notice,{...notice,id:"notice-bill",purposeId:"billing",issuedScope:{...scope,purpose:"Invoice"}}],events:[],deliveries:[]}};
    const hidden = {...p,id:"restricted",serviceId:"hidden",serviceName:"Private service"};
    original.inventory.push(hidden);
    original.consent.notices.push({...notice,id:"other-notice",purposeId:hidden.id,issuedScope:{...scope,serviceId:"hidden",serviceName:"Private service"}});
    original.consent.events.push({format:"dpdp-consent-request",id:randomUUID(),subjectRef:"alice",noticeId:"other-notice",action:"grant",at:notice.at,
      recordedAt:notice.at,operator:"staff",evidence:"separate service",destinations:[]});
    original.rightsCases=[{request:{format:"dpdp-rights-request/1",id:randomUUID(),kind:"access",service:"hidden",subjectRef:"alice",details:"Secret case",nomineeRef:"",createdAt:notice.at},
      receivedAt:notice.at,targetDays:null,events:[]}];
    expect((await call(staff,"staff","PUT",path,original,{"If-Match":'"0"'})).status).toBe(200);
    const policy = {identities:["alice","bob"].map(subject=>({fingerprint:fps[subject],subject})),proxyFingerprints:[fps.edge],delegations:[]};
    file("policy.json",JSON.stringify(policy));
    const config={tlsCert:"server.pem",tlsKey:"server.key",clientCA:"ca.pem",policyFile:"policy.json",serviceIds:["shop"],grievanceDays:30,
      workspaceOrigin:"https://127.0.0.1:"+staff,workspaceId:id,workspaceCert:"gateway.pem",workspaceKey:"gateway.key",workspaceCA:"ca.pem"};
    file("config.json",JSON.stringify(config));
    const port=await start(personServer(portalConfig(join(dir,"config.json")),core));
    const session = (person,query="",headers={}) => call(port,person,"GET","/api/portal/session"+query,undefined,headers);
    const post=(person,kind,body,query="")=>call(port,person,"POST","/api/portal/"+kind+query,body);
    expect((await call(port,"alice","GET","/")).data).toContain("<html");
    expect((await session("staff")).status).toBe(403);
    expect((await session("alice","",{"X-Portal-Subject":"bob"})).status).toBe(403);
    expect((await session("edge")).status).toBe(403);
    expect((await session("edge","",{"X-Portal-Subject":"alice"})).data.subject).toBe("alice");
    expect((await session("alice","?for=bob")).status).toBe(403);
    expect((await call(port,"alice","GET",path)).status).toBe(404);
    const first=await session("alice"); expect(first.data.notices).toHaveLength(2);
    expect(first.data.cases).toEqual([]); expect(first.data.choices).toEqual([]);
    expect((await post("alice","consent",{id:randomUUID(),action:"withdraw",noticeId:"other-notice"})).status).toBe(422);
    expect(JSON.stringify(first.data)).not.toContain("staff-private-name");
    const grant={id:randomUUID(),noticeId:notice.id,action:"grant"};
    expect((await post("alice","consent",grant)).status).toBe(200);
    expect((await post("alice","consent",grant)).status).toBe(200);
    expect((await post("alice","consent",{...grant,id:randomUUID(),noticeId:"notice-bill"})).status).toBe(200);
    const withdrawal={...grant,id:randomUUID(),action:"withdraw"};
    expect((await post("alice","consent",withdrawal)).status).toBe(200);
    expect((await session("alice")).data.choices.map(c=>[c.purposeId,c.action])).toEqual([["marketing","withdraw"],["billing","grant"]]);
    const rights={id:randomUUID(),kind:"grievance",service:"shop",details:"Review my preference",nomineeRef:""};
    expect((await post("alice","rights",{...rights,subjectRef:"bob"})).status).toBe(422);
    expect((await post("alice","rights",rights)).data).toEqual({id:rights.id,status:"received"});
    expect((await post("alice","rights",rights)).status).toBe(200);
    expect((await session("bob")).data.cases).toEqual([]);
    const saved = (await call(staff,"staff","GET",path)).data, c = saved.data.rightsCases.find(c => c.request.id === rights.id);
    expect(c.targetDays).toBe(30); expect(c.portalSubmission.actor).toBe("alice"); expect(saved.data.consent.events).toHaveLength(4);
    const at=new Date().toISOString();
    c.events=["assigned","verified","responded"].map(stage=>({stage,at,role:"staff role",evidence:"private-evidence",response:stage === "responded" ? "Your private reply" : "",...(stage === "responded" ? {businessContact:"privacy desk"} : {})}));
    expect((await call(staff,"staff","PUT",path,saved.data,{"If-Match":'"'+saved.revision+'"'})).status).toBe(200);
    const privateView = await session("alice");
    expect(privateView.data.cases[0].reply.response).toBe("Your private reply");
    expect(JSON.stringify(privateView.data)).not.toContain("private-evidence");
    policy.delegations=[{actor:"bob",subject:"alice",role:"guardian",rights:true,consent:false,reference:"approved-record",
      begins:new Date(Date.now()-60_000).toISOString(),expires:new Date(Date.now()+60_000).toISOString()}];
    file("policy.json",JSON.stringify(policy));
    const via = await session("bob","?for=alice"); expect(via.data.cases[0].reply.businessContact).toBe("privacy desk"); expect(via.data.choices).toEqual([]);
    expect((await post("bob","consent",{...grant,id:randomUUID()},"?for=alice")).status).toBe(403);
    const delegated = {...rights,id:randomUUID(),kind:"access"};
    expect((await post("bob","rights",delegated,"?for=alice")).status).toBe(200);
    expect((await call(staff,"staff","GET",path)).data.data.rightsCases.at(-1).portalSubmission).toEqual({actor:"bob",role:"guardian",authority:"approved-record"});
    policy.delegations=[]; file("policy.json",JSON.stringify(policy)); expect((await session("bob","?for=alice")).status).toBe(403);
  } finally {
    for (const server of servers.reverse()) await new Promise(resolve=>{server.close(resolve);server.closeAllConnections();});
    rmSync(dir,{recursive:true,force:true});
  }
},45_000);
