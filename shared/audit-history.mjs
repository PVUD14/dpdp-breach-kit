import { createHash, createHmac } from "node:crypto";

export const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const initial = {seq:0,hash:""};
const invalid = () => { throw Error("Stored event chain failed verification."); };

// The main database is the source of truth. Each open connection builds a private routing
// index from authenticated events. The index and its watermark share SQLite transactions.
export function auditHistory(db,key,openEnvelope,transaction) {
  db.exec(`PRAGMA temp_store=MEMORY;
    CREATE TEMP TABLE audit_projection(token TEXT, seq INTEGER, action TEXT NOT NULL, PRIMARY KEY(token,seq)) WITHOUT ROWID;
    CREATE TEMP TABLE audit_watermarks(tenant TEXT PRIMARY KEY, seq INTEGER NOT NULL, hash TEXT NOT NULL) WITHOUT ROWID;`);
  const routingKey = createHmac("sha256",key).update("dpdp-audit-projection-v1").digest();
  const token = (tenant,id) => createHmac("sha256",routingKey).update(JSON.stringify([tenant,id])).digest("hex");
  const indexEvent = db.prepare("INSERT INTO audit_projection VALUES (?,?,?)");
  const position = db.prepare("SELECT seq,hash FROM audit_watermarks WHERE tenant=?");
  const advance = db.prepare("INSERT OR REPLACE INTO audit_watermarks VALUES (?,?,?)");
  const last = db.prepare("SELECT seq,content FROM events WHERE tenant=? ORDER BY seq DESC LIMIT 1");
  const at = db.prepare("SELECT content FROM events WHERE tenant=? AND seq=?");
  const window = db.prepare("SELECT seq,prior,content FROM events WHERE tenant=? AND seq>? ORDER BY seq LIMIT ?");
  const sequences = db.prepare(`SELECT seq FROM audit_projection WHERE token=? AND seq>? AND seq<=?
    AND (? IS NULL OR action IN (SELECT value FROM json_each(?))) ORDER BY seq LIMIT ?`);
  const matching = db.prepare(`SELECT idx.value AS seq,e.prior,e.content,p.content AS previous FROM json_each(?) idx
    LEFT JOIN events e ON e.tenant=? AND e.seq=idx.value
    LEFT JOIN events p ON p.tenant=? AND p.seq=idx.value-1 ORDER BY CAST(idx.key AS INTEGER)`);

  function decode(tenant,row,seq,prior) {
    if (row.seq !== seq || !row.content || row.prior !== prior) invalid();
    const value = openEnvelope(key,["audit-v1",tenant,seq,prior],row.content);
    return {seq,...JSON.parse(value.toString("utf8"))};
  }
  function scan(tenant,start,visit) {
    let {seq,hash} = start;
    for (;;) {
      const rows = window.all(tenant,seq,256);
      for (const row of rows) {
        visit(decode(tenant,row,++seq,hash));
        hash = digest(row.content);
      }
      if (rows.length < 256) return {seq,hash};
    }
  }
  function index(tenant,seq,event) { indexEvent.run(token(tenant,event.id),seq,event.action); }
  function catchUp(tenant,visit) {
    const tip = last.get(tenant), saved = position.get(tenant) ?? initial;
    if (saved.seq > (tip?.seq ?? 0)) invalid();
    if (saved.seq) {
      const anchor = saved.seq === tip.seq ? tip : at.get(tenant,saved.seq);
      if (!anchor || digest(anchor.content) !== saved.hash) invalid();
    }
    if (saved.seq === (tip?.seq ?? 0)) return saved;
    const end = scan(tenant,saved,event => {index(tenant,event.seq,event); visit?.(event);});
    advance.run(tenant,end.seq,end.hash);
    return end;
  }
  function append(tenant,seq,event,bytes) {
    index(tenant,seq,event); advance.run(tenant,seq,digest(bytes));
  }
  function scoped(tenant,ids,after,limit,actions) {
    if (!ids.size) return [];
    return transaction(() => {
      catchUp(tenant);
      const kinds = actions ? JSON.stringify(actions) : null;
      const selected = [], events = [];
      for (const id of ids) {
        // Only a page from each granted record can contribute to the first global page.
        const ceiling = limit > 0 && selected.length === limit ? selected[limit-1] : Number.MAX_SAFE_INTEGER;
        const next = sequences.all(token(tenant,id),after,ceiling,kinds,kinds,limit);
        for (const row of next) selected.push(row.seq);
        if (limit > 0 && next.length) { selected.sort((a,b)=>a-b); selected.length = Math.min(selected.length,limit); }
      }
      if (limit < 0 && ids.size > 1) selected.sort((a,b)=>a-b);
      for (let offset=0; offset<selected.length; offset+=256) {
        for (const row of matching.all(JSON.stringify(selected.slice(offset,offset+256)),tenant,tenant)) {
          if (row.seq > 1 && !row.previous) invalid();
          const event = decode(tenant,row,row.seq,row.previous ? digest(row.previous) : "");
          if (!ids.has(event.id) || actions && !actions.includes(event.action)) invalid();
          events.push(event);
        }
      }
      return events;
    },"BEGIN");
  }
  function history(tenant,ids) {
    if (ids) return scoped(tenant,ids,0,-1);
    return transaction(() => {
      const events = []; scan(tenant,initial,e => events.push(e)); return events;
    },"BEGIN");
  }
  function unscopedPage(tenant,after,limit) {
    return transaction(() => {
      const rows = window.all(tenant,after,limit);
      if (!rows.length) return [];
      const previous = after && at.get(tenant,after);
      if (after && !previous) invalid();
      let seq = after, hash = previous ? digest(previous.content) : "";
      return rows.map(row => {
        const event = decode(tenant,row,++seq,hash); hash = digest(row.content); return event;
      });
    },"BEGIN");
  }
  function historyPage(tenant,{after,limit},ids) {
    const events = ids ? scoped(tenant,ids,after,limit + 1) : unscopedPage(tenant,after,limit + 1);
    const more = events.length > limit;
    if (more) events.pop();
    return {events,nextCursor:more ? String(events.at(-1).seq) : null};
  }
  return {catchUp,append,history,historyPage,recordHistory:(tenant,id,actions)=>scoped(tenant,new Set([id]),0,-1,actions)};
}
