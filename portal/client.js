const byId = id => document.getElementById(id);
const account = byId("account"), workspace = byId("workspace"), rights = byId("rights");
const status = byId("status"), pending = new Map();
let session, actingFor = "", self, busy = false;
const requestKinds = Object.fromEntries(Array.from(byId("kind").options, option => [option.value, option.textContent]));
function element(tag, text, className) {
  const item = document.createElement(tag);
  if (text !== undefined) item.textContent = text;
  if (className) item.className = className;
  return item;
}
function setBusy(value) {
  busy = value;
  account.disabled = value;
  byId("refresh").disabled = value;
  workspace.inert = value;
  workspace.setAttribute("aria-busy", String(value));
}
async function api(resource, body) {
  const path = "/api/portal/" + resource + (actingFor ? "?for=" + encodeURIComponent(actingFor) : "");
  const headers = {"X-Portal-Client":"1"};
  if (body) headers["Content-Type"] = "application/json";
  let response;
  try {
    response = await fetch(path, {method: body ? "POST" : "GET", headers,
      body:body ? JSON.stringify(body) : undefined, cache:"no-store", signal:AbortSignal.timeout(15000)});
  } catch { throw Error("Connection interrupted. Refresh status or retry the same submission in this tab."); }
  const result = await response.json();
  if (!response.ok) throw Object.assign(Error(result.error || "The request could not be completed."), {status:response.status});
  return result;
}
function resetPrivateView() {
  workspace.hidden = true;
  session = undefined;
  for (const id of ["notices","choices","cases","service"]) byId(id).replaceChildren();
  rights.reset();
  byId("nominee-field").hidden = true;
  byId("grievance-period").hidden = true;
  status.textContent = "";
}
function actionButton(label, body) {
  const button = element("button", label);
  button.type = "button";
  button.addEventListener("click", () => submit("consent", body));
  return button;
}
function showList(id, items, build, empty) {
  byId(id).replaceChildren(...(items.length ? items.map(build) : [element("p", empty)]));
}
function noticeCard(notice) {
  const item = element("article");
  item.append(element("h3", notice.service + " — " + notice.purpose),
    element("p", "Version " + notice.version + " · " + notice.language, "hint"),
    element("p", notice.wording, "copy"), element("p", "Data covered: " + notice.categories.join(", ")));
  if (session.permissions.consent && notice.mayGrant) {
    item.append(actionButton("Give consent for " + notice.purpose, {action:"grant",noticeId:notice.noticeId}));
  }
  return item;
}
const delivery = {pending:"Awaiting confirmation", confirmed:"Confirmed", failed:"Needs follow-up", recorded:"Recorded"};
function choiceCard(choice) {
  const item = element("article");
  item.append(element("h3", choice.service + " — " + choice.purpose),
    element("p", (choice.action === "grant" ? "Consent given" : "Consent withdrawn") + " · " + choice.at),
    element("p", "Processing status: " + (delivery[choice.delivery] || choice.delivery)),
    element("p", "Receipt: " + choice.id));
  if (session.permissions.consent && choice.action === "grant") {
    item.append(actionButton("Withdraw consent for " + choice.purpose, {action:"withdraw",noticeId:choice.noticeId}));
  }
  return item;
}
function caseCard(record) {
  const item = element("article");
  const service = session.services.find(s => s.id === record.service)?.name || record.service;
  item.append(element("h3", (requestKinds[record.kind] || record.kind) + " — " + service),
    element("p", "Status: " + record.status.replaceAll("_"," ") + " · " + record.createdAt),
    element("p", "Reference: " + record.id));
  if (record.reply) {
    item.append(element("h4", "Private response"), element("p", record.reply.response, "copy"),
      element("p", "Response date: " + record.reply.at));
    if (record.reply.businessContact) item.append(element("p", "Contact: " + record.reply.businessContact));
  }
  return item;
}
function updateKind() {
  const nomination = byId("kind").value === "nomination";
  byId("nominee-field").hidden = !nomination;
  byId("nominee").required = nomination;
  const period = byId("grievance-period");
  period.hidden = byId("kind").value !== "grievance" || !Number.isInteger(session?.grievanceDays);
  period.textContent = period.hidden ? "" : "Published grievance period: " + session.grievanceDays + " days.";
}
async function load() {
  const fresh = await api("session");
  if (!actingFor) self = fresh.subject;
  session = fresh;
  account.replaceChildren(new Option("My account (" + self + ")", ""));
  for (const grant of fresh.actingFor) if (grant.subject !== self) {
    account.add(new Option(grant.subject + " (" + grant.role + ")", grant.subject));
  }
  account.value = actingFor;
  byId("account-label").hidden = account.options.length === 1;
  const service = byId("service"), last = service.value;
  service.replaceChildren(...fresh.services.map(s => new Option(s.name, s.id)));
  if (fresh.services.some(s => s.id === last)) service.value = last;
  byId("rights-section").hidden = !fresh.permissions.rights || !fresh.services.length;
  updateKind();
  showList("notices",fresh.notices,noticeCard,"No notices are available.");
  showList("choices",fresh.choices,choiceCard,"No consent choices have been recorded.");
  showList("cases",fresh.cases,caseCard,"No privacy requests have been received.");
  workspace.hidden = false;
}
function reportError(error) {
  if ([401, 403, 404].includes(error.status)) {
    resetPrivateView(); pending.clear();
    account.replaceChildren(); byId("account-label").hidden = true; actingFor = "";
  }
  status.textContent = error.message;
  status.focus();
}
async function refresh(switching = false) {
  if (busy) return;
  if (switching) { resetPrivateView(); actingFor = account.value; }
  setBusy(true);
  try { await load(); status.textContent = "Showing account " + session.subject + "."; }
  catch (error) { reportError(error); }
  finally { setBusy(false); }
}
async function submit(resource, fields) {
  if (busy || !session) return;
  const token = JSON.stringify([session.subject, resource, fields]);
  const id = pending.get(token) || crypto.randomUUID();
  pending.set(token, id);
  setBusy(true);
  let receipt;
  try {
    receipt = await api(resource, {id, ...fields});
    pending.delete(token);
    if (resource === "rights") rights.reset();
    await load();
    status.textContent = "Recorded. Reference " + receipt.id + ". Status: " + receipt.status + ".";
    status.focus();
  } catch (error) {
    reportError(error);
    if (receipt && session) status.textContent = "Recorded. Reference " + receipt.id + ". Refresh to see the updated status.";
  } finally { setBusy(false); }
}
account.addEventListener("change", () => refresh(true));
byId("refresh").addEventListener("click", () => refresh());
byId("kind").addEventListener("change", updateKind);
rights.addEventListener("submit", event => {
  event.preventDefault();
  const kind = byId("kind").value;
  submit("rights", {kind,service:byId("service").value,details:byId("details").value.trim(),
    nomineeRef:kind === "nomination" ? byId("nominee").value.trim() : ""});
});
refresh();
