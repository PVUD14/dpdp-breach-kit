import { caseIsClosed, closureSummary, recordClosure, type CorrectiveDetails } from "../core/closure";
import type { ResponseAction, ResponseState } from "../core/response";
import { isoToLocalIst, localIstToIso } from "./model";

function panel(title: string, id: string) {
  const section = document.createElement("details");
  section.id = id;
  const summary = document.createElement("summary");
  summary.textContent = title;
  section.append(summary);
  return section;
}

function field(form: HTMLFormElement, name: string, label: string, value = "", type = "text") {
  const wrapper = document.createElement("label");
  wrapper.textContent = label + " ";
  const input = document.createElement("input");
  input.type = type; input.name = name; input.value = value;
  if (type === "datetime-local") input.step = "1";
  wrapper.append(input); form.append(wrapper);
  return input;
}

function submit(form: HTMLFormElement, text: string) {
  const button = document.createElement("button");
  button.type = "submit"; button.textContent = text; form.append(button);
}

export function correctivePanel(task: ResponseAction, closed: boolean, now: () => string,
  saved: (description: string, panelId: string) => void, say: (message: string) => void) {
  const section = panel("Corrective action and verification", "corrective-" + task.id);
  const form = document.createElement("form");
  const current = task.corrective;
  const owner = field(form, "owner", "Responsible role", task.ownerRole);
  const cause = field(form, "cause", "Root cause", current?.cause);
  const safeguard = field(form, "safeguard", "Safeguard involved", current?.safeguard);
  const due = field(form, "due", "Due (IST)", current?.dueAt ? isoToLocalIst(current.dueAt) : "", "datetime-local");
  const evidence = field(form, "evidence", "Completion evidence reference", current?.evidence);
  const verifier = field(form, "verifier", "Verifier role", current?.verifier);
  const verify = field(form, "verify", "Confirm verification of the recorded fix", "", "checkbox");
  if (current?.verifiedAt) {
    const note = document.createElement("p"); note.textContent = "Last verified: " + current.verifiedAt;
    form.append(note);
  }
  submit(form, "Save corrective action"); section.append(form);
  if (closed) for (const control of form.querySelectorAll("input, button")) control.setAttribute("disabled", "");
  form.addEventListener("submit", event => {
    event.preventDefault();
    if (closed) return;
    const dueAt = due.value ? localIstToIso(due.value) : null;
    if (due.value && !dueAt) { say("Enter a valid due date and time."); return; }
    if (verify.checked && (task.status !== "done" || !evidence.value.trim() || !verifier.value.trim())) {
      say("Complete the action and record evidence and a verifier role first."); return;
    }
    const at = now();
    const details: CorrectiveDetails = { cause: cause.value.trim(), safeguard: safeguard.value.trim(), dueAt,
      evidence: evidence.value.trim(), verifier: verifier.value.trim(), verifiedAt: null };
    const unchanged = current && task.ownerRole === owner.value.trim() && current.cause === details.cause &&
      current.safeguard === details.safeguard && current.dueAt === details.dueAt && current.evidence === details.evidence &&
      current.verifier === details.verifier;
    details.verifiedAt = verify.checked ? at : unchanged ? current.verifiedAt : null;
    task.ownerRole = owner.value.trim(); task.corrective = details; task.updatedAt = at;
    saved("Updated corrective action " + task.description + ".", section.id);
  });
  return section;
}

export function closurePanel(response: ResponseState, now: () => string, valid: () => boolean,
  saved: (description: string, panelId: string) => void, say: (message: string) => void) {
  const closed = caseIsClosed(response);
  const section = panel(closed ? "Incident closed" : "Incident closure", "incident-closure");
  const form = document.createElement("form");
  const role = field(form, "role", "Decision owner role");
  const reason = field(form, "reason", closed ? "Reason to reopen" : "Closure rationale");
  const acceptance = closed ? null : field(form, "acceptance", "Residual risk accepted for outstanding actions");
  for (const event of response.closureEvents ?? []) {
    const entry = document.createElement("p"); entry.textContent = closureSummary(event); section.append(entry);
  }
  submit(form, closed ? "Reopen incident" : "Close incident"); section.append(form);
  form.addEventListener("submit", event => {
    event.preventDefault();
    if (!valid()) { say("Resolve invalid incident inputs before recording a decision."); return; }
    const error = recordClosure(response, role.value, reason.value, acceptance?.value ?? "", now());
    if (error) { say(error); return; }
    saved(closed ? "Incident reopened." : "Incident closed.", section.id);
  });
  return section;
}
