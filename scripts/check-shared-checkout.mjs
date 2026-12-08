import http from "node:http";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";

export async function checkSharedCheckout(send, check) {
  const a = randomUUID(), b = randomUUID(), rows = [{id:a,revision:1},{id:b,revision:1}];
  let writes = 0, role = "editor", reviews = 0;
  const receipts = [];
  const html = await readFile(new URL("../shared/index.html",import.meta.url)), js = await readFile(new URL("../shared/client.js",import.meta.url));
  const candidate = {kind:"correct",sourceId:"correction-fixture",subjectRef:"fixture-ref",purposeId:"profile",destination:"Company CRM"};
  const jobs = [];
  let deliveries = 0;
  async function simulateExecution(req,res,row) {
    const json = (code,value) => { res.writeHead(code,{"Content-Type":"application/json"}); res.end(JSON.stringify(value)); };
    if (req.method === "POST") {
      const chunks=[]; for await (const chunk of req) chunks.push(chunk);
      const body=JSON.parse(Buffer.concat(chunks).toString());
      if (req.headers["if-match"] !== '"'+row.revision+'"') return json(409,{error:"Review the latest revision"});
      if (body.action === "queue") {
        if (role !== "editor" || body.sourceId !== candidate.sourceId || body.input?.name !== "Updated fixture") return json(422,{error:"Check the instruction"});
        jobs.push({...candidate,key:"fixture-key",input:body.input,queuedBy:"Operator",state:"queued"});
      } else {
        const job=jobs.find(j => j.key === body.key);
        if (!job) return json(404,{error:"Unknown job"});
        if (body.action === "approve" && role === "reviewer" && job.state === "queued") job.state = "approved";
        else if (body.action === "dispatch" && role === "editor" && job.state === "approved") {
          deliveries++; job.state="uncertain";
        } else if(body.action === "reconcile" && role === "editor" && job.state === "uncertain" && body.reference === "provider-fixture") {
          job.state="confirmed"; job.reference=body.reference;
        } else return json(409,{error:"Check the operation"});
      }
      row.revision++;
    }
    json(200,{role,revision:row.revision,held:Boolean(row.held),candidates:jobs.length ? [] : [candidate],jobs});
  }

  const notice = {noticeId:"affected-en",version:"v2",language:"English",wording:"<b>Revised fictional customer notice</b>",reviewer:"Privacy team",
    routeId:"fixture-route",group:"Fictional support accounts",channel:"email",targeted:12};
  const noticeJobs = []; let noticeSends = 0;
  async function simulateNotices(req,res,row) {
    const json = (code,value) => { res.writeHead(code,{"Content-Type":"application/json"}); res.end(JSON.stringify(value)); };
    if (req.method === "POST") {
      const chunks = []; for await (const chunk of req) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks).toString());
      if (req.headers["if-match"] !== '"'+row.revision+'"' || row.held) return json(409,{error:"Notice revision changed"});
      if (body.action === "queue" && role === "editor" && body.noticeId === notice.noticeId && body.routeId === notice.routeId)
        noticeJobs.push({...notice,state:"queued",key:"fixture-delivery",queuedBy:"Operator"});
      else {
        const job = noticeJobs.find(j => j.key === body.key);
        if (body.action === "approve" && role === "reviewer" && job?.state === "queued") {
          job.state = "approved"; job.approvedBy = "Independent reviewer";
        } else if (body.action === "dispatch" && role === "editor" && job?.state === "approved") {
          noticeSends++; job.state = "uncertain";
        } else if (body.action === "reconcile" && role === "editor" && job?.state === "uncertain") {
          job.state = "confirmed"; job.reference = "mail-receipt"; job.outcome = {targeted:12,delivered:11,failed:1,retries:2,
            firstSentAt:"2026-12-08T08:00:00Z",at:"2026-12-08T08:30:00Z"};
        } else return json(422,{error:"Check delivery action"});
      }
      row.revision++;
    }
    const candidates = row.id === a && !noticeJobs.length ? [notice] : [];
    json(200,{role,revision:row.revision,held:Boolean(row.held),candidates,jobs:row.id === a ? noticeJobs : []});
  }
  const served = http.createServer((req,res) => {
    const noticeRow = rows.find(r => req.url === "/api/v1/records/" + r.id + "/notice-delivery");
    if (noticeRow) { simulateNotices(req,res,noticeRow).catch(() => res.destroy()); return; }
    const executionRow = rows.find(r => req.url === "/api/v1/records/" + r.id + "/execution");
    if (executionRow) { simulateExecution(req,res,executionRow).catch(() => res.destroy()); return; }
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
    role = "editor"; await click("load-execution");
    check("execution offers only the selected workspace instructions",await until(ctrl("exec-candidate")+'.options.length === 1 && !'+ctrl("queue-controls")+'.disabled'));
    await click("exec-queue");
    check("correction requires a replacement value before queueing",await until(ctrl("status")+'.textContent.includes("Enter the corrected name")') && jobs.length === 0);
    await evalPage(ctrl("exec-name")+'.value = "Updated fixture"'); await click("exec-queue");
    check("execution queue records a revision and shows the submitted correction",await until(ctrl("exec-details")+'.textContent.includes("Updated fixture") && '+ctrl("exec-details")+'.textContent.includes("queued") && '+ctrl("exec-approve")+'.disabled'));
    await click("more-records");
    check("changing selected workspace clears pending execution controls",await until(ctrl("records")+'.value === '+JSON.stringify(b)+' && '+ctrl("execution-controls")+'.disabled && !'+ctrl("exec-details")+'.textContent'));
    await click("refresh"); await until(ctrl("records")+'.value === '+JSON.stringify(a));
    role = "reviewer"; await click("load-execution"); await until('!'+ctrl("exec-approve")+'.disabled'); await click("exec-approve");
    check("reviewer can approve but cannot dispatch an instruction",await until(ctrl("exec-details")+'.textContent.includes("approved") && '+ctrl("exec-dispatch")+'.disabled'));
    role = "editor"; await click("load-execution"); await until('!'+ctrl("exec-dispatch")+'.disabled'); await click("exec-dispatch");
    check("uncertain provider write permits readback and blocks a duplicate dispatch",await until(ctrl("exec-details")+'.textContent.includes("uncertain") && !'+ctrl("exec-reconcile")+'.disabled && '+ctrl("exec-dispatch")+'.disabled') && deliveries===1);
    await evalPage(ctrl("exec-reference")+'.value="provider-fixture"'); await click("exec-reconcile");
    check("confirmed readback exposes the provider reference without a second write",await until(ctrl("exec-receipt")+'.textContent.includes("provider-fixture") && '+ctrl("exec-details")+'.textContent.includes("confirmed")') && deliveries===1);
    await click("load-notices");
    check("notice preview shows reviewed wording as text and the configured group size",await until(ctrl("notice-preview")+'.textContent.includes("<b>Revised fictional customer notice</b>") && !'+ctrl("notice-preview")+'.children.length && '+ctrl("notice-preview-info")+'.textContent.includes("12 intended recipients")'));
    await click("notice-queue");
    check("queueing uses the selected reviewed notice and route",await until(ctrl("notice-details")+'.textContent.includes("queued by Operator") && '+ctrl("notice-approve")+'.disabled') && noticeJobs.length === 1);
    await click("more-records"); await until(ctrl("records")+'.value === '+JSON.stringify(b)); await click("load-notices");
    check("changing incidents clears the previous delivery and wording",await until(ctrl("notice-controls")+'.disabled && !'+ctrl("notice-preview")+'.textContent && !'+ctrl("notice-wording")+'.textContent'));
    await click("refresh"); await until(ctrl("records")+'.value === '+JSON.stringify(a));
    role = "reviewer"; await click("load-notices"); await until('!'+ctrl("notice-approve")+'.disabled'); await click("notice-approve");
    check("independent reviewer approves without receiving a send control",await until(ctrl("notice-details")+'.textContent.includes("approved by Independent reviewer") && '+ctrl("notice-dispatch")+'.disabled'));
    role = "editor"; await click("load-notices"); await until('!'+ctrl("notice-dispatch")+'.disabled');
    await evalPage('window.confirm = message => { window.lastPrompt = message; return false; }'); await click("notice-dispatch");
    check("dispatch confirmation identifies the recipients and channel and honours cancellation",await evalPage('window.lastPrompt.includes("12 intended recipients") && window.lastPrompt.includes("email")') && noticeSends === 0);
    await evalPage('window.confirm=()=>true'); await click("notice-dispatch");
    check("an uncertain notice delivery allows readback and disables a second send",await until(ctrl("notice-details")+'.textContent.includes("uncertain") && '+ctrl("notice-receipt")+'.textContent.includes("12 recipient outcomes awaiting") && !'+ctrl("notice-reconcile")+'.disabled && '+ctrl("notice-dispatch")+'.disabled') && noticeSends === 1);
    noticeJobs[0].observedReceipt = {reference:"observed-reference",outcome:{targeted:12,delivered:11,failed:1,retries:2,
      firstSentAt:"2026-12-08T08:00:00.000Z",at:"2026-12-08T08:30:00.000Z"}};
    await click("load-notices");
    check("an observed provider receipt remains available for incident reconciliation",await until(ctrl("notice-details")+'.textContent.includes("uncertain") && '+ctrl("notice-receipt")+'.textContent.includes("observed-reference") && '+ctrl("notice-receipt")+'.textContent.includes("must reconcile") && '+ctrl("notice-receipt")+'.textContent.includes("11 delivered") && '+ctrl("notice-dispatch")+'.disabled') && noticeSends === 1);
    await click("notice-reconcile");
    check("receipt distinguishes confirmed delivery, failure and unknown counts",await until(ctrl("notice-receipt")+'.textContent.includes("11 delivered") && '+ctrl("notice-receipt")+'.textContent.includes("1 failed") && '+ctrl("notice-receipt")+'.textContent.includes("0 unknown") && '+ctrl("notice-receipt")+'.textContent.includes("2 retries") && '+ctrl("notice-receipt")+'.textContent.includes("mail-receipt")') && noticeSends === 1);
  } finally {
    if (targetId) await send("Target.closeTarget",{targetId});
    await new Promise(resolve => {
      served.close(resolve);
      served.closeAllConnections();
    });
  }
}
