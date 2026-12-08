import { RequestError } from "./store.mjs";
import { readAssessmentReview, writeAssessmentReview } from "./assessment-review.mjs";
import { readDiscussion, writeDiscussion } from "./team-discussion.mjs";
import { requireRecordAccess } from "./access.mjs";
import { noticeDeliveryApi } from "./notice-delivery.mjs";
import { executionApi } from "./execution.mjs";

const uuid = "[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}";
const uuidPattern = new RegExp("^" + uuid + "$");
const recordRoute = new RegExp("^/records/(" + uuid + ")(?:/(hold|release|retain|purge|assessment-review|discussion|execution|notice-delivery))?$");

function pageOptions(query, collection) {
  const params = new URLSearchParams(query);
  const allowed = new Set(["limit", "after"]);
  for (const key of params.keys()) {
    if (!allowed.delete(key)) {
      throw new RequestError(400, "Use one limit and one after cursor per page.");
    }
  }
  const limit = params.get("limit") ?? "50";
  if (!/^(?:[1-9][0-9]?|100)$/.test(limit)) throw new RequestError(400, "Use a page size between 1 and 100.");
  const after = params.get("after");
  if (after !== null) {
    const valid = collection === "/records" ? uuidPattern.test(after) : /^[1-9][0-9]*$/.test(after) && Number.isSafeInteger(Number(after));
    if (!valid) throw new RequestError(400, "Invalid page cursor.");
  }
  return { limit: Number(limit), after: collection === "/records" ? after ?? "" : Number(after) };
}

async function readBody(req, limit) {
  if (req.headers["content-type"]?.split(";")[0] !== "application/json") throw new RequestError(415, "Expected a JSON body.");
  const tooLarge = () => new RequestError(413, "File exceeds the configured upload limit.");
  if (Number(req.headers["content-length"]) > limit) {
    req.resume();
    throw tooLarge();
  }
  let length = 0;
  const chunks = [];
  for await (const chunk of req) {
    length += chunk.length;
    if (length <= limit) chunks.push(chunk);
  }
  if (length > limit) throw tooLarge();
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { throw new RequestError(400, "Invalid JSON."); }
}

function validateChange(operation, body, validators) {
  if (operation === "save") {
    if (body?.format === "dpdp-privacy-workspace") {
      if (validators.validatePrivacyWorkspace(body)) throw new RequestError(422, "Invalid privacy workspace.");
    } else if (!validators.validateIncident(body).ok) throw new RequestError(422, "Invalid incident backup.");
    return;
  }
  if (typeof body?.evidence !== "string" || !body.evidence.trim() || body.evidence.length > 2000) {
    throw new RequestError(422, "Enter the decision or authority reference.");
  }
  if (operation === "retain" && (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(body.expires) ||
      !Number.isFinite(Date.parse(body.expires)) || new Date(body.expires).toISOString() !== body.expires)) {
    throw new RequestError(422, "Use a valid UTC retention deadline.");
  }
}

export function workspaceApi(store, validators, maxRecordBytes, adapters = {supports: () => false}, noticeProvider = {routes: () => []}) {
  const notices = noticeDeliveryApi(store,validators,noticeProvider);
  const execution = executionApi(store,validators,adapters);
  return async function handle(req, principal, resolvePrincipal = () => principal) {
    if (req.headers["x-workspace-client"] !== "1" || req.headers["sec-fetch-site"] === "cross-site") {
      throw new RequestError(403, "Open the shared workspace on its own origin.");
    }
    const target = /^(\/api(?:\/v1)?)(\/[^?]*)(?:\?(.*))?$/.exec(req.url);
    if (!target) throw new RequestError(404, "Unknown path.");
    const [, prefix, path, query] = target;
    const versioned = prefix === "/api/v1";
    const collection = path === "/records" || path === "/history";
    if (query !== undefined && !(versioned && collection && req.method === "GET")) throw new RequestError(404, "Unknown path.");
    const { tenant, role } = principal;
    if (path === "/identity" && req.method === "GET") return { actor: principal.actor, fingerprint: principal.fingerprint, tenant, role };
    if (collection && req.method === "GET") {
      const options = versioned && pageOptions(query, path);
      if (path === "/history") return versioned ? store.historyPage(tenant, options, principal.recordIds) : store.history(tenant, principal.recordIds);
      const result = versioned ? store.recordsPage(tenant, options, principal.recordIds) : { records: store.list(tenant, principal.recordIds) };
      return { role, tenant, maxRecordBytes, ...result };
    }
    const match = recordRoute.exec(path);
    if (!match) throw new RequestError(404, "Unknown path.");
    const [, id, operation = "save"] = match;
    requireRecordAccess(principal, id);
    if (req.method === "GET" && operation === "save") return store.read(tenant, id);
    if (req.method === "GET" && operation === "assessment-review") return readAssessmentReview(store, principal, id, validators);
    if (req.method === "GET" && operation === "discussion") return readDiscussion(store, principal, id);
    if (req.method === "GET" && operation === "notice-delivery") return notices.view(principal,id);
    if (req.method === "GET" && operation === "execution") return execution.view(principal,id);
    if (req.method !== (operation === "save" ? "PUT" : "POST")) throw new RequestError(405, "Unsupported method.");
    if (["discussion","execution","notice-delivery"].includes(operation) ? !["editor", "reviewer", "custodian"].includes(role) : operation === "assessment-review" ? !["reviewer", "custodian"].includes(role) :
      !["editor", "custodian"].includes(role) || (operation !== "save" && role !== "custodian")) throw new RequestError(403, "Role lacks permission.");
    const revision = /^"(0|[1-9][0-9]*)"$/.exec(req.headers["if-match"] ?? "");
    if (!revision || !Number.isSafeInteger(Number(revision[1]))) throw new RequestError(428, "Supply the revision you reviewed.");
    const body = await readBody(req, maxRecordBytes);
    if (resolvePrincipal() !== principal) throw new RequestError(403, "Staff access changed. Reload before saving.");
    if (operation === "notice-delivery") return notices.change(principal,id,Number(revision[1]),body,resolvePrincipal);
    if (operation === "execution") return execution.change(principal,id,Number(revision[1]),body,resolvePrincipal);
    if (operation === "assessment-review") return writeAssessmentReview(store, principal, id, Number(revision[1]), body, validators);
    if (operation === "discussion") return writeDiscussion(store, principal, id, Number(revision[1]), body, validators);
    validateChange(operation, body, validators);
    return store.write(principal, id, Number(revision[1]), operation, body);
  };
}
