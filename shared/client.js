const el = id => document.getElementById(id);
let maxBytes = 1_000_000;
let checkoutGeneration = 0;
let recordsRequest = 0, historyRequest = 0;
let recordsCursor = null, historyCursor = null;
function resetCheckout() {
  checkoutGeneration++;
  el("reference").value = "";
  el("file").value = "";
}
el("records").addEventListener("change", resetCheckout);
el("reference").addEventListener("input", () => { checkoutGeneration++; el("file").value = ""; });
const say = message => { el("status").textContent = message; };
async function api(path, options={}) {
  const response = await fetch("/api/v1/" + path,{...options,headers:{"X-Workspace-Client":"1",...options.headers}});
  const value = await response.json();
  if (!response.ok) {
    if (response.status === 409) resetCheckout();
    throw Error(value.error || "Request failed.");
  }
  return value;
}
function on(id, fn) { el(id).addEventListener("click", async () => { try { await fn(); } catch (error) { say(error.message); } }); }
function pagePath(collection, cursor) {
  return cursor ? collection + "?after=" + encodeURIComponent(cursor) : collection;
}
function recordOption(row) {
  return new Option(row.id + " · revision " + row.revision + " · " + (row.held ? "on hold" : "expires " + row.expires),row.id);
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
  el("editing").disabled = role === "reader"; el("policy").disabled = role !== "custodian";
  selection.replaceChildren(...records.map(recordOption));
  const previous = records.find(r => r.id === selected);
  if (previous) selection.value = selected;
  if (el("reference").value && (!previous || el("reference").value !== previous.id + "@" + previous.revision)) resetCheckout();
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
refresh().catch(error => say(error.message));
