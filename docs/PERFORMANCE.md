# Performance and virtual-user verification

## Version 5 record history and staff page transfers

The staff discussion and assessment-review endpoints previously decrypted the entire tenant ledger to read one case. The service now builds an in-memory routing index from authenticated audit events and verifies the relevant entries when reading a case. Each process rebuilds its index on startup and catches up on events written by other processes. This shifts some work to startup and uses memory proportional to the ledger size.

After building, run `node --experimental-sqlite scripts/measure-record-history.mjs`. The fixture has one completed fictional assessment, one discussion comment and 1,500 unrelated records in an in-memory SQLite database. Each operation runs five warm-ups and 30 measured reads. These Windows / Node 22.15.0 measurements exclude HTTP, TLS and disk I/O.

| Case read | Before p50 | After p50 | Before p95 | After p95 |
| --- | ---: | ---: | ---: | ---: |
| Discussion | 15.39 ms | 0.86 ms | 23.26 ms | 2.52 ms |
| Assessment review | 17.28 ms | 2.99 ms | 23.37 ms | 5.64 ms |

The private staff service also reuses immutable release assets in memory and serves gzip to clients that accept it. In this build the shared assessment JavaScript falls from 242,272 to 69,060 bytes on the wire, the stylesheet from 33,724 to 7,913 bytes, and the staff gateway JavaScript from 21,006 to 5,412 bytes. Requests still check the active identity. API responses retain `no-store` and are sent uncompressed.

## Earlier incident-workspace measurements

The shared API and browser tests run against temporary loopback services with fictional data. The reference platform was Windows with Node 22.15.0. The comparison starts at `b19b978` on `version-2`. Throughput and percentiles describe this machine and workload. Live traffic, network paths, disk latency, and organisation-sized backups can produce different results.

## Shared workspace

Run `npm ci`, `npm run build`, then `npm run perf:api` with OpenSSL on PATH. Use `npm run perf:api -- --legacy` to exercise the unversioned API in the same build. The harness creates temporary certificates and a database, starts a separate HTTPS service process, and connects 1, 8, and 24 virtual editors using distinct client certificates. It measures initial TLS handshakes separately. Each editor then repeats a five-request journey four times over a persistent connection.

The fixture starts with 256 fictional incident records of approximately 1.9 KB each. Every journey lists records, downloads a record, saves a revision, creates another record, and reads change history. Each run measures 660 warm requests plus 33 cold requests, checks each editor's final revision, and verifies all 388 records and 520 consecutive audit events at the end.

On a deployed instance, the browser Network panel shows both end-to-end request duration and the server's `app` timing for successful API calls. The latter covers gateway handling, including upload-body reads for writes and SQLite work. It ends before JSON response encoding. Comparing those values with TLS and transfer timing can help an operator locate delays using their own traffic.

| 24 concurrent editors | Original API, two runs | Updated legacy API, one run | Updated v1 API, two runs |
| --- | ---: | ---: | ---: |
| Mixed requests per second | 36–66 | 74 | 152–164 |
| Record list p95 | 545–947 ms | 248 ms | 63–99 ms |
| History p95 | 1,000–1,952 ms | 456 ms | 184–265 ms |
| Record download p95 | 152–539 ms | 616 ms | 33–70 ms |
| Revision save p95 | 302–533 ms | 3,479 ms | 310–1,334 ms |
| New record p95 | 959–1,367 ms | 370 ms | 316–1,353 ms |

The legacy routes return the entire tenant's collection. The operator interface uses v1's first 50 rows for each collection request and retrieves later pages on demand. Mean list response size fell from roughly 35.8 KB to 5.6 KB and history from 141.7 KB to 15.8 KB. Complete traversals are checked separately. Creation previously decrypted every historical event to find retired IDs. The service now checks an indexed lookup in the same write transaction. Durable writes still serialize in SQLite; the variation in write p95 prevents a claim of consistently faster writes.

