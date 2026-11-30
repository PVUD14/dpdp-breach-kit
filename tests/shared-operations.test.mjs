import { spawnSync } from "node:child_process";
import { it } from "vitest";

const hasOpenSSL = spawnSync("openssl", ["version"], { encoding: "utf8" }).status === 0;
it.skipIf(!hasOpenSSL && process.platform === "win32")("exercises the optional mutual-TLS service and recovery with temporary identities", () => {
  const result = spawnSync(process.execPath, ["--experimental-sqlite", "--test", "tests/shared-operations.mjs"], {
    encoding: "utf8", timeout: 90_000,
  });
  if (result.status !== 0) throw Error(result.error?.message ?? (result.stdout + result.stderr));
}, 100_000);
