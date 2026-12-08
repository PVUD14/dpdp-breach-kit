import { it, expect, afterEach, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { createProviders } from "../shared/providers.mjs";

afterEach(() => vi.unstubAllEnvs());
const json = (object,status = 200) => Response.json(object,{status});
const fixture = () => {
  vi.stubEnv("PILOT_TEST_LOGIN","test"); vi.stubEnv("PILOT_TEST_SECRET",randomUUID());
  const id = randomUUID(), scope = {tenant:"pilot",workspaceId:randomUUID(),destination:"system"};
  return {id,scope,d:{...scope,type:"listmonk",baseUrl:"http://127.0.0.1:19091",usernameEnv:"PILOT_TEST_LOGIN",tokenEnv:"PILOT_TEST_SECRET",
    purposes:{marketing:{listId:7,exclusive:true}},subjects:{customer:{id:3,uuid:id}}},
    job:{...scope,key:randomUUID(),kind:"withdraw",sourceId:randomUUID(),purposeId:"marketing",subjectRef:"customer",input:null}};
};
it("checks current scope before a single-list withdrawal and confirms readback across retries",async()=>{
  const {id,d,job}=fixture();
  const memberships=[{id:7,subscription_status:"confirmed"},{id:8,subscription_status:"confirmed"}];
  const writes=[];
  const registry=createProviders({destinations:[d]},async (url,options)=>{
    if (options.method==="GET") return json({data:{id:3,uuid:id,name:"Demo",lists:memberships}});
    writes.push(JSON.parse(options.body)); expect(url.pathname).toBe("/api/subscribers/lists");
    memberships[0].subscription_status="unsubscribed"; return json({data:true});
  });
  expect(registry.supports({...job,workspaceId:randomUUID()})).toBe(false);
  expect(await registry.readback(job)).toEqual({state:"absent"});
  await expect(registry.apply(job,{authorize(){throw Error("held");}})).rejects.toThrow("held");
  expect((await registry.apply(job,{authorize(){}})).state).toBe("confirmed");
  expect((await registry.apply(job,{authorize(){}})).state).toBe("confirmed");
  expect(writes).toEqual([{ids:[3],target_list_ids:[7],action:"unsubscribe"}]); expect(memberships[1].subscription_status).toBe("confirmed");
  expect(await registry.readback({...job,kind:"erase"})).toEqual({state:"unknown"});
  expect(registry.supports({...job,kind:"correct",input:{email:"unapproved"}})).toBe(false);
  expect(registry.supports({...job,kind:"correct",input:undefined})).toBe(true);
  expect(()=>registry.apply({...job,kind:"correct",input:undefined},{authorize(){}})).toThrow();
});
it("limits correction and erasure to a verified exclusive subscriber and retains crash-reconciliation evidence",async()=>{
  const {id,d,job}=fixture(); let name="Old", erased=false, proof, deletes=0;
  const registry=createProviders({destinations:[d]},async (url,options)=>{
    if(options.method==="GET") return erased ? json({message:"Subscriber (3: ) not found"},400) : json({data:{id:3,uuid:id,name,lists:[{id:7,subscription_status:"confirmed"}]}});
    if(options.method==="PATCH"){ const b=JSON.parse(options.body);expect(Object.keys(b)).toEqual(["name"]);name=b.name;return json({data:true}); }
    expect(url.searchParams.getAll("id")).toEqual(["3"]); expect(options.method).toBe("DELETE"); deletes++; erased=true; throw Error("Interrupted after acceptance");
  });
  const fix={...job,kind:"correct",input:{name:"New"}};
  expect((await registry.apply(fix,{authorize(){}})).state).toBe("confirmed");expect(name).toBe("New");
  const erase={...job,kind:"erase"};await expect(registry.apply(erase,{authorize(receipt){proof=receipt;}})).rejects.toThrow("Interrupted");
  expect((await registry.readback(erase)).state).toBe("unknown");
  expect((await registry.readback({...erase,reference:proof})).state).toBe("confirmed");
  expect((await registry.readback({...erase,key:randomUUID(),reference:proof})).state).toBe("unknown");expect(deletes).toBe(1);
});
it("requires TSI record and current scoped status and carries an issued reference across readback failure",async()=>{
  const {d,job}=fixture(), ref=randomUUID();let unavailable=true, renewed=false, writes=0;
  const tsi={...d,type:"tsi",keyEnv:d.usernameEnv,secretEnv:d.tokenEnv,subjects:{customer:"remote-user"},purposes:{marketing:{policyId:"policy",purposeId:"p1"}}};
  const registry=createProviders({destinations:[tsi]},async (url,options)=>{
    const body=JSON.parse(options.body);
    if(body._func==="withdraw_consent"){expect(body.purpose_ids).toEqual(["p1"]);expect(body.user_id).toBe("remote-user");writes++;return json({success:true,action:"CONSENT_WITHDRAWN",record_id:ref});}
    if(body._func==="get_consent_record_details") return unavailable ? json({},503) : json({id:ref,user_id:"remote-user",policy_id:"policy",data_point_consents:[{data_point_id:"p1",consent_granted:false}]});
    expect(body.required_purpose_id).toBe("p1"); return json({consent_granted:renewed});
  });
  expect(await registry.readback(job)).toEqual({state:"unknown"});
  const uncertain=await registry.apply(job,{authorize(){}});expect(uncertain).toEqual({state:"unknown",reference:ref});
  unavailable=false;expect(await registry.readback({...job,reference:ref})).toEqual({state:"confirmed",reference:ref});
  renewed=true;expect((await registry.readback({...job,reference:ref})).state).toBe("unknown");expect(writes).toBe(1);
});
