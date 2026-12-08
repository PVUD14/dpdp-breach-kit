import {afterEach,expect,it,vi} from "vitest";
import {randomBytes,randomUUID} from "node:crypto";
import {openStore} from "../shared/store.mjs";
import {readAssessmentReview,writeAssessmentReview} from "../shared/assessment-review.mjs";
import * as core from "../src/index.ts";
import {reviewWorkspace} from "./assessmentFixtures.ts";

const custodian = {tenant:"demo",actor:"Owner",fingerprint:"first",role:"custodian"};
const other = {...custodian,actor:"Staff",fingerprint:"second"};
const reviewer = {...custodian,actor:"Reviewer",fingerprint:"third",role:"reviewer"};
let store;
afterEach(() => {store?.close();vi.useRealTimers();});

function fixture() {
  vi.useFakeTimers({toFake:["Date"]});vi.setSystemTime(new Date("2026-12-08T00:00:00Z"));
  store=openStore(":memory:",randomBytes(32),365);
  const id=randomUUID(), w=reviewWorkspace(), run=w.assessments[0];
  run.inventoryScope.mode="selected";
  w.inventory.push({...w.inventory[0],id:"unrelated",serviceId:"other",serviceName:"Other service"});
  w.assessments.push({...structuredClone(run),id:"another",title:"Another round"});
  const revision=()=>store.read("demo",id).revision;
  const read=(staff=reviewer)=>readAssessmentReview(store,staff,id,core);
  const save=(staff=other)=>store.write(staff,id,revision(),"save",w);
  const approve=(staff=reviewer,assessmentId=run.id)=>writeAssessmentReview(store,staff,id,revision(),{assessmentId,decision:"approve",note:"Inspected evidence"},core);
  expect(core.validatePrivacyWorkspace(w)).toBeNull();
  store.write(custodian,id,0,"save",w);
  return {id,w,run,revision,read,save,approve};
}

it("preserves unchanged scopes and reviewer separation across unrelated assessor uploads",()=>{
  const f=fixture();
  f.approve();
  const original=f.read().receipts[0];
  expect(original.current).toBe(true);
  f.w.assessments[1].title="Different round changed";
  f.w.inventory[1].ownerRole="Other department";
  f.save();
  const view=f.read(custodian);
  expect(view.receipts[0]).toEqual(original);
  expect(view.contentHash).not.toBe(original.contentHash);
  expect(view.assessments.map(a=>a.canReview)).toEqual([false,true]);
  expect(()=>f.approve(custodian)).toThrow(/differ/);
  expect(()=>f.approve({...custodian,fingerprint:"reissued"})).toThrow(/differ/);
  expect(()=>f.approve({...custodian,actor:"Renamed"})).toThrow(/differ/);
  f.approve(custodian,"another");
  expect(f.read().receipts.every(r=>r.current)).toBe(true);
});

it("invalidates changed scoped inventory and evidence even when an edit is reverted",()=>{
  const f=fixture();
  f.approve(); const first=f.read().receipts[0];
  f.w.inventory[0].retention="Revised policy"; f.save();
  expect(f.read().receipts[0].current).toBe(false);
  expect(()=>f.approve()).toThrow(/inventory changed/i);
  f.w.inventory[0].retention=f.run.inventoryScope.purposes[0].retention; f.save();
  expect(f.read().assessments[0].scopeHash).toBe(first.scopeHash);
  expect(f.read().receipts[0].current).toBe(false);
  f.approve(); const approved=f.read().receipts.at(-1);
  f.run.evidenceItems[0].sha256="b".repeat(64); f.save();
  expect(f.read().receipts.at(-1).current).toBe(false);
  expect(f.read().assessments[0].scopeHash).not.toBe(approved.scopeHash);
  f.approve(); vi.setSystemTime(new Date("2030-01-01T00:00:00Z"));
  expect(f.read().receipts.at(-1).current).toBe(false);
});

it("retains original whole-workspace rules for a stored pre-upgrade receipt",()=>{
  const f=fixture(), view=f.read();
  const legacy={assessmentId:f.run.id,decision:"approve",note:"Historic decision",contentHash:view.contentHash,reviewedRevision:f.revision()};
  store.write(reviewer,f.id,f.revision(),"assessment_review",{evidence:JSON.stringify(legacy)});
  expect(f.read().receipts[0]).toMatchObject({...legacy,current:true});
  f.save();
  expect(f.read().receipts[0]).toMatchObject({...legacy,current:false});
});
