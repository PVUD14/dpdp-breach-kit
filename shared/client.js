const el = id => document.getElementById(id);
let maxBytes = 1_000_000;
let checkoutGeneration = 0;
let recordsRequest = 0, historyRequest = 0;
let recordsCursor = null, historyCursor = null;
let reviewCheckout = null, reviewRequest = 0;
let executionView = null, executionRequest = 0;
let noticeView = null, noticeRequest = 0;
function resetReview() {
  reviewRequest++; reviewCheckout = null; el("review-actions").disabled = true; el("export-reviews").disabled = true;
  el("review-assessment").replaceChildren(); el("review-content").textContent = ""; el("review-receipts").textContent = "";
  el("review-identity").textContent = ""; el("review-note").value = "";
}
function resetCheckout() {
  resetNotices(); resetExecution();
  resetReview();
  checkoutGeneration++;
  el("reference").value = "";
  el("file").value = "";
}
el("records").addEventListener("change", resetCheckout);
el("reference").addEventListener("input", () => { checkoutGeneration++; el("file").value = ""; resetReview(); resetExecution(); resetNotices(); });
const say = message => { el("status").textContent = message; };
async function api(path, options={}) {
  const generation = checkoutGeneration;
  const response = await fetch("/api/v1/" + path,{...options,headers:{"X-Workspace-Client":"1",...options.headers}});
  const value = await response.json();
  if (!response.ok) {
    if (response.status === 409 && generation === checkoutGeneration) resetCheckout();
    throw Error(value.error || "Request failed.");
  }
  return value;
}
function on(id, fn) { el(id).addEventListener("click", async () => { try { await fn(); } catch (error) { say(error.message); } }); }
function pagePath(collection, cursor) {
  return cursor ? collection + "?after=" + encodeURIComponent(cursor) : collection;
}
function recordOption(row) {
  const option = new Option(row.id + " · revision " + row.revision + " · " + (row.held ? "on hold" : "expires " + row.expires),row.id);
  option.dataset.expiry = row.expires ?? "";
  return option;
}
async function refresh(cursor = null) {
  const request = ++recordsRequest;
  const {role,tenant,maxRecordBytes,records,nextCursor} = await api(pagePath("records", cursor));
  if (request !== recordsRequest) return;
  const selection = el("records"), selected = selection.value;
  recordsCursor = nextCursor;
  el("more-records").disabled = !recordsCursor;
  maxBytes = maxRecordBytes;
  el("identity").textContent = tenant + " · " + role;
  el("editing").disabled = !["editor", "custodian"].includes(role); el("policy").disabled = role !== "custodian";
  selection.replaceChildren(...records.map(recordOption));
  const previous = records.find(r => r.id === selected);
  if (previous) selection.value = selected;
  if (el("reference").value && (!previous || el("reference").value !== previous.id + "@" + previous.revision)) resetCheckout();
  if (reviewCheckout && (!previous || reviewCheckout.revision !== previous.revision)) resetReview();
  if (executionView && (!previous || executionView.role !== role || executionView.revision !== previous.revision)) resetExecution();
  if (noticeView && (!previous || noticeView.role !== role || noticeView.revision !== previous.revision)) resetNotices();
}
function reference() {
  const parts = el("reference").value.trim().split(/\s*@\s*/);
  if (parts.length !== 2 || parts[0] !== el("records").value || !/^[1-9][0-9]*$/.test(parts[1])) throw Error("Select the matching record and enter the reference from your download.");
  return parts;
}
async function upload() {
  const file = el("file").files[0]; if (!file || file.size > maxBytes) throw Error("Choose a JSON backup within the configured upload limit (" + maxBytes + " bytes).");
  return file.text();
}
async function write(id,revision,operation,body) {
  const generation = checkoutGeneration;
  const result = await api("records/" + id + (operation ? "/" + operation : ""),{method:operation ? "POST":"PUT",
    headers:{"Content-Type":"application/json","If-Match":'"'+revision+'"'},body});
  if (generation === checkoutGeneration) {
    recordsRequest++;
    const selection = el("records");
    const previous = Array.from(selection.options).find(option => option.value === id);
    resetCheckout();
    if (result.purged) previous?.remove();
    else {
      const option = recordOption(result);
      if (previous) previous.replaceWith(option);
      else {
        selection.querySelector("[data-created]")?.remove();
        selection.prepend(option);
      }
      if (!previous || previous.hasAttribute("data-created")) option.dataset.created = "";
      selection.value = id;
      el("reference").value = id + "@" + result.revision;
    }
  }
  say("Saved revision " + result.revision + ".");
}
on("refresh",refresh);
on("more-records",async () => {
  if (recordsCursor) { resetCheckout(); await refresh(recordsCursor); }
});
on("download",async () => {
  const selected = el("records").value;
  if (!selected) throw Error("Select a record first.");
  resetCheckout();
  const generation = checkoutGeneration;
  const row = await api("records/" + selected);
  if (generation !== checkoutGeneration || el("records").value !== selected) return;
  el("file").value = "";
  el("reference").value = row.id + "@" + row.revision;
  const url = URL.createObjectURL(new Blob([JSON.stringify(row.data,null,2)],{type:"application/json"}));
  const link = document.createElement("a"); link.href = url; link.download = row.id + "-rev" + row.revision + ".json"; link.click();
  setTimeout(() => URL.revokeObjectURL(url),1000); say("Download requested. Keep the revision reference.");
});
on("create",async () => write(crypto.randomUUID(),0,"",await upload()));
on("update",async () => {
  const [id,revision] = reference(), generation = checkoutGeneration;
  const content = await upload();
  if (generation !== checkoutGeneration) throw Error("Checkout changed. Select the reconciled file again.");
  await write(id,revision,"",content);
});
for (const kind of ["hold","release","retain","purge"]) on(kind,async () => {
  const [id,revision] = reference();
  if (kind === "purge" && !confirm("Permanently purge this expired record?")) return;
  await write(id,revision,kind,JSON.stringify({evidence:el("evidence").value,expires:el("expiry").value}));
});
async function showHistory(cursor = null) {
  const request = ++historyRequest;
  const {events,nextCursor} = await api(pagePath("history",cursor));
  if (request !== historyRequest) return;
  historyCursor = nextCursor;
  el("more-history").disabled = !historyCursor;
  el("history").textContent = events.map(r => [r.seq,r.at,r.actor,r.role,r.action,r.id,r.revision,r.evidence].join(" · ")).join("\n") || "No changes recorded.";
}
on("audit",showHistory);
on("more-history",async () => { if (historyCursor) await showHistory(historyCursor); });
function selectedReviewAllowed() {
  const selected = reviewCheckout?.assessments.find(a => a.id === el("review-assessment").value);
  return Boolean(selected && (selected.canReview ?? reviewCheckout.canReview));
}
function showReview() {
  const selected = reviewCheckout?.assessments.find(a => a.id === el("review-assessment").value);
  el("review-content").textContent = selected ? JSON.stringify({ scopeVersion:selected.scopeVersion, scopeHash:selected.scopeHash, scopedRevision:selected.scopedRevision, independent:selected.independent, blockers:selected.blockers, assessment:selected.run }, null, 2) : "No assessment rounds in this record.";
  el("review-actions").disabled = !selectedReviewAllowed();
  el("review-note").value = "";
}
el("review-assessment").addEventListener("change", showReview);
on("load-review", async () => {
  const id = el("records").value; if (!id) throw Error("Select a privacy workspace first.");
  resetReview(); const request = ++reviewRequest;
  const data = await api("records/" + id + "/assessment-review");
  if (request !== reviewRequest || el("records").value !== id) return;
  reviewCheckout = data;
  el("review-identity").textContent = data.identity.actor + " · " + data.identity.role + " · certificate " + data.identity.fingerprint + " · revision " + data.revision +
    (data.held ? " · on hold" : data.independent ? "" : " · reviewer must differ from the last person who changed the reviewed scope");
  el("review-assessment").replaceChildren(...data.assessments.map(a => new Option(a.title, a.id)));
  el("review-receipts").textContent = data.receipts.length ? JSON.stringify(data.receipts, null, 2) : "No authenticated review decisions recorded.";
  el("export-reviews").disabled = false; showReview();
});
on("submit-review", async () => {
  const data = reviewCheckout, assessmentId = el("review-assessment").value;
  if (!data || data.id !== el("records").value || !selectedReviewAllowed() || !assessmentId) throw Error("Load the assessment with an independent reviewer identity first.");
  const note = el("review-note").value.trim(); if (!note) throw Error("Enter the review conclusion.");
  const request = reviewRequest;
  el("review-actions").disabled = true;
  try {
    const result = await api("records/" + data.id + "/assessment-review", { method: "POST", headers: { "Content-Type": "application/json", "If-Match": '"' + data.revision + '"' },
      body: JSON.stringify({ assessmentId, decision: el("review-decision").value, note }) });
    if (request !== reviewRequest) return;
    resetCheckout(); await refresh();
    say("Authenticated review recorded at revision " + result.revision + ". Load assessment again to view its receipt.");
  } finally { if (request === reviewRequest) el("review-actions").disabled = !selectedReviewAllowed(); }
});
on("export-reviews", () => {
  if (!reviewCheckout) throw Error("Load an assessment first.");
  const data = { recordId: reviewCheckout.id, recordRevision: reviewCheckout.revision, contentHash: reviewCheckout.contentHash, receipts: reviewCheckout.receipts,
    verification: "This downloaded JSON is an editable copy. Verify decisions against the live shared service audit history." };
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
  const link = document.createElement("a"); link.href = url; link.download = "assessment-review-receipts.json"; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
});
const executionLabels = {withdraw:"Withdrawal", correct:"Correction", erase:"Erasure"};
function instructionLabel(item) {
  return (executionLabels[item.kind] || item.kind) + " · " + item.destination + " · " + item.subjectRef + " · " + item.purposeId;
}
function resetExecution() {
  executionRequest++; executionView = null;
  for (const id of ["exec-candidate","exec-job"]) el(id).replaceChildren();
  for (const id of ["exec-name","exec-reference"]) el(id).value = "";
  for (const id of ["exec-details","exec-receipt","execution-status"]) el(id).textContent = "";
  el("queue-controls").disabled = el("execution-controls").disabled = true;
  el("exec-name-field").hidden = el("exec-reference-field").hidden = true;
}
function executionControls() {
  if (!executionView) return;
  const {role, held, jobs, candidates} = executionView;
  const candidate = candidates[el("exec-candidate").selectedIndex], job = jobs.find(j => j.key === el("exec-job").value);
  const editor = role === "editor" || role === "custodian";
  el("queue-controls").disabled = held || !editor || !candidate;
  el("exec-name-field").hidden = candidate?.kind !== "correct";
  el("execution-controls").disabled = !job;
  el("exec-details").textContent = job ? "Status: " + job.state + " · source " + job.sourceId + " · queued by " + job.queuedBy +
    (job.input?.name ? " · corrected name: " + job.input.name : "") : "No instructions are queued.";
  el("exec-receipt").textContent = job?.reference ? "Provider reference: " + job.reference : "";
  el("exec-approve").disabled = held || !["reviewer","custodian"].includes(role) || job?.state !== "queued";
  el("exec-dispatch").disabled = held || !editor || job?.state !== "approved";
  el("exec-cancel").disabled = held || !editor || !["queued","approved"].includes(job?.state);
  const reconcile = !held && editor && ["running","uncertain"].includes(job?.state);
  el("exec-reference-field").hidden = !reconcile;
  el("exec-reconcile").disabled = !reconcile;
}
function showExecution(id, data, previousKey) {
  executionView = {...data,id};
  el("exec-candidate").replaceChildren(...data.candidates.map((c,i) => new Option(instructionLabel(c) + " · " + c.sourceId,String(i))));
  el("exec-job").replaceChildren(...data.jobs.map(j => new Option(instructionLabel(j) + " · " + j.state,j.key)));
  if (data.jobs.some(j => j.key === previousKey)) el("exec-job").value = previousKey;
  el("execution-status").textContent = "Revision " + data.revision + " · " + data.candidates.length + " eligible instructions · " + data.jobs.length + " queued or processed." + (data.held ? " This workspace is on hold." : "");
  executionControls();
}
el("exec-candidate").addEventListener("change", () => { el("exec-name").value = ""; executionControls(); });
el("exec-job").addEventListener("change", () => { el("exec-reference").value = ""; executionControls(); });
on("load-execution", async () => {
  const id = el("records").value;
  if (!id) throw Error("Select a privacy workspace first.");
  resetExecution();
  const request = executionRequest;
  const data = await api("records/" + id + "/execution");
  if (request === executionRequest && el("records").value === id) showExecution(id,data);
});
function updateRecordRevision(id, data) {
  recordsRequest++; resetCheckout();
  const option = el("records").selectedOptions[0];
  option.text = recordOption({id,revision:data.revision,expires:option.dataset.expiry,held:data.held}).text;
}
function postRevision(path,revision,body) {
  return api(path,{method:"POST",headers:{"Content-Type":"application/json","If-Match":'"'+revision+'"'},body:JSON.stringify(body)});
}
async function execute(action) {
  const view = executionView;
  if (!view || view.id !== el("records").value) throw Error("Load the selected workspace's actions first.");
  const request = ++executionRequest, key = el("exec-job").value;
  let body;
  if (action === "queue") {
    const candidate = view.candidates[el("exec-candidate").selectedIndex];
    if (!candidate) throw Error("Choose an eligible instruction.");
    const {kind, sourceId, purposeId, destination} = candidate;
    body = {action, kind, sourceId, purposeId, destination};
    if (kind === "correct") {
      const name = el("exec-name").value.trim(); if (!name) throw Error("Enter the corrected name.");
      body.input = {name};
    }
  } else {
    if (!key) throw Error("Choose a queued instruction.");
    body = {action,key};
    if (action === "reconcile" && el("exec-reference").value.trim()) body.reference = el("exec-reference").value.trim();
  }
  el("queue-controls").disabled = el("execution-controls").disabled = true;
  try {
    const data = await postRevision("records/" + view.id + "/execution",view.revision,body);
    if (request !== executionRequest || el("records").value !== view.id) return;
    updateRecordRevision(view.id,data);
    showExecution(view.id,data,key);
    say("Instruction status refreshed at revision " + data.revision + ".");
  } catch (error) {
    if (request === executionRequest) resetExecution();
    throw Error(error.message + " Load actions again to check the recorded outcome.");
  }
}
for (const action of ["queue","approve","dispatch","reconcile","cancel"]) on("exec-"+action, () => execute(action));
function resetNotices() {
  noticeRequest++; noticeView = null;
  for (const id of ["notice-candidate","notice-job"]) el(id).replaceChildren();
  for (const id of ["notice-status","notice-preview-info","notice-preview","notice-details","notice-wording","notice-receipt"]) el(id).textContent = "";
  el("notice-controls").disabled = el("notice-queue-controls").disabled = true;
}
function describeNotice(item) {
  return item.noticeId + " · " + item.version + " · " + item.language + " · " + item.group + " · " + item.channel;
}
function noticeControls() {
  if (!noticeView) return;
  const {role,held,candidates,jobs} = noticeView;
  const candidate = candidates[el("notice-candidate").selectedIndex], job = jobs.find(j => j.key === el("notice-job").value);
  const editor = ["editor","custodian"].includes(role), reviewer = ["reviewer","custodian"].includes(role);
  el("notice-queue-controls").disabled = !candidate;
  el("notice-queue").disabled = held || !editor;
  el("notice-preview-info").textContent = candidate ? "Reviewed by " + candidate.reviewer + " · " + candidate.targeted + " intended recipients" : "";
  el("notice-preview").textContent = candidate?.wording || "";
  el("notice-controls").disabled = !job;
  el("notice-details").textContent = job ? job.state + " · " + job.targeted + " intended recipients · queued by " + job.queuedBy + (job.approvedBy ? " · approved by " + job.approvedBy : "") : "No deliveries recorded.";
  el("notice-wording").textContent = job?.wording || "";
  el("notice-approve").disabled = held || !reviewer || job?.state !== "queued";
  el("notice-cancel").disabled = held || !editor || !["queued","approved"].includes(job?.state);
  el("notice-dispatch").disabled = held || !editor || job?.state !== "approved";
  el("notice-reconcile").disabled = held || !editor || !["uncertain","running"].includes(job?.state);
  const observed = job?.state === "uncertain" && job.observedReceipt;
  const outcome = job?.outcome ?? observed?.outcome;
  const receipt = [];
  if (observed) receipt.push("The provider reported a result. Staff must reconcile it with the current incident.");
  const reference = job?.reference ?? observed?.reference;
  if (reference) receipt.push("Provider reference " + reference);
  if (outcome) {
    receipt.push(outcome.delivered + " delivered",outcome.failed + " failed",
      (outcome.targeted - outcome.delivered - outcome.failed) + " unknown",outcome.retries + " retries",
      "first sent " + outcome.firstSentAt,"as of " + outcome.at);
  } else if (job && ["running","uncertain"].includes(job.state)) receipt.push(job.targeted + " recipient outcomes awaiting provider confirmation.");
  el("notice-receipt").textContent = receipt.join(" · ");
}
function showNotices(id,data,selected) {
  noticeView = {...data,id};
  el("notice-candidate").replaceChildren(...data.candidates.map((c,i) => new Option(describeNotice(c),String(i))));
  el("notice-job").replaceChildren(...data.jobs.map(j => new Option(describeNotice(j) + " · " + j.state,j.key)));
  if (data.jobs.some(j => j.key === selected)) el("notice-job").value = selected;
  el("notice-status").textContent = "Revision " + data.revision + " · " + data.candidates.length + " eligible notice routes · " + data.jobs.length + " deliveries." + (data.held ? " This incident is on hold." : "");
  noticeControls();
}
for (const id of ["notice-candidate","notice-job"]) el(id).addEventListener("change",noticeControls);
on("load-notices", async () => {
  const id = el("records").value;
  if (!id) throw Error("Select an incident first.");
  resetNotices(); const request = noticeRequest;
  const data = await api("records/" + id + "/notice-delivery");
  if (request === noticeRequest && el("records").value === id) showNotices(id,data);
});
async function changeNotice(action) {
  const view = noticeView;
  if (!view || view.id !== el("records").value) throw Error("Load the selected incident's deliveries first.");
  const candidate = view.candidates[el("notice-candidate").selectedIndex], job = view.jobs.find(j => j.key === el("notice-job").value);
  if (action === "queue" ? !candidate : !job) throw Error("Choose a notice or delivery.");
  if (action === "dispatch" && !confirm("Send notice " + job.version + " in " + job.language + " to " + job.targeted + " intended recipients in " + job.group + " via " + job.channel + "?")) return;
  const body = action === "queue" ? {action,noticeId:candidate.noticeId,routeId:candidate.routeId} : {action,key:job.key};
  const request = ++noticeRequest;
  el("notice-queue-controls").disabled = el("notice-controls").disabled = true;
  try {
    const data = await postRevision("records/" + view.id + "/notice-delivery",view.revision,body);
    if (request !== noticeRequest || el("records").value !== view.id) return;
    updateRecordRevision(view.id,data);
    const selected = action === "queue" ? data.jobs.find(j => j.noticeId === candidate.noticeId && j.routeId === candidate.routeId) : job;
    showNotices(view.id,data,selected?.key);
    say("Notice delivery refreshed at revision " + data.revision + ".");
  } catch (error) {
    if (request === noticeRequest) resetNotices();
    throw Error(error.message + " Load deliveries again to check the recorded outcome.");
  }
}
for (const action of ["queue","approve","cancel","dispatch","reconcile"]) on("notice-"+action,() => changeNotice(action));
refresh().catch(error => say(error.message));
