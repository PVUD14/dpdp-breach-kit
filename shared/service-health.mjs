const minute = 60_000;
const windowMinutes = 5;
const newBucket = start => ({start, requests:0, errors:0, conflicts:0, slow:0, aborted:0});

// Report service totals without retaining paths, request bodies or identities.
export function createServiceHealth(clock = Date.now) {
  const started = clock(), buckets = new Array(windowMinutes);
  let active = 0;
  function observe(req, res) {
    const begin = clock();
    active++;
    function complete() {
      res.removeListener("finish", complete);
      res.removeListener("close", complete);
      active--;
      const end = clock(), start = Math.floor(end / minute);
      const slot = start % windowMinutes;
      if (buckets[slot]?.start !== start) buckets[slot] = newBucket(start);
      const bucket = buckets[slot];
      bucket.requests++;
      if (!res.writableFinished) bucket.aborted++;
      else if (res.statusCode >= 500) bucket.errors++;
      else if (res.statusCode === 409) bucket.conflicts++;
      if (end - begin >= 1000) bucket.slow++;
    }
    res.once("finish", complete);
    res.once("close", complete);
  }
  function metrics() {
    const now = clock(), epoch = Math.floor(now / minute);
    const data = {requests:0, errors:0, conflicts:0, slow:0, aborted:0};
    for (const bucket of buckets) {
      if (bucket && bucket.start > epoch - windowMinutes && bucket.start <= epoch) {
        for (const key of Object.keys(data)) data[key] += bucket[key];
      }
    }
    return {windowMinutes, slowThresholdMs:1000, uptimeSeconds:Math.floor((now-started)/1000), active, ...data};
  }
  function handle(req, res, principal, checkReady) {
    if (!["/ops/live", "/ops/ready", "/ops/metrics"].includes(req.url)) return false;
    let status = 200, data;
    if (!principal.monitoring) { status = 403; data = {error:"Monitoring access required."}; }
    else if (req.method !== "GET") { status = 405; data = {error:"Use GET."}; }
    else if (req.url === "/ops/live") data = {live:true};
    else if (req.url === "/ops/metrics") data = metrics();
    else {
      try { checkReady(); data = {ready:true}; }
      catch { status = 503; data = {ready:false}; }
    }
    res.writeHead(status, {"Content-Type":"application/json", "Cache-Control":"no-store"});
    res.end(JSON.stringify(data));
    return true;
  }
  return {observe, handle};
}
