import http from "node:http";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";

export async function checkSharedCheckout(send, check) {
  const a = randomUUID(), b = randomUUID(), rows = [{id:a,revision:1},{id:b,revision:1}];
  let writes = 0;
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
      res.end(JSON.stringify({role:"editor",tenant:"test",maxRecordBytes:1000000,records:[rows[next ? 1 : 0]],nextCursor:next ? null : a})); return;
    }
    if (url.pathname === "/api/v1/history") {
      const next = url.searchParams.get("after");
      res.end(JSON.stringify({events:[{seq:next ? 2 : 1,action:next ? "release" : "hold"}],nextCursor:next ? null : "1"})); return;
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
  } finally {
    if (targetId) await send("Target.closeTarget",{targetId});
    await new Promise(resolve => {
      served.close(resolve);
      served.closeAllConnections();
    });
  }
}
