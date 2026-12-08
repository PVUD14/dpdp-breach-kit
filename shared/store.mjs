import {changedAssessmentScopes} from "./assessment-scope.mjs";
import { DatabaseSync } from "node:sqlite";
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from "node:crypto";

export class RequestError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
export function decodeKey(raw) {
  if (typeof raw !== "string" || !/^[0-9a-fA-F]{64}$/.test(raw.trim())) throw Error("Expected a 32-byte hexadecimal key.");
  return Buffer.from(raw.trim(), "hex");
}
export function seal(key, context, data) {
  const iv = randomBytes(12), cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(JSON.stringify(context)));
  const ciphertext = Buffer.concat([cipher.update(data), cipher.final()]);
  return Buffer.concat([iv,cipher.getAuthTag(),ciphertext]);
}
export function openEnvelope(key, context, value) {
  const envelope = Buffer.from(value);
  const decipher = createDecipheriv("aes-256-gcm", key, envelope.subarray(0,12));
  decipher.setAAD(Buffer.from(JSON.stringify(context))); decipher.setAuthTag(envelope.subarray(12,28));
  return Buffer.concat([decipher.update(envelope.subarray(28)),decipher.final()]);
}
const digest = data => createHash("sha256").update(data).digest("hex");
const recordContext = r => ["record-v1",r.tenant,r.id,r.revision,r.expires,r.held];

function page(rows, limit, cursorKey) {
  const more = rows.length > limit;
  if (more) rows.pop();
  return { rows, nextCursor: more ? String(rows.at(-1)[cursorKey]) : null };
}

