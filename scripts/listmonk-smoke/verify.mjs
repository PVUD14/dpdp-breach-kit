import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createProviders } from "../../shared/providers.mjs";

// run.sh starts a fresh database and pinned stock listmonk on this loopback port.
const baseUrl = "http://127.0.0.1:19091";
const login = await fetch(baseUrl + "/admin/login", {method:"POST", redirect:"manual",
  body:new URLSearchParams({username:process.env.LISTMONK_ADMIN_USER, password:process.env.LISTMONK_ADMIN_PASSWORD})});
assert.equal(login.status, 302, "Fixture administrator login failed");
const cookie = login.headers.getSetCookie().map(value => value.split(";")[0]).join("; ");
assert.ok(cookie);
let headers = {Cookie:cookie,"Content-Type":"application/json"};
async function api(path, body) {
  const response = await fetch(baseUrl + "/api/" + path, {headers, redirect:"error",
    ...(body ? {method:"POST", body:JSON.stringify(body)} : {})});
  assert.ok(response.ok, "Fixture API " + path + " returned " + response.status);
  return (await response.json()).data;
}
const user = await api("users", {username:"pilotworker",name:"Fixture operator",type:"api",status:"enabled",user_role_id:1});
assert.ok(typeof user.password === "string" && user.password.length > 0, "Fixture API token missing");
process.env.PILOT_LIST_USER = user.username;
process.env.PILOT_LIST_TOKEN = user.password;
headers = {Authorization:"Basic " + Buffer.from(user.username + ":" + user.password).toString("base64"),"Content-Type":"application/json"};
const lists = [];
for (const name of ["Marketing","Service updates"]) lists.push(await api("lists",{name,type:"private",optin:"single",tags:[]}));
const subscriber = await api("subscribers",{email:"customer@example.invalid",name:"Fictional customer",status:"enabled",
  lists:lists.map(l => l.id),preconfirm_subscriptions:true});
const workspaceId = randomUUID();
const scope = {tenant:"pilot", workspaceId, destination:"Marketing system"};
const adapter = createProviders({destinations:[{...scope,type:"listmonk",baseUrl,usernameEnv:"PILOT_LIST_USER",tokenEnv:"PILOT_LIST_TOKEN",
  subjects:{customer:{id:subscriber.id,uuid:subscriber.uuid}},purposes:{marketing:{listId:lists[0].id}}}]});
const job = {...scope,key:randomUUID(),sourceId:randomUUID(),purposeId:"marketing",subjectRef:"customer",kind:"withdraw",input:null};
let approvals = 0;
const result = await adapter.apply(job,{authorize(){ approvals++; }});
assert.equal(result.state,"confirmed");
assert.equal(approvals,1);
assert.equal((await adapter.readback({...job,reference:result.reference})).state,"confirmed");
const current = await api("subscribers/" + subscriber.id);
assert.equal(current.lists.find(l => l.id === lists[0].id).subscription_status,"unsubscribed");
assert.equal(current.lists.find(l => l.id === lists[1].id).subscription_status,"confirmed");
console.log("Stock listmonk confirmed the marketing withdrawal and preserved the service subscription.");
