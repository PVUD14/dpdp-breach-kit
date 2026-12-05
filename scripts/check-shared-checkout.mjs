import http from "node:http";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";

export async function checkSharedCheckout(send, check) {
  const a = randomUUID(), b = randomUUID(), rows = [{id:a,revision:1},{id:b,revision:1}];
  let writes = 0, role = "editor", reviews = 0;
  const receipts = [];
  const html = await readFile(new URL("../shared/index.html",import.meta.url)), js = await readFile(new URL("../shared/client.js",import.meta.url));
  const served = http.createServer((req,res) => {
    req.resume();
    if (req.url === "/" || req.url === "/client.js") {
      res.setHeader("Content-Type",req.url === "/" ? "text/html" : "application/javascript");
      res.end(req.url === "/" ? html : js); return;
    }
    res.setHeader("Content-Type","application/json");
    const url = new URL(req.url, "http://localhost");
    if (url.pathname === "/api/v1/records") {
      const next = url.searchParams.get("after");
      res.end(JSON.stringify({role,tenant:"test",maxRecordBytes:1000000,records:[rows[next ? 1 : 0]],nextCursor:next ? null : a})); return;
    }
    if (url.pathname === "/api/v1/history") {
      const next = url.searchParams.get("after");
      res.end(JSON.stringify({events:[{seq:next ? 2 : 1,action:next ? "release" : "hold"}],nextCursor:next ? null : "1"})); return;
    }
    const reviewRow = rows.find(r => req.url === "/api/v1/records/" + r.id + "/assessment-review");
    if (reviewRow) {
      if (req.method === "POST") {
        if (role !== "reviewer") { res.writeHead(403); res.end('{"error":"Reviewer role required"}'); return; }
        if (req.headers["if-match"] !== '"' + reviewRow.revision + '"') { res.writeHead(409); res.end('{"error":"Review revision changed"}'); return; }
        reviews++; reviewRow.revision++; receipts.push({ actor: "Independent reviewer", current: true, revision: reviewRow.revision });
        res.end(JSON.stringify(reviewRow)); return;
      }
      res.end(JSON.stringify({ ...reviewRow, held: false, identity: { actor: "Independent reviewer", role, fingerprint: "test-certificate" },
        canReview: role === "reviewer", independent: true, contentHash: "abc", assessments: [{ id: "round", title: "Review fixture", blockers: [], run: { profile: { organisation: "Fixture organisation" } } }], receipts })); return;
    }
    const row = rows.find(r => req.url === "/api/v1/records/" + r.id);
    if (!row && req.method === "PUT" && req.headers["if-match"] === '"0"') {
      res.end(JSON.stringify({id:url.pathname.split("/").pop(),revision:1})); return;
    }
    if (!row) { res.writeHead(404); res.end("{}"); return; }
    if (req.method === "PUT") {
      if (req.headers["if-match"] !== '"'+row.revision+'"') { res.writeHead(409); res.end('{"error":"Record changed"}'); return; }
      writes++; row.revision++;
    }
    res.end(JSON.stringify({...row,data:{format:"dpdp-privacy-workspace",version:1,inventory:[]}}));
  });
  await new Promise(r => served.listen(0,"127.0.0.1",r));
  let targetId;
  try {
    ({result:{targetId}} = await send("Target.createTarget",{url:"about:blank"}));
    const {result:{sessionId}} = await send("Target.attachToTarget",{targetId,flatten:true});
    const evalPage = async expression => {
      const r = await send("Runtime.evaluate",{expression,userGesture:true,returnByValue:true,awaitPromise:true},sessionId);
      if (r.result?.exceptionDetails) throw Error(r.result.exceptionDetails.text);
      return r.result?.result?.value;
    };
    const until = async predicate => {
      for (let i=0; i<60; i++) { if (await evalPage(predicate)) return true; await new Promise(r => setTimeout(r,50)); }
      return false;
    };
    await send("Page.navigate",{url:"http://127.0.0.1:"+served.address().port+"/"},sessionId);
    check("shared checkout browser loads the first page",await until('document.getElementById("records")?.value === '+JSON.stringify(a)));
    const ctrl = id => 'document.getElementById('+JSON.stringify(id)+')';
    const click = id => evalPage(ctrl(id)+'.click()');
    const selectFile = () => evalPage(`(() => { const file=document.getElementById("file"), dt=new DataTransfer(); dt.items.add(new File(["{}"],"local.json",{type:"application/json"})); file.files=dt.files; file.dispatchEvent(new Event("change")); })()`);
    await click("download"); await until(ctrl("reference")+'.value.endsWith("@1")'); await selectFile();
    rows[0].revision = 2;
    await click("update");
    check("conflict clears the file and obsolete checkout", await until(ctrl("status")+'.textContent === "Record changed" && !'+ctrl("file")+'.files.length && !'+ctrl("reference")+'.value'));
    await click("download"); await until(ctrl("reference")+'.value.endsWith("@2")');
    await click("update");
    check("downloading the latest revision cannot resubmit the old file", await until(ctrl("status")+'.textContent.includes("Choose a JSON backup")') && writes === 0);
    await selectFile();
    await click("more-records");
    check("paging records clears the previous checkout",await until(ctrl("records")+'.value === '+JSON.stringify(b)+' && !'+ctrl("file")+'.files.length && '+ctrl("more-records")+'.disabled'));
    await click("download"); await until(ctrl("reference")+'.value === '+JSON.stringify(b+"@1")); await click("update");
    check("changing records discards the other record's selected file",await until(ctrl("status")+'.textContent.includes("Choose a JSON backup")') && writes === 0);
    await selectFile(); await click("update");
    check("reselecting a file updates the deliberate checkout",await until(ctrl("status")+'.textContent.includes("Saved revision 2")') && writes === 1);
    await selectFile(); await click("create");
    check("created record is selected even outside the current page",await until(ctrl("reference")+'.value === '+ctrl("records")+'.value+"@1" && '+ctrl("records")+'.value !== '+JSON.stringify(b)));
    await click("audit"); await until(ctrl("history")+'.textContent.includes("hold")'); await click("more-history");
    check("history advances one page at a time",await until(ctrl("history")+'.textContent.includes("release") && '+ctrl("more-history")+'.disabled'));
    await click("refresh"); await until(ctrl("records")+'.value === '+JSON.stringify(a)); await click("load-review");
    check("shared assessment content can be inspected by an editor without approval permission", await until(ctrl("review-content")+'.textContent.includes("Fixture organisation")') && await evalPage(ctrl("review-actions")+'.disabled'));
    role = "reviewer"; await click("refresh"); await until(ctrl("identity")+'.textContent.includes("reviewer")'); await click("load-review");
    check("shared assessment reviewer identity and permitted actions are visible", await until('!'+ctrl("review-actions")+'.disabled') && await evalPage(ctrl("review-identity")+'.textContent.includes("test-certificate") && '+ctrl("editing")+'.disabled'));
    await click("more-records");
    check("shared assessment checkout is discarded when the selected page changes", await until(ctrl("records")+'.value === '+JSON.stringify(b)) && await evalPage(ctrl("review-actions")+'.disabled && !'+ctrl("review-content")+'.textContent'));
    await click("load-review"); await until('!'+ctrl("review-actions")+'.disabled');
    rows[1].revision++;
    await evalPage(ctrl("review-note")+'.value = "Concurrent review test"'); await click("submit-review");
    check("shared assessment stale review requires a fresh checkout", await until(ctrl("status")+'.textContent === "Review revision changed"') && reviews === 0 && await evalPage(ctrl("review-actions")+'.disabled'));
    await click("load-review"); await until('!'+ctrl("review-actions")+'.disabled');
    await evalPage(ctrl("review-note")+'.value = "Review conclusion"'); await click("submit-review");
    check("shared assessment submits a decision against the loaded revision", await until(ctrl("status")+'.textContent.includes("Authenticated review recorded")') && reviews === 1);
    await click("load-review");
    check("shared assessment presents saved receipts and export", await until(ctrl("review-receipts")+'.textContent.includes("Independent reviewer")') && await evalPage('!'+ctrl("export-reviews")+'.disabled'));
  } finally {
    if (targetId) await send("Target.closeTarget",{targetId});
    await new Promise(resolve => {
      served.close(resolve);
      served.closeAllConnections();
    });
  }
}
