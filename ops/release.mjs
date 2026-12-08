import { randomUUID } from "node:crypto";
import { access, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const required = ["shared/server.mjs", "dist/dpdp-breach-core.js", "dist/shared/assessment.js", "dist/shared/assessment.css", "public/guide/assessment-sources.html", "ops/probe.mjs", "ops/verified-backup.mjs"];
function releaseDir(root, id) {
  if (!/^[a-f0-9]{40}$/.test(id ?? "")) throw Error("Use the full Git commit ID of the installed build.");
  return join(root, "releases", id);
}
export async function selectRelease(root, id) {
  const dir = releaseDir(root, id);
  for (const relative of required) await access(join(dir, relative));
  const pointer = join(root, "active.json"), staged = pointer + "." + randomUUID();
  try {
    await writeFile(staged, JSON.stringify({release:id}) + "\n", {flag:"wx",mode:0o644});
    await rename(staged, pointer);
  } finally { await rm(staged, {force:true}); }
}
export async function selectedRelease(root) {
  return releaseDir(root, JSON.parse(await readFile(join(root, "active.json"), "utf8")).release);
}

async function main() {
  const [command, rootArg, argument] = process.argv.slice(2);
  if (!rootArg || !argument) throw Error("Usage: release.mjs select|serve|portal|backup|probe ROOT COMMIT_OR_CONFIG");
  const root = resolve(rootArg);
  if (command === "select") return selectRelease(root, argument);
  const dir = await selectedRelease(root);
  const code = relative => import(pathToFileURL(join(dir, relative)).href);
  if (command === "serve") {
    const {configFromFile, sharedServer} = await code("shared/server.mjs");
    const config = configFromFile(argument), validators = await code("dist/dpdp-breach-core.js");
    const server = sharedServer(config, validators);
    server.listen(config.port, config.host);
    for (const signal of ["SIGTERM", "SIGINT"]) process.once(signal, () => server.close());
  } else if (command === "portal") {
    const {startPortal} = await code("portal/server.mjs");
    const server = await startPortal(argument);
    for (const signal of ["SIGTERM", "SIGINT"]) process.once(signal, () => server.close());
  } else if (command === "backup") {
    const {verifiedBackup} = await code("ops/verified-backup.mjs");
    console.log(JSON.stringify(await verifiedBackup(argument)));
  } else if (command === "probe") {
    const {probe} = await code("ops/probe.mjs"), result = await probe(argument);
    console.log(JSON.stringify(result));
    if (result.alerts.length) process.exitCode = 1;
  } else throw Error("Unknown operation.");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.umask(0o077);
  await main();
}
