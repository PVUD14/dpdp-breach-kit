import { emptySafeguards, type SafeguardReview } from "../privacy/safeguards";
import type { Incident } from "../core/types";
import { node, field, selectField, type PrivacyUI } from "./privacyWorkspace";

export function safeguardsModule(host: HTMLElement, api: PrivacyUI, incident: () => Incident | null) {
  const w = api.read(), register = w.safeguards ?? emptySafeguards();
  host.append(node("h2", "Safeguards and processor oversight"));
  if (!w.inventory.length) { host.append(node("p", "Add a processing purpose to record its safeguards.")); return; }
  const create = node("form"); create.append(node("h3", "Record a safeguard"));
  const purpose = selectField(create, "Processing purpose", w.inventory.map(p => [p.id, p.serviceName + " · " + p.purpose]));
  const processor = selectField(create, "Responsible organisation or processor", []);
  function populate() {
    processor.replaceChildren(new Option("Internal team", ""));
    for (const name of w.inventory.find(p => p.id === purpose.value)?.processors ?? []) processor.add(new Option(name, name));
  }
  populate(); purpose.addEventListener("change", populate);
  const control = field(create, "Safeguard or control"), owner = field(create, "Accountable role");
  const responsibility = field(create, "Operational or contractual responsibility", true), contract = field(create, "Contract or agreement reference");
  const due = field(create, "Scheduled review date (YYYY-MM-DD, if known)");
  control.required = owner.required = responsibility.required = true;
  const save = node("button", "Save safeguard"); save.type = "submit"; create.append(save);
  create.addEventListener("submit", e => {
    e.preventDefault();
    const item = { id: crypto.randomUUID(), purposeId: purpose.value, processor: processor.value, control: control.value.trim(),
      owner: owner.value.trim(), responsibility: responsibility.value.trim(), contractRef: contract.value.trim(), due: due.value.trim(), createdAt: new Date().toISOString() };
    if (api.write({ ...api.read(), safeguards: { ...register, controls: [...register.controls, item] } })) api.say("Safeguard saved for review.");
  });
  host.append(create);

  for (const c of register.controls) {
    const details = node("details"); details.dataset["record"] = c.id;
    const reviews = register.reviews.filter(r => r.controlId === c.id).sort((a,b) => Date.parse(a.at) - Date.parse(b.at));
    const latest = reviews.at(-1), scope = w.inventory.find(p => p.id === c.purposeId)!;
    details.append(node("summary", [c.control, c.processor || "Internal team", latest?.outcome ?? "Awaiting review"].join(" · ")));
    details.append(node("p", [scope.serviceName, scope.purpose, c.owner, c.responsibility, c.contractRef || "Agreement reference unrecorded",
      (latest?.due ?? c.due) || "Next review date unrecorded"].join(" · ")));
    const history = node("ol");
    for (const r of reviews) history.append(node("li", [r.at, r.role, r.outcome, r.finding, r.evidence,
      r.incidentId && "Incident " + r.incidentId, r.actionId && "Action " + r.actionId].filter(Boolean).join(" · ")));
    details.append(history);
    const review = node("form"); review.append(node("h3", "Add review evidence"));
    const result = selectField(review, "Review result", [["gap","Gap requiring action"],["implemented","Implemented; verification pending"],["verified","Verified with evidence"]]);
    const role = field(review, "Reviewing role"), finding = field(review, "Review finding and corrective action", true), evidence = field(review, "Evidence reference");
    const next = field(review, "Next review date (YYYY-MM-DD, if known)");
    role.required = finding.required = true;
    const incidentId = field(review, "Related incident reference"), actionId = field(review, "Related corrective action reference");
    const attach = node("button", "Use current incident and action"); attach.type = "button";
    const actions = selectField(review, "Open incident action to link", [["", "Incident only"]]);
    function populateActions() {
      const selected = actions.value;
      actions.replaceChildren(new Option("Incident only", ""));
      for (const item of incident()?.response?.actions ?? []) actions.add(new Option(item.description, item.id));
      if ([...actions.options].some(o => o.value === selected)) actions.value = selected;
    }
    details.addEventListener("toggle", () => { if (details.open) populateActions(); });
    attach.addEventListener("click", () => {
      const current = incident();
      if (!current) { api.say("Open or start the incident you want to link in Breach Guide."); return; }
      incidentId.value = current.incidentId; actionId.value = actions.value;
    });
    const submit = node("button", "Save safeguard review"); submit.type = "submit"; review.append(attach, submit);
    review.addEventListener("submit", e => {
      e.preventDefault();
      const r: SafeguardReview = { id: crypto.randomUUID(), controlId: c.id, role: role.value.trim(), at: new Date().toISOString(),
        outcome: result.value as SafeguardReview["outcome"], finding: finding.value.trim(), evidence: evidence.value.trim(), due: next.value.trim(),
        incidentId: incidentId.value.trim(), actionId: actionId.value.trim() };
      if (api.write({ ...api.read(), safeguards: { ...register, reviews: [...register.reviews, r] } })) api.say("Safeguard review saved.");
    });
    details.append(review); host.append(details);
  }
}
