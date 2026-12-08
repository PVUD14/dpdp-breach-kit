// Run after npm run build. This benchmark only starts and contacts its own loopback service.
import assert from "node:assert/strict";
import { execFileSync, fork } from "node:child_process";
import { randomBytes, randomUUID, X509Certificate } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import https from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { configFromFile, sharedServer } from "../shared/server.mjs";

const stages = [1, 8, 24];
const assessmentLoad = process.argv.includes("--assessments");
const seedCount = assessmentLoad ? 1024 : 256;
const journeys = 4;
const legacy = process.argv.includes("--legacy");
const listPath = legacy ? "/api/records" : "/api/v1/records";
const historyPath = legacy ? "/api/history" : "/api/v1/history";
const recordPath = id => listPath + "/" + id;

async function createIdentities(dir) {
  const run = args => execFileSync("openssl", args, { cwd: dir, stdio: "pipe" });
  const load = file => readFile(join(dir, file));
  const keyArgs = ["-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256", "-nodes"];
  run(["req", "-x509", ...keyArgs, "-days", "1", "-subj", "/CN=DPDP load fixture CA", "-keyout", "ca.key", "-out", "ca.pem"]);
  const principals = [], clients = [], ca = await load("ca.pem");
  const maxUsers = Math.max(...stages);
  for (let i = 0; i <= maxUsers; i++) {
    const name = i === 0 ? "server" : "virtual-user-" + i;
    const usage = i === 0 ? "serverAuth" : "clientAuth";
    await writeFile(join(dir, "extensions"), "basicConstraints=CA:FALSE\nextendedKeyUsage=" + usage + "\nsubjectAltName=IP:127.0.0.1\n");
    run(["req", "-new", ...keyArgs, "-subj", "/CN=" + name, "-keyout", name + ".key", "-out", name + ".csr"]);
    run(["x509", "-req", "-in", name + ".csr", "-CA", "ca.pem", "-CAkey", "ca.key", "-CAcreateserial",
      "-days", "1", "-extfile", "extensions", "-out", name + ".pem"]);
    if (i === 0) continue;
    const cert = await load(name + ".pem"), key = await load(name + ".key");
    const role = assessmentLoad ? ["editor", "reviewer", "reader"][(i - 1) % 3] : "editor";
    principals.push({ actor: name, role, tenant: "fictional", fingerprint: new X509Certificate(cert).fingerprint256 });
    clients.push({ cert, key, ca });
  }
  await writeFile(join(dir, "storage.hex"), randomBytes(32).toString("hex"));
  const configPath = join(dir, "config.json");
  await writeFile(configPath, JSON.stringify({ tlsCert: "server.pem", tlsKey: "server.key", clientCA: "ca.pem",
    storageKey: "storage.hex", database: "synthetic.sqlite", retentionDays: 30, principals }));
  return { clients, configPath };
}

function exchange(port, agent, method, path, body, revision) {
  return new Promise((resolve, reject) => {
    const headers = { "X-Workspace-Client": "1", "Content-Type": "application/json" };
    if (revision !== undefined) headers["If-Match"] = '"' + revision + '"';
    const req = https.request({ host: "127.0.0.1", port, agent, method, path, headers, timeout: 15000 }, res => {
      const chunks = [];
      res.on("data", chunk => chunks.push(chunk));
      res.on("error", reject);
      res.on("end", () => {
        try {
          const bytes = Buffer.concat(chunks);
          resolve({ status: res.statusCode, value: JSON.parse(bytes.toString()), bytes: bytes.length });
        } catch (error) { reject(error); }
      });
    });
    req.on("error", reject);
    req.on("timeout", () => req.destroy(new Error("Loopback request timed out.")));
    req.end(body === undefined ? undefined : JSON.stringify(body));
  });
}

const ms = value => Number(value.toFixed(2));
function summarize(samples) {
  return Object.fromEntries(Object.entries(samples).map(([name, values]) => {
    const times = values.map(point => point.elapsed).sort((a, b) => a - b);
    const percentile = p => ms(times[Math.ceil(p * times.length) - 1]);
    const statuses = {};
    for (const point of values) statuses[point.status] = (statuses[point.status] ?? 0) + 1;
    return [name, { count: times.length, statuses, p50Ms: percentile(0.5), p95Ms: percentile(0.95),
      meanResponseBytes: Math.round(values.reduce((sum, point) => sum + point.bytes, 0) / times.length) }];
  }));
}

