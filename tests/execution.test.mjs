import { afterEach, expect, it, vi } from "vitest";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openStore } from "../shared/store.mjs";
import { executionApi } from "../shared/execution.mjs";
import * as core from "../src/index.ts";
import { captureNoticeScope, recordConsent } from "../src/privacy/consent.ts";
import { bindErasureRequest } from "../src/privacy/retention.ts";
import { reviewPurpose, reviewWorkspace } from "./assessmentFixtures.ts";

const editor = {actor:"Dispatcher",fingerprint:"fixture-editor",tenant:"org",role:"editor"};
const reviewer = {actor:"Inspector",fingerprint:"fixture-reviewer",tenant:"org",role:"reviewer"};
const moment = "2026-12-08T12:00:00Z";
const cleanup = [];
afterEach(() => { while(cleanup.length) cleanup.pop()(); vi.useRealTimers(); });

function workspace() {
  const p = {...reviewPurpose,ground:"consent",processors:["Vendor"]};
  let w = {format:"dpdp-privacy-workspace",version:1,inventory:[p],
    consent:{notices:[{id:"notice",purposeId:p.id,version:"1",language:"en",wording:"Example",operator:"Privacy",at:moment,issuedScope:captureNoticeScope(p)}],events:[],deliveries:[]}};
  for (const action of ["grant","withdraw"]) w = recordConsent(w,{format:"dpdp-consent-request",id:action,subjectRef:"example",noticeId:"notice",action,at:moment},"Privacy","verified proof",moment);
  return w;
}
function fixture(w = workspace()) {
  vi.useFakeTimers({toFake:["Date"]}); vi.setSystemTime(new Date(moment));
  const dir = mkdtempSync(join(tmpdir(),"execution-")), key = randomBytes(32), path = join(dir,"workspace.db"), id = randomUUID();
  const adapters = {supports:vi.fn(job=>job.tenant === "org" && job.destination === "CRM"),readback:vi.fn(),
    apply:vi.fn(async (_j,{authorize}) => {authorize();return {state:"confirmed",reference:"provider-result"};})};
  let store = openStore(path,key,2), api = executionApi(store,core,adapters);
  cleanup.push(() => {store.close();rmSync(dir,{force:true,recursive:true});});
  expect(core.validatePrivacyWorkspace(w)).toBeNull();
  store.write(editor,id,0,"save",w);
  return {
    id,adapters,view:() => api.view(editor,id),get:() => store.read("org",id),
    save:value=>store.write(editor,id,store.read("org",id).revision,"save",value),
    op:(body,p=editor)=>api.change(p,id,store.read("org",id).revision,body,()=>p),
    restart(){store.close(); store=openStore(path,key,2); api=executionApi(store,core,adapters);},
  };
}
const command = c => ({action:"queue",kind:c.kind,sourceId:c.sourceId,purposeId:c.purposeId,destination:c.destination});
async function approve(f,c,input) {
  const view = await f.op({...command(c),...(input ? {input} : {})});
  const key = view.jobs.at(-1).key;
  await f.op({action:"approve",key},reviewer); return key;
}
it("persists the scoped instruction and verified receipt across restart and rejects duplicate sends", async () => {
  const f=fixture(), [c] = f.view().candidates;
  expect(c.subjectRef).toBe("example"); expect(f.view().candidates).toHaveLength(1);
  await expect(f.op({...command(c),subjectRef:"other"})).rejects.toMatchObject({status:422});
  await expect(f.op({...command(c),destination:"unmapped"})).rejects.toMatchObject({status:422});
  const queued = await f.op(command(c)), key=queued.jobs[0].key;
  await expect(f.op({action:"approve",key},{...reviewer,actor:" dispatcher "})).rejects.toMatchObject({status:403});
  await f.op({action:"approve",key},reviewer); f.restart();
  const done=await f.op({action:"dispatch",key});
  expect(done.jobs[0]).toMatchObject({state:"confirmed",reference:"provider-result"});
  expect(f.get().data.consent.deliveries).toHaveLength(1);
  expect(f.get().data.consent.deliveries[0]).toMatchObject({eventId:"withdraw",destination:"CRM",status:"confirmed"});
  await expect(f.op({action:"dispatch",key})).rejects.toMatchObject({status:409});
  expect(f.adapters.apply).toHaveBeenCalledTimes(1);
});
it("rechecks a changed decision and missing destination before dispatch", async () => {
  const f=fixture(), c=f.view().candidates[0], key=await approve(f,c);
  f.adapters.supports.mockReturnValue(false);
  await expect(f.op({action:"dispatch",key})).rejects.toMatchObject({status:409});
  f.adapters.supports.mockReturnValue(true);
  f.save(recordConsent(f.get().data,{format:"dpdp-consent-request",id:"new",subjectRef:"example",noticeId:"notice",action:"grant",at:moment},"Privacy","verified proof",moment));
  await expect(f.op({action:"dispatch",key})).rejects.toMatchObject({status:409});
  expect(f.adapters.apply).not.toHaveBeenCalled();
  expect((await f.op({action:"cancel",key})).jobs[0].state).toBe("cancelled");
});
it("recovers a lost acknowledgement without repeating the external mutation", async () => {
  const f=fixture(), key=await approve(f,f.view().candidates[0]);
  f.adapters.apply.mockImplementation(async (_j,{authorize}) => {authorize("provider-checkpoint");throw Error("connection lost");});
  const result=await f.op({action:"dispatch",key});
  expect(result.jobs[0]).toMatchObject({state:"uncertain",reference:"provider-checkpoint"});
  await expect(f.op({action:"dispatch",key})).rejects.toMatchObject({status:409});
  f.restart();
  f.adapters.readback.mockImplementation(async j => ({state:"confirmed",reference:j.reference}));
  expect((await f.op({action:"reconcile",key})).jobs[0].state).toBe("confirmed");
  expect(f.adapters.apply).toHaveBeenCalledTimes(1);
});
function erasure() {
  const w=reviewWorkspace(), p=w.inventory[0];
  const request={format:"dpdp-rights-request/1",kind:"erasure",id:"case",service:p.serviceId,subjectRef:"example",createdAt:moment,nomineeRef:"",details:"Exercise"};
  const c={request,receivedAt:moment,targetDays:null,events:[{stage:"assigned",role:"Staff",at:moment,evidence:"",response:""},{stage:"verified",role:"Staff",at:moment,evidence:"verified",response:""}]};
  const task={id:"erase",purposeId:p.id,requestId:request.id,scopeRef:request.subjectRef,rule:"policy",createdAt:moment,dueAt:moment,owner:"Staff",targets:["System: CRM"],events:[],
    binding:bindErasureRequest(c,p,request.subjectRef,"Staff","test",moment)};
  w.rightsCases=[c];w.erasureJobs=[task];
  const record=w.assessments[0].records.find(r=>r.kind === "retention");record.reference=task.id;
  Object.assign(record.values,{rule6:"not_applicable",rule8:"not_applicable",eraseAt:moment});
  return w;
}
it("an applicable current retention decision and verified request permit an erasure confirmation", async () => {
  const w=erasure(), f=fixture(w), candidate=f.view().candidates.find(c=>c.kind === "erase");
  expect(candidate).toBeDefined();const key=await approve(f,candidate);
  expect((await f.op({action:"dispatch",key})).jobs[0].state).toBe("confirmed");
  expect(f.get().data.erasureJobs[0].events.map(e=>e.kind)).toEqual(["sent","confirmed"]);
});
it("a hold recorded after queueing stops erasure; a later minimum and missing verified binding stop queueing", async () => {
  const w=erasure(), f=fixture(w),key=await approve(f,f.view().candidates[0]);
  const hold={kind:"hold",at:moment,target:"",role:"Custodian",reference:"hold"};
  w.erasureJobs[0].events.push(hold);f.save(w);
  await expect(f.op({action:"dispatch",key})).rejects.toMatchObject({status:409});
  w.erasureJobs[0].events=[];w.assessments[0].records.find(r=>r.kind === "retention").values.otherLawUntil="2028-06-01T00:00:00Z";
  f.save(w);await expect(f.op({action:"dispatch",key})).rejects.toMatchObject({status:409});
  delete w.erasureJobs[0].binding;f.save(w);expect(f.view().candidates).toEqual([]);
  expect(f.adapters.apply).not.toHaveBeenCalled();
});
it("correction uses a verified request and independently approved structured replacement", async () => {
  const w=erasure();w.erasureJobs=[];w.rightsCases[0].request.kind="correction";
  const f=fixture(w),candidate=f.view().candidates[0];
  await expect(f.op({...command(candidate),input:{other:"value"}})).rejects.toMatchObject({status:422});
  const key=await approve(f,candidate,{name:"Fictional update"});
  expect((await f.op({action:"dispatch",key})).jobs[0].state).toBe("confirmed");
  expect(f.adapters.apply.mock.calls[0][0].input).toEqual({name:"Fictional update"});
});
