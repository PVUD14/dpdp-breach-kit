import http from "node:http";
import { readFile } from "node:fs/promises";
import { validatePrivacyWorkspace } from "../dist/dpdp-breach-core.js";

export async function checkSharedAssessment(send, check, events) {
  const files = new Map([
    ["/assessment/", [await readFile(new URL("../shared/assessment.html", import.meta.url)), "text/html"]],
    ["/assessment/app.js", [await readFile(new URL("../dist/shared/assessment.js", import.meta.url)), "application/javascript"]],
    ["/assessment/styles.css", [await readFile(new URL("../dist/shared/assessment.css", import.meta.url)), "text/css"]],
  ]);
  const rows = new Map(), comments = []; let role = "editor", saves = 0;
  const served = http.createServer(async (req, res) => {
    res.setHeader("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    if (files.has(req.url)) { const [body, type] = files.get(req.url); res.setHeader("Content-Type", type); res.end(body); return; }
    res.setHeader("Content-Type", "application/json");
    const respond = (status, body) => { res.writeHead(status); res.end(JSON.stringify(body)); };
    if (req.url === "/api/v1/identity") { respond(200, { actor: "Authenticated colleague", tenant: "Fixture company", role, fingerprint: "fixture-certificate" }); return; }
    if (req.url === "/api/v1/records") { respond(200, { records: [...rows.values()].map(({ data, ...r }) => r), nextCursor: null }); return; }
    const match = /^\/api\/v1\/records\/([^/]+)(?:\/(discussion))?$/.exec(req.url);
    if (!match) { respond(404, { error: "Unknown path" }); return; }
    const [,id,operation] = match, row = rows.get(id);
    if (req.method === "GET") { if (!row) respond(404, { error: "Unavailable" }); else respond(200, operation ? { comments, revision: row.revision } : row); return; }
    const chunks = []; for await (const chunk of req) chunks.push(chunk); const body = JSON.parse(Buffer.concat(chunks).toString());
    if (req.headers["if-match"] !== '"' + (row?.revision ?? 0) + '"') { respond(409, { error: "Another colleague changed this workspace" }); return; }
    if (operation) {
      if (role === "reader") { respond(403, { error: "Read-only role" }); return; }
      row.revision++; comments.push({ ...body, actor: "Authenticated colleague", fingerprint: "fixture-certificate", at: new Date().toISOString(), revision: row.revision }); respond(200, row); return;
    }
    if (role !== "editor") { respond(403, { error: "Read-only role" }); return; }
    const issue = validatePrivacyWorkspace(body); if (issue) { respond(422, { error: issue }); return; }
    const next = { id, revision: (row?.revision ?? 0) + 1, held: false, data: body }; rows.set(id, next); saves++; respond(200, next);
  });
  await new Promise(r => served.listen(0, "127.0.0.1", r));
  const origin = "http://127.0.0.1:" + served.address().port;
  const { result: { targetId } } = await send("Target.createTarget", { url: "about:blank" });
  const { result: { sessionId } } = await send("Target.attachToTarget", { targetId, flatten: true });
  const s = (method, params = {}) => send(method, params, sessionId);
  const evaluate = async expression => {
    const r = await s("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true, userGesture: true });
    if (r.result?.exceptionDetails) throw Error("Shared assessment check: " + JSON.stringify(r.result.exceptionDetails)); return r.result?.result?.value;
  };
  const until = async expression => { for (let n = 0; n < 100; n++) { if (await evaluate(expression)) return true; await new Promise(r => setTimeout(r, 60)); } return false; };
  const click = label => evaluate(`(() => { const b = [...document.querySelectorAll('button')].find(b => b.textContent === ${JSON.stringify(label)} && b.getClientRects().length); if (!b) throw Error('Missing button: ' + ${JSON.stringify(label)} + ' | ' + document.body.textContent.slice(0,1800)); b.click(); })()`);
  const set = (id, value) => evaluate(`(() => { const e = document.getElementById(${JSON.stringify(id)}); e.value = ${JSON.stringify(value)}; e.dispatchEvent(new Event('input', {bubbles:true})); e.dispatchEvent(new Event('change', {bubbles:true})); })()`);
  async function reopen() {
    await evaluate("window.fixtureBeforeReload = true");
    await s("Page.reload");
    if (!await until("!window.fixtureBeforeReload && document.getElementById('shared-records')?.options.length === 1 && !document.getElementById('shared-open').disabled"))
      throw Error("The fresh shared workspace did not finish loading.");
    await click("Open selected workspace");
    if (!await until("!!document.querySelector('.assessment-module')")) throw Error("Opening the saved assessment failed.");
  }
  try {
    for (const method of ["Page.enable", "Runtime.enable", "Log.enable", "Network.enable"]) await s(method);
    await s("Page.navigate", { url: origin + "/assessment/" });
    check("shared company workspace identifies its authenticated user", await until("document.getElementById('shared-identity')?.textContent.includes('Authenticated colleague') && !document.getElementById('shared-create').disabled"));
    await click("Create company workspace");
    check("shared company workspace creates and opens an assessment", await until("!!document.querySelector('.assessment-module')"));
    const id = [...rows.keys()][0]; if (!id) throw Error("Workspace was not created");
    await click("Company profile");
    for (const [key,value] of [["company-name", "Shared fixture company"], ["company-industry", "Software"], ["company-services", "Customer support"], ["company-owner", "Privacy lead"]]) await set("readiness-" + key, value);
    await click("Save company profile");
    check("shared company forms save directly to the service", await until("document.getElementById('shared-save-status').textContent.includes('revision 2')") && rows.get(id).data.assessments[0].company.name === "Shared fixture company");
    await reopen();
    check("shared company progress survives a fresh page session", await until("document.querySelector('.readiness-hero')?.textContent.includes('Shared fixture company')"));
    await click("Company profile");
    rows.get(id).revision++;
    rows.get(id).data.assessments[0].company.name = "Remote company edit";
    rows.get(id).data.assessments[0].profile.organisation = "Remote company edit";
    await set("readiness-company-name", "Local unsaved conflict copy"); await click("Save company profile");
    check("shared company concurrent edit stops saving and retains the local draft", await until("document.getElementById('shared-save-status').textContent.includes('Saving stopped')") && await evaluate("document.querySelector('.readiness-hero').textContent.includes('Local unsaved conflict copy')") && rows.get(id).data.assessments[0].company.name === "Remote company edit");
    const count = saves; await click("Retry saving");
    check("shared company conflict cannot silently overwrite the newer revision", saves === count && await evaluate("document.getElementById('shared-retry').disabled"));
    await click("Compare with saved revision");
    check("concurrent company edits stay available for manual reconciliation", await until("document.querySelector('#comparison-summary').textContent.includes('manual reconciliation') && document.querySelector('#shared-merge').disabled"));
    await evaluate("document.querySelector('#comparison-entries details').open=true");
    check("the comparison shows the two company drafts without writing", await until("document.querySelector('#comparison-entries').textContent.includes('Local unsaved conflict copy') && document.querySelector('#comparison-entries').textContent.includes('Remote company edit')") && saves === count);
    await evaluate("window.confirm = () => true"); await click("Reload saved workspace");
    await until("document.querySelector('.readiness-hero')?.textContent.includes('Remote company edit')");
    await click("Company profile");
    const savedRound = structuredClone(rows.get(id).data.assessments[0]);
    savedRound.id = "separate-review"; savedRound.title = "Separate assessment";
    rows.get(id).data.assessments.push(savedRound); rows.get(id).revision++;
    await set("readiness-company-name","Local combined company"); await click("Save company profile");
    await until("!document.querySelector('#shared-conflict').hidden");
    await click("Compare with saved revision");
    check("disjoint revisions are displayed for explicit review", await until("!document.querySelector('#shared-merge').disabled && document.getElementById('comparison-entries').childElementCount >= 2") && saves === count);
    await click("Save combined changes");
    check("saving the comparison keeps both editors' changes", await until("document.querySelector('#shared-conflict').hidden && document.getElementById('shared-status').textContent.includes('Combined changes are saved')") && saves === count + 1 && rows.get(id).data.assessments[0].company.name === "Local combined company" && rows.get(id).data.assessments[1].id === savedRound.id);
    await click("Team workspace");
    await evaluate("document.querySelector('[data-external-discussion] textarea').value = 'Please check the scope'; document.querySelector('[data-external-discussion] textarea').dispatchEvent(new Event('input', {bubbles:true}))");
    await click("Post authenticated comment");
    check("shared team discussion uses authenticated identity and persists outside editable notes", await until("document.getElementById('shared-status').textContent === 'Authenticated comment saved.'") && comments.length === 1 && comments[0].actor === "Authenticated colleague" && !rows.get(id).data.assessments[0].team?.comments.length);
    role = "reviewer"; await reopen();
    await set("assessment-round", comments[0].assessmentId);
    await click("Company profile");
    check("shared reviewers can inspect company data but cannot edit it", await evaluate("document.getElementById('readiness-company-name').matches(':disabled') && document.getElementById('shared-create').disabled"));
    await click("Team workspace");
    check("shared reviewers retain access to authenticated discussion", await until("document.querySelector('[data-external-discussion]')?.textContent.includes('Please check the scope')") && await evaluate("![...document.querySelectorAll('button')].find(b => b.textContent === 'Post authenticated comment').disabled"));
    await s("Emulation.setDeviceMetricsOverride", { width: 360, height: 780, deviceScaleFactor: 1, mobile: true });
    check("shared company workspace fits a mobile screen", await evaluate("document.documentElement.scrollWidth <= 360"));
    const logs = events.filter(e => e.sessionId === sessionId);
    check("shared assessment only contacts its service and has no CSP violations or exceptions", !logs.some(e => e.method === "Runtime.exceptionThrown" || e.method === "Log.entryAdded" && /Content Security Policy/i.test(e.params.entry.text) || e.method === "Network.requestWillBeSent" && !e.params.request.url.startsWith(origin + "/") && !/^(blob:|data:)/.test(e.params.request.url)));
  } finally { await send("Target.closeTarget", { targetId }); await new Promise(r => { served.close(r); served.closeAllConnections(); }); }
}