async function runStage(port, clients, count, fixtures, incident) {
  const samples = {};
  const agents = clients.slice(0, count).map(credentials => new https.Agent({ ...credentials, keepAlive: true, maxSockets: 1 }));
  async function request(agent, name, method, path, body, revision) {
    const start = performance.now();
    const response = await exchange(port, agent, method, path, body, revision);
    (samples[name] ??= []).push({ elapsed: performance.now() - start, status: response.status, bytes: response.bytes });
    assert.equal(response.status, 200, name + " failed with HTTP " + response.status);
    return response.value;
  }
  try {
    // Time handshakes separately so the warm virtual-user latency reflects a pooled connection.
    await Promise.all(agents.map((agent, i) => request(agent, "coldDetail", "GET", recordPath(fixtures[i].id))));
    const start = performance.now();
    await Promise.all(agents.map(async (agent, i) => {
      const fixture = fixtures[i];
      for (let j = 0; j < journeys; j++) {
        const listed = await request(agent, "list", "GET", listPath);
        assert.ok(listed.records.length && listed.records.every(entry => entry.id && entry.revision >= 1));
        const current = await request(agent, "detail", "GET", recordPath(fixture.id));
        assert.equal(current.revision, fixture.revision);
        assert.equal(current.data.incidentId, fixture.incidentId);
        current.data.description.nature = "Fictional load exercise " + count + "/" + i + "/" + j;
        const updated = await request(agent, "edit", "PUT", recordPath(fixture.id), current.data, current.revision);
        assert.equal(updated.revision, ++fixture.revision);
        const id = randomUUID();
        const created = await request(agent, "create", "PUT", recordPath(id), { ...incident, incidentId: id }, 0);
        assert.equal(created.id, id);
        assert.equal(created.revision, 1);
        const page = await request(agent, "history", "GET", historyPath);
        const history = legacy ? page : page.events;
        assert.ok(history.length && history.every(event => event.seq > 0 && event.action === "save"));
      }
    }));
    const elapsed = performance.now() - start, requests = count * journeys * 5;
    const operations = summarize(samples);
    console.log(JSON.stringify({ users: count, journeysPerUser: journeys, requests, wallMs: ms(elapsed),
      requestsPerSecond: ms(requests * 1000 / elapsed), operations }));
    return requests;
  } finally { for (const agent of agents) agent.destroy(); }
}

async function run() {
  const dir = await mkdtemp(join(tmpdir(), "dpdp-vu-"));
  let child, exit, seedAgent;
  try {
    const { clients, configPath } = await createIdentities(dir);
    const incident = JSON.parse(await readFile(new URL("../docs/tabletop/examples/scenario-2-storage-bucket.json", import.meta.url), "utf8"));
    child = fork(fileURLToPath(import.meta.url), ["serve", configPath], { stdio: ["ignore", "inherit", "inherit", "ipc"] });
    exit = once(child, "exit");
    const port = await Promise.race([once(child, "message").then(([port]) => port), exit.then(() => { throw Error("Service exited during startup."); })]);
    seedAgent = new https.Agent({ ...clients[0], keepAlive: true, maxSockets: 1 });
    const fixtures = [];
    for (let i = 0; i < seedCount; i++) {
      const id = randomUUID(), incidentId = "FICTIONAL-" + i;
      const seeded = await exchange(port, seedAgent, "PUT", recordPath(id), { ...incident, incidentId }, 0);
      assert.equal(seeded.status, 200);
      fixtures.push({ id, incidentId, revision: 1 });
    }
    console.log(JSON.stringify({ node: process.version, platform: process.platform, api: legacy ? "legacy" : "v1",
      initialRecords: seedCount, seedBytes: Buffer.byteLength(JSON.stringify(incident)) }));
    if (assessmentLoad) {
      const { runAssessmentLoad } = await import("./load-assessments.mjs");
      await runAssessmentLoad(port, clients, exchange, summarize);
      return;
    }
    for (const users of stages) await runStage(port, clients, users, fixtures, incident);
    async function allPages(path, field) {
      const items = [], seen = new Set();
      let cursor = null;
      do {
        const url = cursor === null ? path : path + "?after=" + encodeURIComponent(cursor);
        const page = await exchange(port, seedAgent, "GET", url);
        assert.equal(page.status, 200);
        items.push(...(legacy && field === "events" ? page.value : page.value[field]));
        cursor = legacy ? null : page.value.nextCursor;
        assert.ok(cursor === null || (cursor !== undefined && !seen.has(cursor)), "Cursor failed to advance.");
        seen.add(cursor);
      } while (cursor !== null);
      return items;
    }
    const records = await allPages(listPath, "records"), history = await allPages(historyPath, "events");
    const cycles = stages.reduce((a, b) => a + b) * journeys;
    assert.equal(new Set(records.map(record => record.id)).size, seedCount + cycles);
    assert.equal(records.length, seedCount + cycles);
    assert.equal(history.length, seedCount + cycles * 2);
    assert.ok(history.every((event, index) => event.seq === index + 1));
    for (const fixture of fixtures.slice(0, Math.max(...stages))) {
      const saved = await exchange(port, seedAgent, "GET", recordPath(fixture.id));
      assert.equal(saved.value.revision, fixture.revision);
      assert.equal(saved.value.data.incidentId, fixture.incidentId);
    }
    const database = await stat(join(dir, "synthetic.sqlite"));
    console.log(JSON.stringify({ verifiedRecords: records.length, verifiedAuditEvents: history.length, databaseBytes: database.size }));
  } finally {
    seedAgent?.destroy();
    if (child && child.exitCode === null && child.signalCode === null) { child.kill(); await exit; }
    await rm(dir, { recursive: true, force: true });
  }
}

if (process.argv[2] === "serve" && process.send) {
  const config = configFromFile(process.argv[3]);
  const validators = await import("../dist/dpdp-breach-core.js");
  const server = sharedServer(config, validators);
  server.listen(0, "127.0.0.1", () => process.send(server.address().port));
} else {
  await run();
}
