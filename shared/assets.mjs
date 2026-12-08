import { readFile } from "node:fs/promises";
import { promisify } from "node:util";
import { gzip } from "node:zlib";
import { RequestError } from "./store.mjs";

const compress = promisify(gzip);
function acceptsGzip(header = "") {
  const weights = new Map();
  for (const item of header.toLowerCase().split(",")) {
    const match = /^\s*(gzip|\*)\s*(?:;\s*q\s*=\s*(0(?:\.\d{0,3})?|1(?:\.0{0,3})?))?\s*$/.exec(item);
    if (match) weights.set(match[1],Number(match[2] ?? 1));
  }
  return (weights.get("gzip") ?? weights.get("*") ?? 0) > 0;
}

// Release files are immutable for the lifetime of a running service.
export function serveReleaseAssets(manifest) {
  const cached = new Map();
  async function load(path,file) {
    try {
      const bytes = await readFile(file);
      return {bytes,gzip:null};
    } catch (error) {
      cached.delete(path);
      if (error.code === "ENOENT") throw new RequestError(503,"Build the application before opening the shared workspace.");
      throw error;
    }
  }
  return async (req,res) => {
    const entry = manifest.get(req.url);
    if (req.method !== "GET" || !entry) return false;
    const [file,type] = entry;
    if (!cached.has(req.url)) cached.set(req.url,load(req.url,file));
    const asset = await cached.get(req.url);
    let body = asset.bytes;
    if (acceptsGzip(req.headers["accept-encoding"])) {
      asset.gzip ??= compress(asset.bytes).catch(error => {asset.gzip = null; throw error;});
      body = await asset.gzip;
      res.setHeader("Content-Encoding","gzip");
    }
    res.setHeader("Vary","Accept-Encoding");
    res.setHeader("Content-Type",type);
    res.setHeader("Content-Length",body.length);
    res.end(body);
    return true;
  };
}
