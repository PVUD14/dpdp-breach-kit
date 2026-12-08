import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createProviders } from "../../shared/providers.mjs";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const baseUrl = "http://127.0.0.1:18080";
const cli = fileURLToPath(new URL("../tsi-withdrawal.mjs", import.meta.url));
const directory = await mkdtemp(join(tmpdir(), "tsi-synthetic-"));
const config = join(directory, "config.json");
const task = join(directory, "task.json");
const receipt = join(directory, "receipt.json");
const verified = join(directory, "verified.json");

async function provider(body) {
  const response = await fetch(baseUrl + "/api/v1/client/consent", {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(20000),
    headers: { "Content-Type": "application/json", "X-API-Key": process.env.TSI_API_KEY, "X-API-Secret": process.env.TSI_API_SECRET },
    body: JSON.stringify(body)
  });
  return { status: response.status, data: await response.json() };
}
function run(args, expectSuccess = true) {
  const result = spawnSync(process.execPath, [cli, ...args], { encoding: "utf8", timeout: 30000 });
  if (result.error) throw result.error;
  assert.ok(result.status !== null, "CLI did not exit normally");
  if (expectSuccess && result.status !== 0) throw new Error("Adapter failed: " + result.stderr.slice(-600));
  if (!expectSuccess) assert.notEqual(result.status, 0, "The adapter accepted a rejected provider result.");
}
async function readJson(file) { return JSON.parse(await readFile(file, "utf8")); }
const createdAt = new Date().toISOString();
const user = "synthetic7";
const intent = { format: "dpdp-tsi-withdrawal/1", eventId: "evt", destination: "TSI", purposeId: "local", subjectRef: user, createdAt };
const configData = { baseUrl, destination: "TSI", purposes: { local: { policyId: "policy7", purposeId: "p1" } } };
const grant = {
  _func: "record_consent", user_id: user, policy_id: "policy7", policy_version: "1", language_selected: "en",
  data_point_consents: ["p1","p2"].map(id => ({
    data_point_id: id, consent_granted: true, purpose_agreed_to: "Synthetic " + id, timestamp_updated: createdAt
  }))
};

try {
  await writeFile(config, JSON.stringify(configData));
  await writeFile(task, JSON.stringify(intent));
  const stale = await provider({ ...grant, policy_version: "stale" });
  assert.equal(stale.status, 409, "A stale policy version should be rejected.");
  const recorded = await provider(grant);
  assert.ok([200, 201].includes(recorded.status), "Provider could not seed the synthetic consent: HTTP " + recorded.status);
  assert.equal(recorded.data.success, true);
  assert.ok(recorded.data.data.consent_record_id);

  run(["apply", task, config, receipt]);
  const result = await readJson(receipt);
  assert.equal(result.eventId, intent.eventId);
  assert.equal(result.subjectRef, user);
  assert.equal(result.purposeId, intent.purposeId);
  assert.match(result.reference, /^[0-9a-f-]{36}$/i);
  run(["verify", task, config, verified, result.reference]);
  assert.equal((await readJson(verified)).reference, result.reference);

  for (const [required_purpose_id, expected] of [["p1", false], ["p2", true]]) {
    const check = await provider({ _func: "validate_consent", user_id: user, required_purpose_id });
    assert.equal(check.status, 200);
    assert.equal(check.data.consent_granted, expected, "Incorrect grant after partial withdrawal: " + required_purpose_id);
  }
  const missing = "synthetic-absent";
  const second = "pilot-user";
  assert.equal((await provider({...grant,user_id:second})).data.success,true);
  const scope = {workspaceId:randomUUID(),tenant:"pilot",destination:"TSI"};
  const adapters = createProviders({destinations:[{...scope,type:"tsi",baseUrl,keyEnv:"TSI_API_KEY",secretEnv:"TSI_API_SECRET",
    subjects:{customer:second},purposes:configData.purposes}]});
  const queued = {...scope,key:randomUUID(),sourceId:randomUUID(),subjectRef:"customer",purposeId:"local",kind:"withdraw",input:null};
  let approvals = 0;
  const sent = await adapters.apply(queued,{authorize(){ approvals++; }});
  assert.equal(approvals,1);
  assert.equal(sent.state,"confirmed");
  assert.equal((await adapters.readback({...queued,reference:sent.reference})).state,"confirmed");
  assert.equal((await provider({_func:"validate_consent",user_id:second,required_purpose_id:"p2"})).data.consent_granted,true);
  const noMatch = await provider({ _func: "withdraw_consent", user_id: missing, policy_id: "policy7", purpose_ids: ["p1"] });
  assert.equal(noMatch.status, 200);
  assert.equal(noMatch.data.success, false);
  const rejected = join(directory, "rejected.json");
  await writeFile(task, JSON.stringify({ ...intent, subjectRef: missing }));
  run(["apply", task, config, rejected], false);
  assert.equal(await readFile(rejected, "utf8"), "", "A rejected request must not produce a usable receipt.");
  console.log("Verified a scoped withdrawal, a verified receipt, a retained purpose and rejection of a missing consent against the pinned TSI provider.");
} finally {
  await rm(directory, { recursive: true, force: true });
}
