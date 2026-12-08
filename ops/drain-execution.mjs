import https from "node:https";
import { readFile } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

export async function drain(configPath) {
  const dir = dirname(resolve(configPath)), config = JSON.parse(await readFile(configPath,"utf8")), origin = new URL(config.origin);
  if (origin.protocol !== "https:" || origin.username || origin.password || origin.search || origin.hash || origin.pathname !== "/") throw Error("Expected HTTPS service origin.");
  if (!Array.isArray(config.workspaces) || !config.workspaces.length || config.workspaces.some(id => !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id))) throw Error("Specify the workspace UUIDs to process.");
  const pem = name => readFile(resolve(dir,config[name]));
  const [ca,cert,key] = await Promise.all(["ca","cert","key"].map(pem));
  const agent = new https.Agent({ca,cert,key,minVersion:"TLSv1.3",keepAlive:true,maxSockets:1});
  const counts = {confirmed:0,pending:0,conflicts:0};
  function request(id, body, revision) {
    return new Promise((accept,reject) => {
      const req = https.request(new URL("/api/v1/records/"+id+"/execution",origin),{agent,method:body ? "POST":"GET",
        signal:AbortSignal.timeout(90000),headers:{"X-Workspace-Client":"1","Content-Type":"application/json",...(body ? {"If-Match":'"'+revision+'"'} : {})}},res=>{
        let text="";res.setEncoding("utf8");res.on("data",part=>{text+=part;if(text.length>8_000_000) req.destroy(Error("Queue response too large."));});
        res.on("error",reject);res.on("end",()=>{
          if(res.statusCode===409){accept(null);return;}
          if(res.statusCode!==200){reject(Error("Execution service returned HTTP "+res.statusCode));return;}
          try {accept(JSON.parse(text));} catch {reject(Error("Invalid queue response."));}
        });
      });req.on("error",reject);req.end(body ? JSON.stringify(body):undefined);
    });
  }
  try {
    for (const id of new Set(config.workspaces)) {
      let queue=await request(id);if(queue.held) continue;
      for (const job of queue.jobs) {
        if (!["approved","running","uncertain"].includes(job.state)) continue;
        if (job.state === "running" && Date.now()-Date.parse(job.startedAt)<120000) continue;
        const updated = await request(id,{action:job.state==="approved"?"dispatch":"reconcile",key:job.key},queue.revision);
        if (!updated) {counts.conflicts++;break;}
        queue=updated;
        if (queue.jobs.find(j=>j.key===job.key)?.state === "confirmed") counts.confirmed++; else counts.pending++;
      }
    }
    return counts;
  } finally {agent.destroy();}
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const counts=await drain(process.argv[2]); console.log(JSON.stringify(counts));
  if (counts.pending || counts.conflicts) process.exitCode=1;
}