export function openStore(path, key, retentionDays) {
  if (!Number.isInteger(retentionDays) || retentionDays < 1 || retentionDays > 36500) throw Error("Configure retentionDays between 1 and 36500.");
  const db = new DatabaseSync(path);
  db.exec(`PRAGMA secure_delete=ON; PRAGMA journal_mode=DELETE; PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS records(tenant TEXT, id TEXT, revision INTEGER, expires TEXT, held INTEGER, content BLOB NOT NULL, PRIMARY KEY(tenant,id));
    CREATE TABLE IF NOT EXISTS events(tenant TEXT, seq INTEGER, prior TEXT, content BLOB NOT NULL, PRIMARY KEY(tenant,seq));
    CREATE TABLE IF NOT EXISTS retired_records(token BLOB PRIMARY KEY) WITHOUT ROWID;
    CREATE TRIGGER IF NOT EXISTS event_update BEFORE UPDATE ON events BEGIN SELECT RAISE(ABORT,'append only'); END;
    CREATE TRIGGER IF NOT EXISTS event_delete BEFORE DELETE ON events BEGIN SELECT RAISE(ABORT,'append only'); END;`);
  function transaction(run) {
    db.exec("BEGIN IMMEDIATE");
    try { const result = run(); db.exec("COMMIT"); return result; }
    catch (error) { db.exec("ROLLBACK"); throw error; }
  }
  const byId = db.prepare("SELECT * FROM records WHERE tenant=? AND id=?");
  const one = (tenant,id) => byId.get(tenant,id);
  const recordWindow = db.prepare("SELECT id,revision,expires,held FROM records WHERE tenant=? AND id>? ORDER BY id LIMIT ?");
  const scopedRecords = db.prepare("SELECT id,revision,expires,held FROM records WHERE tenant=? AND id>? AND id IN (SELECT value FROM json_each(?)) ORDER BY id LIMIT ?");
  function visibleRecords(tenant,after,limit,recordIds) {
    return recordIds ? scopedRecords.all(tenant,after,JSON.stringify([...recordIds]),limit) : recordWindow.all(tenant,after,limit);
  }
  const eventWindow = db.prepare("SELECT seq,prior,content FROM events WHERE tenant=? AND seq>? ORDER BY seq LIMIT ?");
  const previousEvent = db.prepare("SELECT content FROM events WHERE tenant=? AND seq=?");
  const retiredKey = createHmac("sha256", key).update("dpdp-retired-records-v1").digest();
  const retiredToken = (tenant,id) => createHmac("sha256", retiredKey).update(JSON.stringify([tenant,id])).digest();
  const retired = db.prepare("SELECT 1 FROM retired_records WHERE token=?");
  const rememberPurge = db.prepare("INSERT INTO retired_records(token) VALUES(?)");
  const unpack = row => JSON.parse(openEnvelope(key, recordContext(row), row.content).toString("utf8"));
  const info = row => ({ id: row.id, revision: row.revision, expires: row.expires, held: Boolean(row.held) });
  function audit(tenant, principal, id, revision, action, evidence, assessmentChanges, noticeChanges) {
    const previous = db.prepare("SELECT seq,content FROM events WHERE tenant=? ORDER BY seq DESC LIMIT 1").get(tenant);
    const seq = (previous?.seq ?? 0) + 1, prior = previous ? digest(previous.content) : "";
    const event = { at: new Date().toISOString(), actor: principal.actor, fingerprint: principal.fingerprint, role: principal.role, id, revision, action, evidence, assessmentChanges, noticeChanges };
    const bytes = seal(key,["audit-v1",tenant,seq,prior],Buffer.from(JSON.stringify(event)));
    db.prepare("INSERT INTO events VALUES (?,?,?,?)").run(tenant,seq,prior,bytes);
  }
  function verifyEvents(tenant, rows, seq = 0, prior = "") {
    return rows.map(row => {
      if (row.prior !== prior || row.seq !== ++seq) throw Error("Stored event chain failed verification.");
      const data = JSON.parse(openEnvelope(key,["audit-v1",tenant,seq,prior],row.content).toString("utf8"));
      prior = digest(row.content);
      return {seq,...data};
    });
  }
  function history(tenant, recordIds) {
    const events = verifyEvents(tenant, db.prepare("SELECT seq,prior,content FROM events WHERE tenant=? ORDER BY seq").all(tenant));
    return recordIds ? events.filter(event => recordIds.has(event.id)) : events;
  }
  function historyPage(tenant, {after,limit}, recordIds) {
    if (recordIds?.size === 0) return {events:[],nextCursor:null};
    const events = [];
    const previous = after && previousEvent.get(tenant,after);
    let seq = after, prior = previous ? digest(previous.content) : "";
    const batch = recordIds ? 100 : limit + 1;
    while (events.length <= limit) {
      const rows = eventWindow.all(tenant,seq,batch);
      if (!rows.length) break;
      if (after && !previous) throw Error("Stored event chain failed verification.");
      for (const event of verifyEvents(tenant,rows,seq,prior)) {
        if (!recordIds || recordIds.has(event.id)) events.push(event);
        if (events.length > limit) break;
      }
      seq = rows.at(-1).seq;
      prior = digest(rows.at(-1).content);
      if (rows.length < batch) break;
    }
    const {rows,nextCursor} = page(events,limit,"seq");
    return {events:rows,nextCursor};
  }
  function verify() {
    // Rebuild from the authenticated ledger on startup, including databases from earlier releases.
    db.exec("DELETE FROM retired_records");
    for (const {tenant} of db.prepare("SELECT tenant FROM events UNION SELECT tenant FROM records").all()) {
      const latest = new Map();
      for (const event of history(tenant)) {
        if (event.revision !== (latest.get(event.id)?.revision ?? 0) + 1) throw Error("Revision history is inconsistent.");
        latest.set(event.id,event);
      }
      for (const row of db.prepare("SELECT * FROM records WHERE tenant=?").all(tenant)) {
        unpack(row);
        const event = latest.get(row.id);
        if (!event || event.action === "purge" || event.revision !== row.revision) throw Error("Stored record does not match its history.");
        latest.delete(row.id);
      }
      for (const event of latest.values()) {
        if (event.action !== "purge") throw Error("A stored record is missing.");
        rememberPurge.run(retiredToken(tenant,event.id));
      }
    }
  }
  try { transaction(verify); } catch (error) { db.close(); throw error; }
  return {
    close: () => db.close(),
    list: (tenant,recordIds) => visibleRecords(tenant,"",-1,recordIds).map(info),
    recordsPage(tenant, {after, limit}, recordIds) {
      const {rows, nextCursor} = page(visibleRecords(tenant,after,limit + 1,recordIds), limit, "id");
      return { records:rows.map(info), nextCursor };
    },
    historyPage,
    read(tenant,id) {
      const row = one(tenant,id);
      if (!row) throw new RequestError(404,"Record unavailable.");
      return {...info(row),data:unpack(row)};
    },
    history,
    write(principal,id,expected,operation,body) {
      return transaction(() => {
        const tenant = principal.tenant, old = one(tenant,id);
        if (!old && operation !== "save") throw new RequestError(404,"Record unavailable.");
        if ((old?.revision ?? 0) !== expected) throw new RequestError(409,"Another reviewer changed this record. Reload before trying again.");
        if (!old && retired.get(retiredToken(tenant,id))) throw new RequestError(409,"This reference was previously retired.");
        const before = old ? unpack(old) : null;
        if (before && operation === "save" && (before.format === "dpdp-privacy-workspace") !== (body.format === "dpdp-privacy-workspace"))
          throw new RequestError(409,"A revision must retain its record type.");
        if (before && operation === "save" && before.incidentId !== undefined && before.incidentId !== body.incidentId)
          throw new RequestError(409,"Incident reference differs. Select the correct backup or create a separate shared record.");
        const revision = expected + 1;
        const row = {tenant,id,revision,expires:old?.expires ?? new Date(Date.now()+retentionDays*86400000).toISOString(),held:old?.held ?? 0};
        if (operation === "save" && old?.held) throw new RequestError(409,"Record is under hold.");
        if (operation === "hold" || operation === "release") {
          if (Boolean(old.held) === (operation === "hold")) throw new RequestError(409,"The hold state has already changed.");
          row.held = Number(operation === "hold");
        } else if (operation === "retain") {
          row.expires = body.expires;
        } else if (operation === "purge") {
          if (old.held || Date.parse(old.expires) > Date.now()) throw new RequestError(409,"The record is held or its retention deadline is in the future.");
          db.prepare("DELETE FROM records WHERE tenant=? AND id=?").run(tenant,id);
          rememberPurge.run(retiredToken(tenant,id));
          audit(tenant,principal,id,revision,operation,body.evidence); return {id,revision,purged:true};
        }
        const updated = operation === "save" ? body : operation === "execution" ? body.workspace : operation === "notice_delivery" ? body.incident : undefined;
        const assessmentChanges = updated ? changedAssessmentScopes(before,updated) : undefined;
        let noticeChanges;
        if (operation === "save" && body.incidentId !== undefined) {
          const oldNotices = new Map((before?.response?.noticeVersions ?? []).map(n => [n.id,JSON.stringify([n.kind,n.version,n.language,n.reviewer,n.at,n.wording])]));
          noticeChanges = [];
          for (const n of body.response?.noticeVersions ?? []) {
            if (JSON.stringify([n.kind,n.version,n.language,n.reviewer,n.at,n.wording]) !== oldNotices.get(n.id)) noticeChanges.push(n.id);
            oldNotices.delete(n.id);
          }
          noticeChanges.push(...oldNotices.keys());
        }
        const json = JSON.stringify(updated ?? before);
        const encrypted = seal(key,recordContext(row),Buffer.from(json));
        db.prepare("INSERT OR REPLACE INTO records VALUES(?,?,?,?,?,?)").run(tenant,id,revision,row.expires,row.held,encrypted);
        audit(tenant,principal,id,revision,operation,operation === "save" ? digest(Buffer.from(json)) : body.evidence,assessmentChanges,noticeChanges);
        return info(row);
      });
    },
  };
}
