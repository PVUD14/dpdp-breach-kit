import { action, field, node, selectField, type PrivacyUI } from "./privacyWorkspace";
import { receiveRequest, replyFor, requestKinds, rightsDueAt, validReply, type RequestKind, type RightsEvent, type RightsRequest } from "../privacy/rights";

type Download = (name: string, text: string, type: string) => void;

function picker(host: HTMLElement, name: string, onFile: (raw: unknown) => void, say: (text: string) => void) {
  const label = node("label", name + " "), input = node("input"); input.type = "file"; input.accept = ".json,application/json";
  let attempt = 0;
  input.addEventListener("change", async () => {
    const file = input.files?.[0]; input.value = "";
    if (!file) return;
    const current = ++attempt;
    try {
      if (file.size > 65536) throw Error("Choose a rights file under 64 KiB.");
      const raw: unknown = JSON.parse(await file.text());
      if (current === attempt && label.isConnected) onFile(raw);
    } catch (error) { say(error instanceof Error ? error.message : "The file could not be opened."); }
  });
  label.append(input); host.append(label);
}

export function rightsModule(section: HTMLElement, api: PrivacyUI, download: Download) {
  section.append(node("h2", "Individual rights and grievances"));
  const person = node("details"); person.append(node("summary", "Prepare a request or read a reply"),
    node("p", "Use the organisation's published contact route to send the request file. Use account references and keep identity documents in the organisation's verification system."));
  const form = node("form");
  const type = selectField(form, "Right to exercise", requestKinds.map(k => [k, k]));
  const subject = field(form, "Account reference"), service = field(form, "Organisation and service"), details = field(form, "Request particulars", true);
  const nominee = field(form, "Nominee reference for nomination requests");
  const create = node("button", "Download rights request"); create.type = "submit"; form.append(create);
  subject.required = service.required = true;
  person.append(form);
  const original = field(person, "Original request reference for reply");
  const output = node("p");
  form.addEventListener("submit", event => {
    event.preventDefault();
    if (!subject.value.trim() || !service.value.trim() || (type.value === "nomination" && !nominee.value.trim())) {
      api.say("Enter the account and service references. Nominations also need a nominee reference."); return;
    }
    const request: RightsRequest = { format: "dpdp-rights-request/1", id: crypto.randomUUID(), kind: type.value as RequestKind,
      subjectRef: subject.value.trim(), service: service.value.trim(), details: details.value.trim(), nomineeRef: nominee.value.trim(), createdAt: new Date().toISOString() };
    download(request.id + ".rights-request.json", JSON.stringify(request, null, 2), "application/json");
    original.value = request.id; api.say("Request prepared. Keep its reference and send the file using the organisation's published channel.");
  });
  picker(person, "Open reply file", raw => {
    if (!validReply(raw) || raw.id !== original.value.trim()) { output.textContent = ""; api.say("The reply must match your original request reference."); return; }
    output.textContent = [raw.kind, raw.at, raw.response, raw.businessContact].filter(Boolean).join(" • "); api.say("Reply opened.");
  }, api.say);
  person.append(output); section.append(person);
  const intake = node("fieldset"); intake.append(node("legend", "Receive a request"));
  const days = field(intake, "Response target in days (published grievance period, otherwise optional internal target)");
  picker(intake, "Import rights request", raw => {
    const current = api.read(), cases = current.rightsCases ?? [];
    const accepted = receiveRequest(cases, raw, days.value.trim() ? Number(days.value) : null, new Date().toISOString());
    if (api.write({ ...current, rightsCases: [...cases, accepted] })) api.say("Rights request received: " + accepted.request.id);
  }, api.say); section.append(intake);
  for (const item of api.read().rightsCases ?? []) {
    const entry = node("details"), last = item.events.at(-1), status = last?.stage ?? "received";
    entry.dataset["record"] = item.request.id;
    entry.append(node("summary", [item.request.kind, item.request.id, status].join(" • ")));
    for (const value of ["Service: " + item.request.service, "Account reference: " + item.request.subjectRef,
      "Request: " + (item.request.details || "unspecified"), ...(item.request.kind === "nomination" ? ["Nominee: " + item.request.nomineeRef] : []),
      "Received: " + item.receivedAt, (item.request.kind === "grievance" ? "Published grievance target: " : "Internal response target: ") + (rightsDueAt(item) ?? "unspecified")]) entry.append(node("p", value));
    const list = node("ol");
    for (const event of item.events) list.append(node("li", [event.at,event.stage,event.role,event.evidence,event.response,event.businessContact].filter(Boolean).join(" • ")));
    entry.append(list);
    const edit = node("form");
    const options: RightsEvent["stage"][] = status === "received" ? ["assigned"] : status === "assigned" ?
      ["verified","awaiting_information","assigned"] : status === "awaiting_information" ? ["verified","assigned"] :
      status === "verified" ? ["responded"] : status === "responded" ? ["closed"] : [];
    if (options.length) {
      const stage = selectField(edit, "Case action", options.map(value => [value, value.replaceAll("_"," ")]));
      const role = field(edit, "Responsible role"), evidence = field(edit, "Evidence or delivery reference");
      const reply = field(edit, "Reply for the individual", true);
      const businessContact = field(edit, "Office or DPO business contact for the individual");
      businessContact.required = status === "verified"; businessContact.disabled = status !== "verified";
      role.required = true; reply.disabled = status !== "verified";
      const submit = node("button", "Record case action"); submit.type = "submit"; edit.append(submit);
      edit.addEventListener("submit", e => {
        e.preventDefault();
        if (!businessContact.disabled && !businessContact.value.trim()) { api.say("Enter the published office or DPO contact for this response."); return; }
        const next = { ...(businessContact.disabled ? {} : { businessContact: businessContact.value.trim() }), stage: stage.value as RightsEvent["stage"], at: new Date().toISOString(), role: role.value.trim(),
          evidence: evidence.value.trim(), response: reply.disabled ? "" : reply.value.trim() };
        const current = api.read(), rightsCases = (current.rightsCases ?? []).map(row => row.request.id === item.request.id ? { ...row, events: [...row.events, next] } : row);
        if (api.write({ ...current, rightsCases })) api.say("Case action recorded.");
      });
      entry.append(edit);
    }
    const reply = replyFor(item);
    if (reply) entry.append(action("Download individual's reply", () => download("rights-reply.json", JSON.stringify(reply, null, 2), "application/json")));
    section.append(entry);
  }
}
