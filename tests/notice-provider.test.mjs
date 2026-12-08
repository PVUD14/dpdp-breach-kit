import { afterEach, expect, it, vi } from "vitest";
import { createHash, randomUUID } from "node:crypto";
import { createNoticeProvider } from "../shared/notice-provider.mjs";

const route = {tenant:"exercise",recordId:randomUUID(),routeId:"test",group:"Group A",channel:"email",language:"English",
  cohort:"cohort-A",cohortVersion:"3",targeted:3,baseUrl:"http://127.0.0.1:8080/mail",tokenEnv:"DPDP_NOTICE_FIXTURE"};
const hash = value => createHash("sha256").update(value).digest("hex");
const at = "2025-01-02T00:00:00.000Z";
afterEach(() => vi.unstubAllEnvs());

function fixture(transform = value => value) {
  vi.stubEnv(route.tokenEnv,"fixture");
  const calls = [], wording = "Fictional notice for the test cohort.";
  let sent;
  const provider = createNoticeProvider({routes:[route]}, async (url, options) => {
    expect(url.href).toBe(route.baseUrl + "/deliveries/" + hash("job"));
    expect(options.redirect).toBe("error"); expect(options.headers.Authorization).toBe("Bearer fixture");
    calls.push(options.method);
    if (options.method === "PUT") { sent = JSON.parse(options.body); return new Response(null,{status:202}); }
    const {wording: _wording,...scope} = sent ?? {};
    return Response.json(transform({...scope,state:"complete",reference:"fictional-receipt",outcome:{targeted:3,delivered:2,failed:1,retries:1,firstSentAt:at,at}}));
  });
  const [binding] = provider.routes(route.tenant,route.recordId);
  const job = {...binding,tenant:route.tenant,recordId:route.recordId,noticeId:"n1",version:"v1",wording,wordingHash:hash(wording),
    key:hash("job"),reviewedAt:"2025-01-01T00:00:00.000Z"};
  return {provider,job,calls};
}

it("sends the approved wording once and reconciles exact delivery counts by GET",async()=>{
  const {provider,job,calls} = fixture(), authorize = vi.fn();
  expect(provider.routes("other",job.recordId)).toEqual([]);
  expect(provider.routes(job.tenant,job.recordId)[0]).not.toHaveProperty("baseUrl");
  const receipt = await provider.apply(job,{authorize});
  expect(receipt).toMatchObject({state:"confirmed",outcome:{targeted:3,delivered:2,failed:1}});
  expect(await provider.readback(job)).toEqual(receipt);
  expect(calls).toEqual(["PUT","GET","GET"]); expect(authorize).toHaveBeenCalledOnce();
});
it.each([
  r => ({...r,wordingHash:hash("other")}), r=>({...r,cohortVersion:"old"}), r=>({...r,state:"processing"}),
  r=>({...r,outcome:{...r.outcome,failed:0}}), r=>({...r,outcome:{...r.outcome,firstSentAt:"2024-01-01T00:00:00.000Z"}}),
  r=>({...r,unexpected:"x".repeat(20000)})
])("keeps a mismatched, incomplete or oversized receipt uncertain",async(transform)=>{
  const {provider,job} = fixture(transform);
  expect(await provider.apply(job,{authorize:()=>{}})).toEqual({state:"unknown"});
});
it("rejects unbound records, wording changes, missing live authorization and revoked staff before sending",async()=>{
  const {provider,job,calls} = fixture();
  for (const patch of [{recordId:randomUUID()},{wording:"modified"},{targeted:4},{routeBinding:"other"}]) {
    await expect(provider.apply({...job,...patch},{authorize:()=>{}})).rejects.toThrow("changed");
  }
  expect(()=>provider.apply(job,{})).toThrow("authorization");
  await expect(provider.apply(job,{authorize:()=>{throw Error("revoked");}})).rejects.toThrow("revoked");
  expect(calls).toEqual([]);
});
it("refuses ambiguous route bindings and insecure remote transport",()=>{
  const userInfo = new URL("https://example.invalid");
  userInfo.username = "fixture";
  for (const change of [{baseUrl:"http://example.invalid"},{baseUrl:userInfo.href},{targeted:0}]) {
    expect(()=>createNoticeProvider({routes:[{...route,...change}]})).toThrow();
  }
  expect(()=>createNoticeProvider({routes:[route,{...route,routeId:"second",group:"Another name"}]})).toThrow("Duplicate");
});
