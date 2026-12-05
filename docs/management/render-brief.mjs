import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const dir=path.dirname(fileURLToPath(import.meta.url)), root=path.resolve(dir,"../.."), base="DPDP-Readiness-Management-Brief";
const tmp=path.resolve(root,"tmp");fs.mkdirSync(tmp,{recursive:true});
const profile=fs.mkdtempSync(path.join(tmp,"management-browser-"));
const chromePath=[process.env.CHROME_PATH,"C:/Program Files/Google/Chrome/Application/chrome.exe","C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"].find(p=>p&&fs.existsSync(p));
if(!chromePath) throw Error("A Chrome or Edge executable is required.");
const chrome=spawn(chromePath,["--headless=new","--disable-gpu","--no-first-run","--no-default-browser-check","--disable-background-networking","--disable-sync","--remote-debugging-port=0","--user-data-dir="+profile,"about:blank"],{stdio:"ignore",windowsHide:true});
let ws;const sleep=ms=>new Promise(r=>setTimeout(r,ms));
try {
  let port;
  for(let i=0;i<100&&!port;i++){try{port=fs.readFileSync(path.join(profile,"DevToolsActivePort"),"utf8").split("\n")[0];}catch{}if(!port)await sleep(100);}
  if(!port)throw Error("Browser did not start.");
  const info=await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
  ws=new WebSocket(info.webSocketDebuggerUrl);await new Promise((resolve,reject)=>{ws.addEventListener("open",resolve,{once:true});ws.addEventListener("error",reject,{once:true});});
  let n=0;const pending=new Map(),events=[];
  ws.addEventListener("message",e=>{const m=JSON.parse(e.data);if(pending.has(m.id)){pending.get(m.id)(m);pending.delete(m.id);}else events.push(m);});
  const send=(method,params={},sessionId)=>new Promise((resolve,reject)=>{const id=++n,timer=setTimeout(()=>{pending.delete(id);reject(Error("Timed out: "+method));},20000);pending.set(id,m=>{clearTimeout(timer);if(m.error)reject(Error(JSON.stringify(m.error)));else resolve(m.result);});ws.send(JSON.stringify({id,method,params,...(sessionId?{sessionId}:{})}));});
  const {targetId}=await send("Target.createTarget",{url:"about:blank"});const {sessionId}=await send("Target.attachToTarget",{targetId,flatten:true});
  const s=(method,params={})=>send(method,params,sessionId);
  await s("Page.enable");await s("Runtime.enable");await s("Network.enable");
  await s("Emulation.setDeviceMetricsOverride",{width:1100,height:1200,deviceScaleFactor:1,mobile:false});
  await s("Page.navigate",{url:pathToFileURL(path.join(dir,base+".html")).href});
  const evaluate=async expression=>{const r=await s("Runtime.evaluate",{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(JSON.stringify(r.exceptionDetails));return r.result.value;};
  for(let i=0;i<60;i++){if(await evaluate("document.querySelectorAll('.page').length === 13 && document.readyState === 'complete'"))break;await sleep(100);}
  await evaluate("document.fonts.ready.then(()=>true)");
  const layout=await evaluate("[...document.querySelectorAll('.page')].map((p,i)=>{const b=p.querySelector('.body'),r=b.getBoundingClientRect(),bottom=Math.max(...[...b.children].map(c=>c.getBoundingClientRect().bottom));return {page:i+1,title:p.getAttribute('aria-label'),available:Math.round(r.height),used:Math.round(bottom-r.top),overflow:bottom-r.bottom>1};})");
  const report={pages:layout,externalRequests:events.filter(e=>e.method==='Network.requestWillBeSent'&&/^https?:/.test(e.params.request.url)).map(e=>e.params.request.url)};
  fs.writeFileSync(path.join(dir,"layout-check.json"),JSON.stringify(report,null,2));
  for(const index of [0,5,9,11]){
    const clip=await evaluate(`(()=>{const r=document.querySelectorAll('.page')[${index}].getBoundingClientRect();return {x:r.x+scrollX,y:r.y+scrollY,width:r.width,height:r.height,scale:1};})()`);
    const shot=await s("Page.captureScreenshot",{format:"png",captureBeyondViewport:true,clip});fs.writeFileSync(path.join(dir,`preview-page-${index+1}.png`),Buffer.from(shot.data,"base64"));
  }
  if(layout.some(p=>p.overflow))throw Error("Page content overflow: "+JSON.stringify(layout.filter(p=>p.overflow)));
  const pdf=await s("Page.printToPDF",{printBackground:true,preferCSSPageSize:true,generateTaggedPDF:true,generateDocumentOutline:true});
  const bytes=Buffer.from(pdf.data,"base64");fs.writeFileSync(path.join(dir,base+".pdf"),bytes);
  console.log(JSON.stringify({pdf:base+".pdf",bytes:bytes.length,pages:layout.length,overflow:0,externalRequests:report.externalRequests.length},null,2));
  await send("Browser.close").catch(()=>{});
} finally {
  ws?.close();if(chrome.exitCode===null)chrome.kill();
  await Promise.race([new Promise(r=>chrome.exitCode!==null?r():chrome.once("exit",r)),sleep(3000)]);
  // Only remove the exact temporary directory allocated by this renderer.
  const resolved=path.resolve(profile);if(path.dirname(resolved)===tmp&&path.basename(resolved).startsWith("management-browser-"))fs.rmSync(resolved,{recursive:true,force:true,maxRetries:10,retryDelay:200});
}
