import { readFileSync } from "node:fs";
import { RequestError } from "./store.mjs";

const roles = new Set(["reader","editor","reviewer","custodian"]);
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const name = value => typeof value === "string" && value.length > 0 && value.trim() === value;
const ids = value => Array.isArray(value) && value.every(id => typeof id === "string" && uuid.test(id));

/** Only an original inline mapping defaults to tenant-wide access. */
export function parseAccess(document, legacy = false) {
  if (!document || !Array.isArray(document.principals) || !Array.isArray(document.departments ?? [])) {
    throw Error("Expected an access policy with principals and optional departments.");
  }
  const departments = new Map();
  const groupKey = (tenant, department) => JSON.stringify([tenant,department]);
  for (const group of document.departments ?? []) {
    const key = groupKey(group.tenant,group.name);
    if (!name(group.tenant) || !name(group.name) || !ids(group.records) || departments.has(key)) throw Error("Invalid department grant.");
    departments.set(key, group.records);
  }
  const principals = new Map();
  for (const p of document.principals) {
    const fingerprint = String(p.fingerprint).replaceAll(":","").toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(fingerprint) || principals.has(fingerprint) || !roles.has(p.role) ||
        ![p.actor,p.tenant].every(v => typeof v === "string" && v.trim())) throw Error("Invalid certificate mapping.");
    const scoped = p.records !== undefined || p.departments !== undefined;
    if ((p.tenantWide !== undefined && typeof p.tenantWide !== "boolean") ||
        (p.tenantWide && scoped) || !ids(p.records ?? []) ||
        !Array.isArray(p.departments ?? []) || !(p.departments ?? []).every(name)) throw Error("Invalid record scope.");
    const tenantWide = p.tenantWide ?? (legacy && !scoped);
    const recordIds = tenantWide ? null : new Set(p.records ?? []);
    for (const department of p.departments ?? []) {
      const granted = departments.get(groupKey(p.tenant,department));
      if (!granted) throw Error("Unknown department in certificate mapping.");
      for (const id of granted) recordIds.add(id);
    }
    principals.set(fingerprint,{fingerprint,actor:p.actor,tenant:p.tenant,role:p.role,recordIds,monitoring:p.monitoring === true});
  }
  return principals;
}

export function liveAccessFile(path) {
  let previous, principals;
  function load() {
    const source = readFileSync(path,"utf8");
    if (source !== previous) {
      principals = parseAccess(JSON.parse(source));
      previous = source;
    }
    return principals;
  }
  load();
  return () => {
    try { return load(); }
    catch { throw new RequestError(503, "Staff access policy is unavailable."); }
  };
}

export function requireRecordAccess(principal,id) {
  if (principal.recordIds && !principal.recordIds.has(id)) throw new RequestError(404, "Record unavailable.");
}
