import { DatabaseSync } from "node:sqlite";
import { randomBytes, createCipheriv, createDecipheriv } from "node:crypto";
import { createReadStream, createWriteStream, readFileSync } from "node:fs";
import { appendFile, link, mkdtemp, open, rm, rmdir, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { pipeline } from "node:stream/promises";
import { decodeKey, openStore } from "./store.mjs";

const magic = Buffer.from("DPSTORE1");

export async function archive(operation, input, output, archiveKey, storageKey) {
  if (!["backup","restore"].includes(operation)) throw Error("Use backup or restore.");
  const dir = await mkdtemp(join(dirname(resolve(output)), ".shared-records-"));
  const dbFile = join(dir,"snapshot.sqlite"), encrypted = join(dir,"archive.bin");
  try {
    if (operation === "backup") {
      const source = new DatabaseSync(input,{readOnly:true});
      try { source.prepare("VACUUM INTO ?").run(dbFile); } finally { source.close(); }
      const nonce = randomBytes(12), cipher = createCipheriv("aes-256-gcm",archiveKey,nonce);
      cipher.setAAD(magic);
      await writeFile(encrypted,Buffer.concat([magic,nonce]),{flag:"wx",mode:0o600});
      await pipeline(createReadStream(dbFile),cipher,createWriteStream(encrypted,{flags:"a"}));
      await appendFile(encrypted,cipher.getAuthTag()); await link(encrypted,output);
    } else {
      const handle = await open(input,"r"), size = (await stat(input)).size, header = Buffer.alloc(20), tag = Buffer.alloc(16);
      try {
        if (size <= 36) throw Error("Invalid backup header.");
        await handle.read(header,0,20,0); await handle.read(tag,0,16,size-16);
      } finally { await handle.close(); }
      if (!header.subarray(0,8).equals(magic)) throw Error("Invalid backup format.");
      const decipher = createDecipheriv("aes-256-gcm",archiveKey,header.subarray(8));
      decipher.setAAD(magic); decipher.setAuthTag(tag);
      await pipeline(createReadStream(input,{start:20,end:size-17}),decipher,createWriteStream(dbFile,{flags:"wx",mode:0o600}));
      const test = new DatabaseSync(dbFile,{readOnly:true});
      try {
        if (test.prepare("PRAGMA integrity_check").get().integrity_check !== "ok" ||
            test.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table' AND name IN ('records','events')").get().n !== 2) throw Error("Backup database is invalid.");
      } finally { test.close(); }
      openStore(dbFile,storageKey,1).close();
      await link(dbFile,output);
    }
  } finally {
    for (const file of [dbFile,dbFile+"-journal",encrypted]) await rm(file,{force:true});
    await rmdir(dir);
  }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.umask(0o077);
  const [, ,command,input,output,archiveKeyPath,storageKeyPath] = process.argv;
  const getKey = path => decodeKey(readFileSync(path,"utf8"));
  await archive(command,input,output,getKey(archiveKeyPath),command === "restore" ? getKey(storageKeyPath) : undefined);
}
