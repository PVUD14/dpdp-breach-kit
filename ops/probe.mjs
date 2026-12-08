import https from "node:https";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export async function probe(configPath) {
  const dir = dirname(resolve(configPath)), config = JSON.parse(await readFile(configPath, "utf8"));
  const server = new URL(config.origin);
  if (server.protocol !== "https:" || server.username || server.password || server.search || server.hash || server.pathname !== "/") throw Error("Configure an HTTPS origin.");
  const pem = field => readFile(resolve(dir, config[field]));
  const [ca, cert, key] = await Promise.all([pem("ca"), pem("cert"), pem("key")]);
  function get(path) {
    return new Promise((accept, reject) => {
      const req = https.get(new URL(path, server), {ca, cert, key, minVersion:"TLSv1.3", signal:AbortSignal.timeout(10_000)}, res => {
        let data = "";
        res.on("data", chunk => { data += chunk; if (data.length > 8192) req.destroy(Error("Oversized health response.")); });
        res.on("error", reject);
        res.on("end", () => {
          if (res.statusCode !== 200) return reject(Error("Probe returned HTTP " + res.statusCode));
          try { accept(JSON.parse(data)); } catch { reject(Error("Invalid health response.")); }
        });
      });
      req.on("error", reject);
    });
  }
  if ((await get("/ops/ready")).ready !== true) throw Error("Service unavailable.");
  const metrics = await get("/ops/metrics");
  const alerts = [];
  for (const key of ["errors", "slow", "conflicts", "aborted"]) {
    if (!Number.isSafeInteger(metrics[key]) || metrics[key] < 0) throw Error("Invalid " + key + " counter.");
    const maximum = config.maximum?.[key];
    if (maximum !== undefined) {
      if (!Number.isSafeInteger(maximum) || maximum < 0) throw Error("Invalid " + key + " threshold.");
      if (metrics[key] > maximum) alerts.push(key);
    }
  }
  return {ready:true, alerts, metrics};
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = await probe(process.argv[2]);
  console.log(JSON.stringify(result));
  if (result.alerts.length) process.exitCode = 1;
}
