import type { RightsCase } from "../src/privacy/rights";
import { expect, it } from "vitest";
import { emptyPrivacyWorkspace, parsePrivacyWorkspace, validatePrivacyWorkspace, type ProcessingPurpose } from "../src/privacy/model";
import { bindErasureRequest, activeHold, erasureStatus, erasureTargets, type ErasureJob, type ErasureEvent } from "../src/privacy/retention";

const purpose: ProcessingPurpose = { id:"p", serviceId:"s", serviceName:"Service", purpose:"Billing", ground:"consent", groundReference:"",
  categories:["address"], ownerRole:"Billing", systems:["Ledger"], processors:["Provider"], destinations:[], retention:"End of purpose" };
const at = "2026-11-30T10:00:00Z";
function job(): ErasureJob {
  return { id:"e", purposeId:"p", requestId:"", scopeRef:"batch-1", rule:"Reviewed end of purpose", owner:"Records",
    dueAt:at, createdAt:at, targets:erasureTargets(purpose), events:[] };
}
const event = (kind: ErasureEvent["kind"], target: string): ErasureEvent => ({kind,target,role:"Officer",reference:"Ticket-1",at});
const work = (item: ErasureJob) => ({...emptyPrivacyWorkspace(),inventory:[purpose],erasureJobs:[item]});

it("blocks dispatch while held, tracks partial failures and requires evidence for each confirmation", () => {
  const item = job(), [a,b] = item.targets as [string,string];
  item.events.push(event("hold","")); expect(activeHold(item)).toBe(true);
  item.events.push(event("sent",a)); expect(validatePrivacyWorkspace(work(item))).toBeTruthy(); item.events.pop();
  item.events.push(event("release",""), event("sent",a),event("confirmed",a),event("sent",b),event("failed",b));
  expect(erasureStatus(item)).toContain("Partially confirmed · 1/2");
  expect(validatePrivacyWorkspace(work(item))).toBeNull();
  item.events.push(event("sent",b),event("confirmed",b));
  expect(erasureStatus(item)).toContain("Complete · 2/2");
  expect(parsePrivacyWorkspace(JSON.stringify(work(item))).erasureJobs?.[0]).toEqual(item);
  item.events.at(-1)!.reference = ""; expect(validatePrivacyWorkspace(work(item))).toBeTruthy();
});

it("validates purpose and verified request references and retains old imports", () => {
  expect(parsePrivacyWorkspace(JSON.stringify(emptyPrivacyWorkspace())).erasureJobs).toBeUndefined();
  const item = job(); item.requestId = "unverified"; expect(validatePrivacyWorkspace(work(item))).toContain("verified erasure");
  item.requestId = ""; item.purposeId = "missing"; expect(validatePrivacyWorkspace(work(item))).toContain("known processing purpose");
});

it("binds a verified erasure request to the exact subject and matching service, preserving old jobs for reconciliation", () => {
  const caseFile: RightsCase = { request: {format:"dpdp-rights-request/1",id:"req",kind:"erasure",subjectRef:"alice",service:"Service",
    details:"",nomineeRef:"",createdAt:at}, receivedAt:at, targetDays:null, events:[
      {stage:"assigned",role:"Intake",evidence:"",response:"",at}, {stage:"verified",role:"Officer",evidence:"Verified",response:"",at}] };
  expect(() => bindErasureRequest(caseFile,purpose,"bob","Officer","Ticket",at)).toThrow("match");
  expect(() => bindErasureRequest(caseFile,{...purpose,serviceId:"other",serviceName:"Other"},"alice","Officer","Ticket",at)).toThrow("match");
  const item = { ...job(),requestId:"req",scopeRef:"alice" };
  const historical = { ...work(item),rightsCases:[caseFile] };
  expect(parsePrivacyWorkspace(JSON.stringify(historical)).erasureJobs?.[0]?.binding).toBeUndefined();
  expect(erasureStatus(item)).toContain("requires reconfirmation");
  const bound = {...item,binding:bindErasureRequest(caseFile,purpose,"alice","Officer","Ticket",at)};
  expect(validatePrivacyWorkspace({ ...historical, erasureJobs:[bound] })).toBeNull();
  expect(validatePrivacyWorkspace({ ...historical, erasureJobs:[{...bound,scopeRef:"bob"}] })).toContain("verified request");
});
