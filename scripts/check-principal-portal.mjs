import http from "node:http";
import { readFile } from "node:fs/promises";

export async function checkPrincipalPortal(send, check) {
  const assets = new Map();
  for (const [path, file, type] of [["/", "index.html", "text/html"], ["/client.js", "client.js", "text/javascript"], ["/styles.css", "styles.css", "text/css"]]) {
    assets.set(path, [await readFile(new URL("../portal/" + file, import.meta.url)), type]);
  }
  const choices = [], cases = [], ids = [];
  const notice = {noticeId:"fixture-notice", purposeId:"fixture-purpose", service:"Shop", purpose:"Offers", version:"1", language:"English", wording:"Send occasional offers", categories:["Email address"], mayGrant:true};
  const targets = [{subject:"customer-a",role:"self"},{subject:"beneficiary-b",role:"nominee"}];
  let revoke = false;
  const served = http.createServer(async (req, res) => {
    res.setHeader("Cache-Control","no-store");
    res.setHeader("Content-Security-Policy","default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; form-action 'none'");
    if (assets.has(req.url)) {
      const [body, type] = assets.get(req.url); res.setHeader("Content-Type",type); res.end(body); return;
    }
    const url = new URL(req.url, "http://localhost"), subject = url.searchParams.get("for") || targets[0].subject;
    const respond = (code, data) => { res.writeHead(code, {"Content-Type":"application/json"}); res.end(JSON.stringify(data)); };
    if (req.headers["x-portal-client"] !== "1" || revoke || !targets.some(t => t.subject === subject)) return respond(403,{error:"Account unavailable."});
    const self = subject === targets[0].subject;
    if (url.pathname === "/api/portal/session") return respond(200,{subject, actingFor:targets, permissions:{consent:self,rights:true},
      services:[{id:"shop",name:"Shop"}], notices:[{...notice,mayGrant:self && choices[0]?.action !== "grant"}], choices:self ? choices : [], cases:self ? cases : [], grievanceDays:30});
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    if (req.method !== "POST") return respond(405,{error:"POST required."});
    const body = JSON.parse(Buffer.concat(chunks).toString());
    if (url.pathname === "/api/portal/consent" && self) {
      choices.splice(0, choices.length, {id:body.id,purposeId:notice.purposeId,noticeId:body.noticeId,service:"Shop",purpose:"Offers",action:body.action,at:"2026-12-08",delivery:"pending"});
      return respond(200,{id:body.id,status:"recorded"});
    }
    if (url.pathname === "/api/portal/rights" && self) {
      ids.push(body.id);
      if (!cases.find(c => c.id === body.id)) cases.push({id:body.id,kind:body.kind,service:body.service,status:"received",createdAt:"2026-12-08",reply:null});
      return respond(200,{id:body.id,status:"received"});
    }
    return respond(404,{error:"Unavailable."});
  });
  await new Promise(r => served.listen(0,"127.0.0.1",r));
  let targetId;
  try {
    ({result:{targetId}} = await send("Target.createTarget",{url:"about:blank"}));
    const {result:{sessionId}} = await send("Target.attachToTarget",{targetId,flatten:true});
    const tab = (method, params) => send(method,params,sessionId);
    const evaluate = async expression => {
      const {result} = await tab("Runtime.evaluate",{expression,userGesture:true,returnByValue:true});
      if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
      return result.result.value;
    };
    const wait = async expression => {
      for (let i=0; i<100; i++) { if (await evaluate(expression)) return true; await new Promise(r=>setTimeout(r,40)); }
      return false;
    };
    await tab("Emulation.setDeviceMetricsOverride",{width:320,height:730,deviceScaleFactor:1,mobile:true});
    await tab("Page.navigate",{url:"http://127.0.0.1:"+served.address().port+"/"});
    const ready = action => wait("document.getElementById('refresh')?.disabled === false && ("+action+")");
    check("portal loads scoped notices and fits a narrow mobile viewport",await ready("document.querySelector('#notices article') && document.documentElement.scrollWidth <= innerWidth"));
    for (const type of ["keyDown","keyUp"]) await tab("Input.dispatchKeyEvent",{type,key:"Tab",code:"Tab",windowsVirtualKeyCode:9});
    check("portal keyboard navigation starts with a visible skip link",await evaluate("document.activeElement.matches('a.skip') && document.activeElement.getBoundingClientRect().top >= 0"));
    await evaluate("document.querySelector('#notices button').click()");
    check("consent grant is receipted and withdrawal is directly available",await ready("document.querySelector('#choices button') && document.querySelector('#choices').textContent.includes('Consent given')"));
    await evaluate("document.querySelector('#choices button').click()");
    check("withdrawal keeps downstream confirmation visibly pending",await ready("document.querySelector('#choices').textContent.includes('Consent withdrawn') && document.querySelector('#choices').textContent.includes('Awaiting confirmation')"));
    // Lose a committed response at the fetch boundary. Browsers may transparently retry a dropped TCP connection.
    await evaluate("window.fetch = ((next) => async (...args) => { const result=await next(...args); if(args[0].endsWith('/rights')) { window.fetch=next; await result.text(); throw Error('Fixture response lost'); } return result; })(window.fetch.bind(window))");
    await evaluate("document.querySelector('#kind').value='grievance'; document.querySelector('#kind').dispatchEvent(new Event('change')); document.querySelector('#details').value='Contact preference'; document.querySelector('#rights').requestSubmit()");
    check("uncertain rights submission retains the draft and explains retry",await ready("document.querySelector('#status').textContent.includes('retry') && document.querySelector('#details').value === 'Contact preference'"));
    await evaluate("document.querySelector('#rights').requestSubmit()");
    check("retry reuses the receipt reference and creates a single case",await ready("document.querySelectorAll('#cases article').length === 1") && ids.length===2 && ids[0]===ids[1]);
    cases[0].reply = {response:"<b>Fictional private reply</b>",businessContact:"Privacy desk",at:"2026-12-08"};
    await evaluate("document.querySelector('#refresh').click()");
    check("private reply is shown as text with company contact",await ready("document.querySelector('#cases').textContent.includes('<b>Fictional private reply</b>') && !document.querySelector('#cases b') && document.querySelector('#cases').textContent.includes('Privacy desk')"));
    await evaluate("document.querySelector('#account').value='beneficiary-b'; document.querySelector('#account').dispatchEvent(new Event('change'))");
    check("changing to authorised delegate clears prior private data and unavailable permissions",await ready("document.querySelector('#status').textContent.includes('beneficiary-b') && !document.querySelector('#cases article') && !document.querySelector('#notices button') && !document.querySelector('#choices article')"));
    revoke = true;
    await evaluate("document.querySelector('#refresh').click()");
    check("revocation clears the portal workspace",await ready("document.querySelector('#workspace').hidden && document.querySelector('#account').options.length === 0"));
  } finally {
    if (targetId) await send("Target.closeTarget",{targetId});
    await new Promise(resolve => { served.close(resolve); served.closeAllConnections(); });
  }
}