A separate experiment alternated SQLite DELETE and TRUNCATE journal modes twice each with full synchronous durability. At 24 editors, TRUNCATE improved update p95 in both pairs. At eight editors, the second pair's update p95 rose from 121 to 365 ms and throughput fell from 171 to 134 requests/s. The application retains its existing DELETE journal mode.

A later local regression run hit the harness's 15-second request timeout at 24 editors while other host work was running. Two immediate isolated repeats passed every integrity check, at 151 and 145 requests/s. The cause of that timeout was not established. The workload results do not establish a production latency guarantee.

## Browser

Run `npm run perf:browser` after building. Set `CHROME_PATH` to a Chromium or Edge executable if needed. The harness runs three cohorts of four isolated browser users. Each user loads the landing page with an empty cache, returns with a warm cache, opens privacy operations and accountability, starts the guided incident, opens the reviewer form and edits a fictional description. The test confirms that the draft reflects the edits. The loopback fixture serves uncompressed assets with a one-hour cache and serves HTML with `no-store`. Each browser emulates a 4 Mbit/s connection with 30 ms latency.

| Edge journey on Windows | Original p50 / p95 | Updated p50 / p95 |
| --- | ---: | ---: |
| Cold document load | 2,347 / 2,456 ms | 1,031 / 1,230 ms |
| Warm document load | 612 / 702 ms | 548 / 725 ms |
| Open privacy operations | 25 / 36 ms | 21 / 31 ms |
| Start the guided incident | 54 / 65 ms | 31 / 35 ms |
| Open the reviewer form | 199 / 254 ms | 210 / 225 ms |
| Apply five edits and update the draft | 33 / 40 ms | 23 / 28 ms |

The original landing page fetched a 662,724-byte logo to display at up to 72 CSS pixels. The page now uses a 216-pixel, 60,340-byte rendition and builds the reviewer controls when needed. Cold transfer fell from 920,217 to 318,005 bytes and the initial document from 901 to 238 elements. Warm transfers were approximately 1.45 KB in both builds. Warm p95 increased by 23 ms and the median reviewer-open time increased by 11 ms. Document load uses the browser navigation entry. Interaction times cover synchronous event handling and draft updates.

## Version 5 shared assessment load

After building, run `npm run perf:assessments` with OpenSSL available. This uses a separate loopback HTTPS service, a temporary encrypted SQLite database and one client certificate per virtual person. First it saves 1,024 unrelated incidents. It then runs groups of 3, 12 and 24 staff across one, four and eight shared assessment cases. Each 52,342-byte case includes a completed fictional assessment and a second editable round.

Each group has an editor, an independent reviewer and a reader. In each of four journeys the editor saves an unrelated draft while the reviewer approves the completed round against the same revision. One operation receives HTTP 409. Its client rereads the record before retrying. A reviewer also compares the scope digest before retrying an approval. The editor records a handoff while the reader checks the current approval. The gate verifies every handoff and receipt, the updated draft, the final revision and exactly one current approval per case.

On 8 December 2026, the same harness and compiled validation library ran sequentially against Phase 5 commit `825d5cd` and the version 5 indexed audit reads on Windows with Node 22.15.0. At 24 people both runs processed 304 timed requests, including 32 expected conflicts, with zero unexpected HTTP responses. Throughput was 64.09 and 291.44 requests/s respectively.

| Successful operation, 24 staff | Phase 5 p95 | Indexed reads p95 |
| --- | ---: | ---: |
| Open workspace | 326.36 ms | 64.99 ms |
| Open assessment review | 346.72 ms | 71.56 ms |
| Read discussion | 360.87 ms | 67.62 ms |
| Save workspace | 285.57 ms | 80.10 ms |
| Approve assessment | 440.81 ms | 70.15 ms |
| Post handoff | 344.91 ms | 70.96 ms |
| Read updated approval | 369.63 ms | 73.69 ms |

Times cover warm HTTPS connections and JSON response parsing. The benchmark excludes identity generation and seeding. CI uses a 5,000 ms p95 ceiling per operation for this synthetic fixture. Deployment network latency, organisation data size and storage configuration need separate measurement.
