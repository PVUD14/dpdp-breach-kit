import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { link, mkdtemp, readFile, rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { archive } from "../shared/backup.mjs";
import { decodeKey } from "../shared/store.mjs";

export async function verifiedBackup(policyPath) {
  const dir = dirname(resolve(policyPath));
  const policy = JSON.parse(await readFile(policyPath, "utf8"));
  const path = field => resolve(dir, policy[field]);
  const readKey = async field => decodeKey(await readFile(path(field), "utf8"));
  const archiveKey = await readKey("backupKey"), storageKey = await readKey("storageKey");
  if (archiveKey.equals(storageKey)) throw Error("Configure separate archive and storage keys.");
  const dest = path("archiveDirectory"), staging = await mkdtemp(join(dest, ".verify-"));
  const name = new Date().toISOString().replaceAll(":", "-") + "-" + randomUUID() + ".enc";
  try {
    const candidate = join(staging, "candidate.enc");
    await archive("backup", path("database"), candidate, archiveKey);
    await archive("restore", candidate, join(staging, "rehearsal.sqlite"), archiveKey, storageKey);
    const hash = createHash("sha256");
    for await (const chunk of createReadStream(candidate)) hash.update(chunk);
    await link(candidate, join(dest, name));
    return {archive:name, sha256:hash.digest("hex"), verifiedAt:new Date().toISOString()};
  } finally {
    await rm(staging, {recursive:true, force:true});
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.umask(0o077);
  console.log(JSON.stringify(await verifiedBackup(process.argv[2])));
}
