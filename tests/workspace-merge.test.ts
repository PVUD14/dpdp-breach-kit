import { expect, it } from "vitest";
import { compareWorkspaces } from "../shared/workspace-merge";
import { SaveSession } from "../shared/save-session";
import { newAssessment } from "../src/privacy/assessment";
import { guidedResponse } from "../src/privacy/readiness";
import { emptyPrivacyWorkspace, type ProcessingPurpose, type PrivacyWorkspace } from "../src/privacy/model";

const base = emptyPrivacyWorkspace();
const row = (id:string):ProcessingPurpose => ({id,serviceId:id,serviceName:id,purpose:"Customer service",ownerRole:"Support",
  categories:[],processors:[],systems:[],destinations:[],retention:"",ground:"pending",groundReference:""});
const at = "2026-12-08", run = newAssessment("round",at);
it("combines independent purpose rows and preserves an overlapping local draft for manual reconciliation", () => {
  const start = {...base,inventory:[row("one"),row("two")]};
  const mine = structuredClone(start), theirs = structuredClone(start);
  mine.inventory[0]!.ownerRole="HR";
  theirs.inventory[1]!.ownerRole="Marketing";
  const good=compareWorkspaces(start,mine,theirs);
  expect(good.merged?.inventory.map(r=>r.ownerRole)).toEqual(["HR","Marketing"]);
  expect(good.changes.map(c=>c.side)).toEqual(["local","saved"]);
  theirs.inventory[0]!.ownerRole="Operations";
  const blocked=compareWorkspaces(start,mine,theirs);
  expect(blocked.merged).toBeNull(); expect(blocked.changes[0]?.side).toBe("conflict");
  expect(mine.inventory[0]!.ownerRole).toBe("HR");
});
it("combines distinct departmental questions and protects changes to context or an approval", () => {
  const start={...base,assessments:[run]}, a=guidedResponse(run,"security","gap","HR draft"), b=guidedResponse(run,"consent","gap","Marketing draft");
  const compare=(left:typeof run,right:typeof run)=>compareWorkspaces(start,{...base,assessments:[left]},{...base,assessments:[right]});
  const combined=compare(a,b);
  expect(combined.reason).toBe(""); expect(combined.merged?.assessments?.[0]?.answers.map(v=>v.questionId).sort()).toEqual(["consent","security"]);
  expect(compare(a,{...b,profile:{...b.profile,scope:"Changed"}}).merged).toBeNull();
  expect(compare(a,{...b,signoff:{reviewer:"Legal",date:at,note:"Signed"}}).reason).toContain("Signed");
  const checked = {...a,answers:a.answers.map(v=>({...v,reviewedOn:at}))};
  expect(compare(checked,b).reason).toContain("approved");
  const sameQ=guidedResponse(run,"security","gap","Other analyst");
  expect(compare(a,sameQ).reason).toContain("same question");
});
it("rejects an invalid combined workspace, including conflicting service metadata", () => {
  const result=compareWorkspaces(base,{...base,inventory:[{...row("a"),serviceId:"service"}]},{...base,inventory:[{...row("b"),serviceId:"service"}]});
  expect(result.merged).toBeNull(); expect(result.reason).toContain("same service name");
});
it("saves an explicit combination against the fetched revision and retains changes on another conflict", async () => {
  const versions:number[]=[], sent:PrivacyWorkspace[]=[];
  const session=new SaveSession("shared",1,base,async(_id,rev,data)=>{
    versions.push(rev); sent.push(data); throw Object.assign(Error("Concurrent edit"),{status:409});
  },()=>{});
  session.update({...base,inventory:[row("mine")]}); await session.flush();
  const theirs={...base,inventory:[row("saved")]};
  expect(session.compare(theirs).merged).not.toBeNull(); expect(versions).toEqual([1]);
  session.acceptComparison(theirs,2); await session.flush();
  expect(versions).toEqual([1,2]); expect(session.conflict).toBe(true);
  expect(sent[1]?.inventory.map(r=>r.id)).toEqual(["saved","mine"]); expect(session.data).toEqual(sent[1]);
});
it("retains intentional row ordering and blocks colliding new assessments or operational streams", () => {
  const start = {...base, inventory:[row("one"),row("two")]};
  const mine = {...start, inventory:[row("one"),row("inserted"),row("two")]};
  expect(compareWorkspaces(start,mine,start).merged?.inventory.map(r=>r.id)).toEqual(["one","inserted","two"]);
  const theirs = {...start, inventory:[row("one"),{...row("two"),ownerRole:"Changed"}]};
  expect(compareWorkspaces(start,mine,theirs).merged).toBeNull();
  const initial = {...base, assessments:[]};
  expect(compareWorkspaces(initial,{...base,assessments:[run]},{...base,assessments:[{...run,title:"Different round"}]}).reason).toContain("same ID");
  expect(compareWorkspaces(base,{...base,rightsCases:[]},{...base,erasureJobs:[]}).reason).toContain("operational");
});
