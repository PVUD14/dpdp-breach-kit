import { action, field, node, selectField, type PrivacyUI } from "./privacyWorkspace";
import { bindErasureRequest, matchesService, activeHold, erasureStatus, erasureTargets, targetState, type ErasureEvent, type ErasureJob } from "../privacy/retention";
import { localIstToIso } from "./model";

export function retentionModule(section: HTMLElement, api: PrivacyUI) {
  section.append(node("h2", "Retention and erasure"), node("p",
    "Record the approved rule or request and send instructions through each system's authorised channel. Confirm completion using its acknowledgement."));
  const state = api.read(), form = node("form");
  const purpose = selectField(form, "Processing purpose", [["","Choose a purpose"], ...state.inventory.map(p => [p.id, p.serviceName + " · " + p.purpose] as [string,string])]);
  const requests = (state.rightsCases ?? []).filter(c => c.request.kind === "erasure" && c.events.some(e => e.stage === "verified"));
  const request = selectField(form, "Verified erasure request", [["","Retention rule or other approved scope"], ...requests.map(c => [c.request.id,c.request.id + " · " + c.request.service] as [string,string])]);
  const scope = field(form, "Scope or dataset reference"), rule = field(form, "Retention rule and approval reference"), owner = field(form, "Accountable role");
  const due = field(form, "Due time (IST)") as HTMLInputElement; due.type = "datetime-local"; due.step = "1";
  const preview = node("p");
  purpose.addEventListener("change", () => {
    const row = state.inventory.find(p => p.id === purpose.value);
    rule.value = row?.retention ?? ""; owner.value = row?.ownerRole ?? "";
    preview.textContent = row ? "Destinations: " + erasureTargets(row).join(", ") : "";
  });
  request.addEventListener("change", () => { const item = requests.find(c => c.request.id === request.value); scope.readOnly = Boolean(item); if (item) scope.value = item.request.subjectRef; });
  for (const f of [purpose,scope,rule,owner,due]) f.required = true;
  const submit = node("button", "Create erasure job"); submit.type = "submit"; form.append(preview,submit); section.append(form);
  form.addEventListener("submit", e => {
    e.preventDefault();
    const current = api.read(), row = current.inventory.find(p => p.id === purpose.value), dueAt = localIstToIso(due.value);
    if (!row || !dueAt) { api.say("Select a purpose and enter a valid due time."); return; }
    const job: ErasureJob = { id: crypto.randomUUID(), purposeId: row.id, requestId: request.value, scopeRef: scope.value.trim(),
      rule: rule.value.trim(), owner: owner.value.trim(), dueAt, createdAt: new Date().toISOString(), targets: erasureTargets(row), events: [] };
    if (job.requestId) {
      const origin = requests.find(c => c.request.id === job.requestId);
      if (!origin) { api.say("Choose a verified erasure request."); return; }
      try { job.binding = bindErasureRequest(origin, row, job.scopeRef, job.owner, job.rule, job.createdAt); }
      catch (error) { api.say(error instanceof Error ? error.message : "Invalid request scope."); return; }
    }
    if (api.write({...current,erasureJobs:[...(current.erasureJobs ?? []),job]})) api.say("Erasure job created.");
  });
  function log(job: ErasureJob, kind: ErasureEvent["kind"], target: string, by: string, reference: string) {
    if (kind === "sent" && job.requestId && !job.binding) { api.say("Reconfirm the verified request scope before dispatch."); return; }
    const current = api.read(), event = { kind, target, role: by.trim(), reference: reference.trim(), at: new Date().toISOString() };
    const erasureJobs = (current.erasureJobs ?? []).map(j => j.id === job.id ? {...j,events:[...j.events,event]} : j);
    if (api.write({...current,erasureJobs})) api.say("Erasure event recorded.");
  }
  for (const job of state.erasureJobs ?? []) {
    const card = node("details"), held = activeHold(job);
    card.dataset["record"] = job.id;
    card.append(node("summary", job.scopeRef + " · " + erasureStatus(job)), node("p", [job.id,job.rule,job.owner,job.dueAt].join(" • ")));
    if (job.requestId && !job.binding) {
      const source = state.rightsCases?.find(c => c.request.id === job.requestId);
      const row = state.inventory.find(p => p.id === job.purposeId);
      const ok = Boolean(source && row && source.request.subjectRef === job.scopeRef && matchesService(source.request.service, row) && job.targets.length === erasureTargets(row).length && job.targets.every(t => erasureTargets(row).includes(t)));
      card.append(node("p", ok ? "Reconfirm the original verified request before sending new instructions."
        : "Historical scope conflicts with the verified request. Review with the case owner before issuing any instructions."));
      if (ok && source && row) {
        const fields = node("fieldset"), role = field(fields,"Scope review role"), evidence = field(fields,"Scope review evidence");
        fields.append(action("Confirm historical request scope", () => {
          try {
            const binding = bindErasureRequest(source,row,job.scopeRef,role.value,evidence.value,new Date().toISOString());
            const now = api.read();
            if (api.write({ ...now, erasureJobs: now.erasureJobs?.map(j => j.id === job.id ? { ...j, binding } : j) ?? [] })) api.say("Historical request scope confirmed.");
          } catch (error) { api.say(error instanceof Error ? error.message : "Invalid request scope."); }
        })); card.append(fields);
      }
    }
    const allConfirmed = job.targets.every(t => targetState(job,t) === "confirmed");
    if (held || !allConfirmed) {
      const controls = node("fieldset"); controls.append(node("legend","Hold and release"));
      const role = field(controls,"Authorising role"), basis = field(controls, held ? "Release decision reference" : "Retention authority and review reference");
      controls.append(action(held ? "Release hold" : "Record hold", () => log(job,held ? "release" : "hold","",role.value,basis.value))); card.append(controls);
      if (held) card.append(node("p","Pause new dispatches. For instructions already sent, contact the destination and record its actual outcome."));
    }
    for (const target of job.targets) {
      const state = targetState(job,target), row = node("fieldset"); row.append(node("legend",target + " · " + state)); card.append(row);
      const actions: [ErasureEvent["kind"],string][] = state === "sent" ? [["confirmed","Record acknowledgement"],["failed","Record failed outcome"]] :
        !held && (!job.requestId || job.binding) && state !== "confirmed" ? [["sent",state === "failed" ? "Record retry" : "Record dispatch"]] : [];
      if (actions.length) {
        const role = field(row,"Responsible role"), reference = field(row,"External dispatch or outcome evidence");
        for (const [kind,caption] of actions) row.append(action(caption, () => log(job,kind,target,role.value,reference.value)));
      }
    }
    const audit = node("ol");
    job.events.forEach(e => audit.append(node("li",[e.at,e.kind,e.target,e.role,e.reference].filter(Boolean).join(" • "))));
    card.append(audit); section.append(card);
  }
}
