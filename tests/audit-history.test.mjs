import {afterEach, expect, it} from "vitest";
import {randomBytes,randomUUID} from "node:crypto";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {DatabaseSync} from "node:sqlite";
import {openStore} from "../shared/store.mjs";

const actor = {tenant:"exercise",actor:"Operator",fingerprint:"operator",role:"custodian"};
const workspace = {format:"dpdp-privacy-workspace",version:1,inventory:[]};
const handles = [], directories = [];
function open(path,key) { const db = openStore(path,key,30); handles.push(db); return db; }
function temporaryDatabase() {
  const dir = mkdtempSync(join(tmpdir(),"dpdp-history-")); directories.push(dir);
  return {path:join(dir,"vault.sqlite"),key:randomBytes(32)};
}
afterEach(() => {
  for (const db of handles.splice(0).reverse()) db.close();
  for (const dir of directories.splice(0)) rmSync(dir,{recursive:true,force:true});
});

it("pages sparse grants in tenant order, across a long encrypted history and after reopen",() => {
  const {path,key} = temporaryDatabase(), a = open(path,key), b = open(path,key);
  const target = randomUUID(), other = randomUUID(), hidden = randomUUID();
  a.write(actor,target,0,"save",workspace); a.write(actor,other,0,"save",workspace);
  b.write({...actor,tenant:"different"},target,0,"save",workspace);
  for (let i=0; i<290; i++) a.write(actor,hidden,i,"save",workspace);
  b.write(actor,target,1,"team_comment",{evidence:"Fictional note"});
  a.write(actor,other,1,"save",workspace);
  const want = [1,2,293,294], ids = new Set([target,other]);
  for (const s of [a,b,open(path,key)]) {
    const read = after => s.historyPage(actor.tenant,{after,limit:2},ids);
    expect(read(0).events.map(e=>e.seq)).toEqual(want.slice(0,2));
    expect(read(0).nextCursor).toBe("2");
    expect(read(2).events.map(e=>e.seq)).toEqual(want.slice(2));
    expect(read(2).nextCursor).toBeNull();
    expect(read(99999).events).toEqual([]);
    expect(s.history(actor.tenant,ids).map(e=>e.seq)).toEqual(want);
    expect(s.recordHistory(actor.tenant,target,["team_comment"]).map(e=>e.seq)).toEqual([293]);
    expect(s.recordHistory("different",target).map(e=>e.seq)).toEqual([1]);
  }
}, 30_000); // Includes almost 300 separate durable SQLite commits and two concurrent handles.

it("rolls the projection and watermark back with failed appends",() => {
  const {path,key} = temporaryDatabase(), first=open(path,key), second=open(path,key);
  const id = randomUUID(), outside = randomUUID();
  first.write(actor,id,0,"save",workspace);
  const raw = new DatabaseSync(path);
  try {
    // Abort inside the event insert, after catching up another writer's projection.
    raw.exec("CREATE TRIGGER exercise_failure BEFORE INSERT ON events BEGIN SELECT RAISE(ABORT,'fixture error'); END");
    expect(()=>second.write(actor,outside,0,"save",workspace)).toThrow(/fixture error/);
    raw.exec("DROP TRIGGER exercise_failure");
    expect(second.history(actor.tenant,new Set([id,outside])).map(e=>e.id)).toEqual([id]);
    second.write(actor,outside,0,"save",workspace);
    expect(first.recordHistory(actor.tenant,outside).map(e=>e.seq)).toEqual([2]);
    expect(raw.prepare("SELECT name FROM sqlite_master WHERE name IN ('audit_projection','audit_watermarks')").all()).toEqual([]);
  } finally {raw.close();}
});

it("authenticates a sparse event against its preceding ciphertext and rejects damaged recovery",() => {
  const {path,key} = temporaryDatabase(), store=open(path,key);
  const before = randomUUID(), requested = randomUUID(), after = randomUUID();
  for (const id of [before,requested,after]) store.write(actor,id,0,"save",workspace);
  const raw = new DatabaseSync(path);
  try {
    // Simulate damaged storage before the requested event rather than corrupting its index.
    raw.exec("DROP TRIGGER event_update");
    raw.prepare("UPDATE events SET content=? WHERE tenant=? AND seq=1").run(randomBytes(40),actor.tenant);
    expect(()=>store.recordHistory(actor.tenant,requested)).toThrow(/chain failed/);
    expect(()=>store.historyPage(actor.tenant,{after:0,limit:1},new Set([requested]))).toThrow(/chain failed/);
    expect(()=>openStore(path,key,30)).toThrow();
  } finally {raw.close();}
});
