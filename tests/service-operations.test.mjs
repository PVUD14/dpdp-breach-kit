import { it, expect } from "vitest";
import { EventEmitter } from "node:events";
import { randomBytes, randomUUID, createHash } from "node:crypto";
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { openStore } from "../shared/store.mjs";
import { archive } from "../shared/backup.mjs";
import { createServiceHealth } from "../shared/service-health.mjs";
import { verifiedBackup } from "../ops/verified-backup.mjs";
import { selectRelease, selectedRelease } from "../ops/release.mjs";

it("verifies an encrypted archive before publishing and restores revisions and holds", async () => {
  const dir = await mkdtemp(join(tmpdir(), "dpdp-verify-"));
  try {
    const target = join(dir, "archives");
    await mkdir(target);
    const database = join(dir, "records.sqlite"), key = randomBytes(32), backupKey = randomBytes(32);
    await writeFile(join(dir, "storage.hex"), key.toString("hex"));
    await writeFile(join(dir, "backup.hex"), backupKey.toString("hex"));
    const config = join(dir, "policy.json");
    await writeFile(config, JSON.stringify({database, archiveDirectory:target, storageKey:"storage.hex", backupKey:"backup.hex"}));
    const actor = {actor:"synthetic",role:"custodian",tenant:"fixture",fingerprint:"fixture"};
    const id = randomUUID(), source = openStore(database,key,365);
    try {
      source.write(actor,id,0,"save",{incidentId:"fictional"});
      source.write(actor,id,1,"hold",{evidence:"fictional"});
      const result = await verifiedBackup(config);
      const payload = await readFile(join(target, result.archive));
      expect(createHash("sha256").update(payload).digest("hex")).toBe(result.sha256);
      expect(payload.includes(Buffer.from("SQLite format"))).toBe(false);
      const recovered = join(dir,"recovered.sqlite");
      await archive("restore",join(target,result.archive),recovered,backupKey,key);
      const reopened = openStore(recovered,key,365);
      try {
        expect(reopened.read("fixture",id)).toMatchObject({revision:2,held:true,data:{incidentId:"fictional"}});
        expect(reopened.history("fixture").map(e => e.action)).toEqual(["save","hold"]);
      } finally { reopened.close(); }
      await writeFile(join(dir,"storage.hex"),randomBytes(32).toString("hex"));
      await expect(verifiedBackup(config)).rejects.toThrow();
      expect(await readdir(target)).toEqual([result.archive]);
      expect(source.read("fixture",id).revision).toBe(2);
    } finally { source.close(); }
  } finally { await rm(dir,{recursive:true,force:true}); }
});

it("selects built release IDs atomically and can roll back without touching persistent data", async () => {
  const root = await mkdtemp(join(tmpdir(),"dpdp-releases-"));
  try {
    const a = "a".repeat(40), b = "b".repeat(40);
    const assets = ["shared/server.mjs","dist/dpdp-breach-core.js","dist/shared/assessment.js","dist/shared/assessment.css","public/guide/assessment-sources.html","ops/probe.mjs","ops/verified-backup.mjs"];
    for (const id of [a,b]) {
      const dir = join(root,"releases",id);
      for(const area of ["shared","dist/shared","public/guide","ops"]) await mkdir(join(dir,area),{recursive:true});
      for(const asset of assets) await writeFile(join(dir,asset),"fixture");
    }
    const liveData = join(root,"private-data");
    await writeFile(liveData,"existing state");
    for (const id of [a,b,a]) {
      await selectRelease(root,id);
      expect(await selectedRelease(root)).toBe(join(root,"releases",id));
    }
    await expect(selectRelease(root,"../invalid")).rejects.toThrow();
    await expect(selectRelease(root,"c".repeat(40))).rejects.toThrow();
    expect(await selectedRelease(root)).toBe(join(root,"releases",a));
    expect(await readFile(liveData,"utf8")).toBe("existing state");
  } finally { await rm(root,{recursive:true,force:true}); }
});

it("reports only aggregate events, honors readiness failure and ages out old alerts", () => {
  let now = 0;
  const health = createServiceHealth(() => now);
  const res = Object.assign(new EventEmitter(),{statusCode:409,writableFinished:true});
  health.observe({url:"/case/sensitive-reference"},res);
  now = 1002; res.emit("finish"); res.emit("close");
  const check = (url, monitor, ready=() => true) => {
    const result = {};
    health.handle({url,method:"GET"}, {writeHead:status => result.status=status, end:text => result.body=JSON.parse(text)}, {monitoring:monitor}, ready);
    return result;
  };
  expect(check("/ops/metrics",true).body).toMatchObject({active:0,requests:1,conflicts:1,slow:1});
  expect(JSON.stringify(check("/ops/metrics",true))).not.toContain("sensitive-reference");
  expect(check("/ops/metrics",false).status).toBe(403);
  expect(check("/ops/live",true).body.live).toBe(true);
  expect(check("/ops/ready",true,() => {throw Error("internal storage detail");})).toEqual({status:503,body:{ready:false}});
  now = 360_000;
  expect(check("/ops/metrics",true).body.requests).toBe(0);
});
