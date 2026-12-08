import {afterEach,expect,it,vi} from "vitest";
import {randomBytes,randomUUID} from "node:crypto";
import {openStore} from "../shared/store.mjs";
import {noticeDeliveryApi} from "../shared/notice-delivery.mjs";
import * as core from "../src/index.ts";
import {baseIncident} from "./fixtures.ts";

const p={tenant:"demo",role:"custodian",actor:"Owner",fingerprint:"owner"};
const editor={...p,role:"editor",actor:"Dispatcher",fingerprint:"operator"};
const reviewer={...p,role:"reviewer",actor:"Reviewer",fingerprint:"reviewer"};
const at="2026-10-21T10:00:00.000Z";
const receipt={state:"confirmed",reference:"fixture-receipt",
  outcome:{targeted:10,delivered:8,failed:2,retries:3,firstSentAt:at,at}};
let store;
afterEach(()=>store?.close());

function fixture() {
  store=openStore(":memory:",randomBytes(32),10);
  const id=randomUUID();
  const notice={id:"people",kind:"people",version:"v1",language:"English",reviewer:"Wording reviewer",at,wording:"Fictional exercise wording"};
  const data={...baseIncident(),schemaVersion:2,response:{...core.emptyResponse(),noticeVersions:[notice,{...notice,id:"board",kind:"board_initial"}]}};
  const route={routeId:"affected",group:"Registered accounts",channel:"registered-email",language:"English",cohort:"reviewed",cohortVersion:"1",targeted:10,routeBinding:"route-1"};
  const provider={routes:()=>[route],apply:vi.fn(async(_job,{authorize})=>{authorize();return receipt;}),readback:vi.fn(async()=>receipt)};
  const api=noticeDeliveryApi(store,core,provider);
  store.write(p,id,0,"save",data);
  const incident=()=>store.read(p.tenant,id);
  const view=()=>api.view(editor,id);
  const op=(action,staff=editor,resolve=()=>staff)=>api.change(staff,id,incident().revision,action,resolve);
  const save=change=>{const row=incident();change(row.data);return store.write(editor,id,row.revision,"save",row.data);};
  const queue=async()=>{const result=await op({action:"queue",noticeId:"people",routeId:"affected"});return result.jobs.at(-1).key;};
  return {id,data,route,provider,view,op,save,queue,incident};
}

it("restricts dispatch to reviewed people, an explicit cohort and independent staff approval",async()=>{
  const f=fixture();expect(f.view().candidates.map(c=>c.noticeId)).toEqual(["people"]);
  for (const extra of [{noticeId:"board"},{routeId:"external"},{targeted:100}])
    await expect(f.op({action:"queue",noticeId:"people",routeId:"affected",...extra})).rejects.toThrow();
  const key=await f.queue();
  await expect(f.op({action:"approve",key},p)).rejects.toThrow(/independent/);
  await expect(f.op({action:"approve",key},{...editor,role:"reviewer"})).rejects.toThrow(/independent/);
  await f.op({action:"approve",key},reviewer);
  const sent=await f.op({action:"dispatch",key});
  expect(sent.jobs[0]).toMatchObject({state:"confirmed",reference:receipt.reference,outcome:receipt.outcome});
  expect(sent.candidates).toEqual([]);
  const data=f.incident().data;
  expect(core.validateIncident(data).ok).toBe(true);
  expect(data.response.dispatches[0]).toMatchObject({noticeId:"people",recipient:f.route.group,reference:receipt.reference});
  expect(data.response.deliveryGroups[0]).toMatchObject({targeted:10,delivered:8,failed:2,retries:3});
  expect(data.response.deliveryRevisions).toHaveLength(1);
  expect(data.response.initialBoardReference).toBeUndefined();
  await expect(f.op({action:"dispatch",key})).rejects.toThrow();
  expect(f.provider.apply).toHaveBeenCalledTimes(1);
});

it("halts stale, remapped, reverted wording, closed, practice and unknown-identity sends",async()=>{
  const f=fixture(),key=await f.queue();
  await f.op({action:"approve",key},reviewer);
  f.route.routeBinding="new";await expect(f.op({action:"dispatch",key})).rejects.toThrow(/changed/);
  f.route.routeBinding="route-1";
  f.save(data=>{data.response.noticeVersions[0].wording+=" edited";});
  f.save(data=>{data.response.noticeVersions[0].wording="Fictional exercise wording";});
  await expect(f.op({action:"dispatch",key})).rejects.toThrow(/changed/);
  await f.op({action:"cancel",key});await f.queue();
  await f.op({action:"approve",key},reviewer);
  const unknown=await f.op({action:"dispatch",key},editor,()=>null).catch(e=>e);
  expect(unknown.message).toMatch(/access changed/);
  expect(f.provider.apply).not.toHaveBeenCalled();
  f.save(data=>{data.response.practice={scenario:"test",step:1,startedAt:at};});
  expect(f.view().candidates).toEqual([]);
  f.save(data=>{data.response.practice=null;data.response.closureEvents=[{decision:"closed"}];});
  expect(f.view().candidates).toEqual([]);
});

it("recovers an uncertain handoff by receipt readback, preserving simultaneous incident edits",async()=>{
  const f=fixture(),key=await f.queue();await f.op({action:"approve",key},reviewer);
  f.provider.apply.mockImplementationOnce(async(_job,{authorize})=>{authorize();throw Error("Lost response");});
  expect((await f.op({action:"dispatch",key})).jobs[0].state).toBe("uncertain");
  await expect(f.op({action:"dispatch",key})).rejects.toThrow();
  expect(f.incident().data.response.dispatches).toBeUndefined();
  f.provider.readback.mockImplementationOnce(async()=>{
    f.save(data=>{data.description.location="Preserve simultaneous change";});return receipt;
  });
  expect((await f.op({action:"reconcile",key})).jobs[0].state).toBe("confirmed");
  expect(f.incident().data.description.location).toBe("Preserve simultaneous change");
  expect(f.incident().data.response.dispatches).toHaveLength(1);
  expect(f.provider.apply).toHaveBeenCalledTimes(1);
});

it("reserves the same group and frozen cohort across imported wording aliases",async()=>{
  const f=fixture();
  f.route.cohortBinding="first-provider-cohort";
  f.save(data=>data.response.noticeVersions.push({...data.response.noticeVersions[0],id:"people-copy"}));
  const alias={action:"queue",noticeId:"people-copy",routeId:"affected"};
  const original=await f.queue();
  expect(f.view().candidates).toEqual([]);
  await expect(f.op(alias)).rejects.toThrow(/reservation/);
  await f.op({action:"cancel",key:original});
  const queued=await f.op(alias), key=queued.jobs.find(j=>j.noticeId==="people-copy").key;
  await f.op({action:"approve",key},reviewer);
  f.provider.apply.mockResolvedValueOnce({state:"unknown"});
  expect((await f.op({action:"dispatch",key})).jobs.find(j=>j.key===key).state).toBe("uncertain");
  const oldGroup=f.route.group;
  f.route.group="Renamed recipient group";
  await expect(f.queue()).rejects.toThrow(/reservation/);
  f.route.group=oldGroup;
  await f.op({action:"reconcile",key});
  f.route.group="Renamed recipient group";
  await expect(f.queue()).rejects.toThrow(/reservation/);
  expect(f.provider.apply).toHaveBeenCalledTimes(1);
  f.route.cohortBinding="another-provider-cohort";
  expect(f.view().candidates.map(item=>item.noticeId)).toContain("people");
});
