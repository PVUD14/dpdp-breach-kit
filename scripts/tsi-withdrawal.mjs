/**
 * Operator-side adapter for TSI DPDP CMS. The public browser app never holds these credentials.
 * Source contract: docs/api/openapi.yaml at tsi-coop/tsi-dpdp-cms@705321b6.
 */
import { readFile, open } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

export async function processWithdrawal(task, config, call = fetch, existingRecordId) {
  const endpoint = new URL(config.baseUrl);
  if (endpoint.username || endpoint.password || endpoint.search || endpoint.hash ||
      (endpoint.protocol !== "https:" && !(endpoint.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(endpoint.hostname)))) {
    throw Error("Configure HTTPS for the operator-managed TSI endpoint or use a loopback test server.");
  }
  if (!config.key || !config.secret) throw Error("Both TSI API credentials are required.");
  if (task.format !== "dpdp-tsi-withdrawal/1" || task.destination !== config.destination ||
      ![task.eventId,task.purposeId,task.subjectRef].every(v => typeof v === "string" && v.trim())) throw Error("Invalid withdrawal handoff or destination.");
  const binding = Object.hasOwn(config.purposes, task.purposeId) && config.purposes[task.purposeId];
  if (!binding || ![binding.policyId,binding.purposeId].every(v => typeof v === "string" && v.trim())) throw Error("Configure both TSI policy and purpose IDs before sending.");
  const url = new URL("api/v1/client/consent", endpoint.href.replace(/\/?$/, "/"));
  async function post(body) {
    const response = await call(url, { method: "POST", redirect: "error", signal: AbortSignal.timeout(15000),
      headers: { "Content-Type": "application/json", "X-API-Key": config.key, "X-API-Secret": config.secret },
      body: JSON.stringify(body) });
    if (!response.ok) throw Error("TSI returned HTTP " + response.status + ". Check its event history before retrying.");
    return response.json();
  }
  let recordId = existingRecordId;
  if (!recordId) {
    const age = Date.now() - Date.parse(task.createdAt);
    if (!Number.isFinite(age) || age < -60000 || age > 15 * 60000) throw Error("Export the current withdrawal again before applying it.");
    const receipt = await post({ _func: "withdraw_consent", user_id: task.subjectRef, policy_id: binding.policyId, purpose_ids: [binding.purposeId] });
    if (receipt.success !== true || receipt.action !== "CONSENT_WITHDRAWN" || !uuid.test(receipt.record_id)) throw Error("TSI did not provide a successful scoped withdrawal receipt.");
    recordId = receipt.record_id;
  }
  if (!uuid.test(recordId)) throw Error("Invalid TSI record reference.");
  try {
    const stored = await post({ _func: "get_consent_record_details", record_id: recordId });
    const points = Array.isArray(stored.data_point_consents) ? stored.data_point_consents.filter(v => v.data_point_id === binding.purposeId) : [];
    if (stored.id !== recordId || stored.policy_id !== binding.policyId || stored.user_id !== task.subjectRef ||
        points.length !== 1 || points[0].consent_granted !== false) throw Error("Record does not confirm withdrawal.");
  } catch {
    const error = Error("Unable to verify TSI record " + recordId + ". Reconcile this reference before repeating a withdrawal.");
    error.recordId = recordId;
    throw error;
  }
  return { format: "dpdp-tsi-receipt/1", eventId: task.eventId, destination: task.destination, purposeId: task.purposeId,
    subjectRef: task.subjectRef, at: new Date().toISOString(), reference: recordId };
}

async function run() {
  const [operation, taskPath, configPath, receiptPath, recordId] = process.argv.slice(2);
  if (!["apply", "verify"].includes(operation) || !taskPath || !configPath || !receiptPath || (operation === "verify") !== !!recordId) {
    throw Error("Use apply TASK CONFIG RECEIPT or verify TASK CONFIG NEW_RECEIPT RECORD_ID.");
  }
  const task = JSON.parse(await readFile(taskPath, "utf8")), cfg = JSON.parse(await readFile(configPath, "utf8"));
  // Exclusive creation reserves this outbound operation before the first request. A partial
  // file is deliberate: reconcile the provider history before trying again after interruption.
  const out = await open(receiptPath, "wx", 0o600);
  try {
    const receipt = await processWithdrawal(task, { ...cfg, key: process.env.TSI_API_KEY, secret: process.env.TSI_API_SECRET }, fetch, recordId);
    await out.writeFile(JSON.stringify(receipt, null, 2) + "\n"); await out.sync();
  } finally { await out.close(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  run().catch(error => { console.error(error.message); process.exitCode = 1; });
}
