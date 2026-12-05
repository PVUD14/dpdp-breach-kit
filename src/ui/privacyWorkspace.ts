import { captureNoticeScope, scopeMatches } from "../privacy/consent";
import type { Incident } from "../core/types";
import { accountabilityView } from "./accountability";
import type { FollowUp } from "../privacy/accountability";
import { obligationModule } from "./privacyObligations";
import { safeguardsModule } from "./privacySafeguards";
import { retentionModule } from "./privacyRetention";
import { rightsModule } from "./privacyRights";
import { consentModule } from "./privacyConsent";
import { createAssessmentModule } from "./privacyAssessment";
import { secureWorkspaceControls } from "./secureWorkspace";
import { emptyPrivacyWorkspace, inventoryPrefill, maxWorkspaceBytes, parsePrivacyWorkspace, validatePrivacyWorkspace,
  type PrivacyWorkspace, type ProcessingGround, type ProcessingPurpose } from "../privacy/model";

export function node<K extends keyof HTMLElementTagNameMap>(tag: K, text = ""): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag); el.textContent = text; return el;
}

export function field(form: HTMLElement, label: string, multiline = false): HTMLInputElement | HTMLTextAreaElement {
  const wrap = node("label", label + " ");
  const control = multiline ? node("textarea") : node("input"); control.maxLength = 2000;
  wrap.append(control); form.append(wrap); return control;
}

export function selectField(form: HTMLElement, label: string, options: [string, string][]) {
  const wrap = node("label", label + " ");
  const control = node("select");
  for (const [value, caption] of options) control.add(new Option(caption, value));
  wrap.append(control); form.append(wrap); return control;
}

export function action(label: string, run: () => void) {
  const b = node("button", label); b.type = "button"; b.addEventListener("click", run); return b;
}

export interface PrivacyUI {
  read(): PrivacyWorkspace;
  write(next: PrivacyWorkspace): boolean;
  say(message: string): void;
  setDraftCheck?(check: () => boolean): void;
  readOnly?(): boolean;
  externalDraft?(): boolean;
  discussion?(host: HTMLElement, assessmentId: string, questionId: string): void;
}

interface IncidentBridge {
  incident(): Incident | null;
  openDelivery(group: string): void;
  categories(): string[];
  apply(purpose: ProcessingPurpose, checked: string[]): void;
  leave(): void;
  download(filename: string, text: string, mime: string): void;
}

export function inventoryModule(section: HTMLElement, api: PrivacyUI, bridge: IncidentBridge) {
  section.append(node("h2", "Processing inventory"));
  const editor = node("form");
  const rows = api.read().inventory;
  const selection = selectField(editor, "Processing purpose", [["", "Add a purpose"], ...rows.map((r): [string, string] => [r.id, r.serviceName + " · " + r.purpose])]);
  const serviceId = field(editor, "Service ID"), serviceName = field(editor, "Service name"), purpose = field(editor, "Purpose of processing");
  serviceId.required = serviceName.required = purpose.required = true;
  const ground = selectField(editor, "Processing ground", [["pending", "Requires review"], ["consent", "Consent"], ["legitimate_use", "Specified legitimate use"]]);
  const groundReference = field(editor, "Ground and supporting reference"), owner = field(editor, "Responsible role");
  const categories = field(editor, "Personal data categories (one per line)", true), systems = field(editor, "Systems (one per line)", true);
  const processors = field(editor, "Processors (one per line)", true), destinations = field(editor, "Sharing destinations (one per line)", true);
  const retention = field(editor, "Retention rule or review trigger", true);
  const idLabel = node("p");
  const preview = node("fieldset");
  const show = action("Preview incident prefill", () => {
    preview.replaceChildren(node("legend", "Confirm incident categories"));
    const row = rows.find(item => item.id === selection.value);
    if (!row) { api.say("Save or select a purpose first."); return; }
    const missing = inventoryPrefill(row, bridge.categories());
    if (!missing.length) { preview.append(node("p", "There are no new categories for this incident.")); return; }
    preview.append(node("p", "Select only categories confirmed relevant to this incident."));
    const choices = missing.map(value => {
      const label = node("label"), cb = node("input"); cb.type = "checkbox"; cb.value = value;
      label.append(cb, document.createTextNode(" " + value)); preview.append(label); return cb;
    });
    preview.append(action("Apply confirmed categories", () => {
      const selected = choices.filter(c => c.checked).map(c => c.value);
      if (!selected.length) { api.say("Select a confirmed category."); return; }
      bridge.apply(row, selected);
    }));
  });
  function fill() {
    const row = rows.find(item => item.id === selection.value);
    serviceId.value = row?.serviceId ?? ""; serviceName.value = row?.serviceName ?? ""; purpose.value = row?.purpose ?? "";
    ground.value = row?.ground ?? "pending"; groundReference.value = row?.groundReference ?? ""; owner.value = row?.ownerRole ?? "";
    categories.value = row?.categories.join("\n") ?? ""; systems.value = row?.systems.join("\n") ?? "";
    processors.value = row?.processors.join("\n") ?? ""; destinations.value = row?.destinations.join("\n") ?? ""; retention.value = row?.retention ?? "";
    idLabel.textContent = row ? "Purpose ID: " + row.id : "";
    show.disabled = !row; preview.replaceChildren();
  }
  const list = (s: string) => [...new Set(s.split(/\r?\n/).map(v => v.trim()).filter(Boolean))];
  selection.addEventListener("change", fill); fill();
  const save = node("button", "Save processing purpose"); save.type = "submit"; editor.append(idLabel, save);
  editor.addEventListener("submit", e => {
    e.preventDefault();
    const row: ProcessingPurpose = { id: selection.value || crypto.randomUUID(), serviceId: serviceId.value.trim(), serviceName: serviceName.value.trim(),
      purpose: purpose.value.trim(), ground: ground.value as ProcessingGround, groundReference: groundReference.value.trim(), ownerRole: owner.value.trim(),
      categories: list(categories.value), systems: list(systems.value), processors: list(processors.value),
      destinations: list(destinations.value), retention: retention.value.trim() };
    const current = api.read(), exists = current.inventory.some(p => p.id === row.id);
    const prior = current.inventory.find(p => p.id === row.id);
    if (prior && current.consent?.notices.some(n => n.purposeId === prior.id) && !scopeMatches(captureNoticeScope(prior), row)) {
      api.say("An issued notice uses this purpose. Choose Add a purpose for a change of service, processing purpose or data categories."); return;
    }
    const inventory = exists ? current.inventory.map(p => p.id === row.id ? row : p) : [...current.inventory, row];
    if (api.write({ ...current, inventory })) api.say("Purpose saved. Select it to review or prefill an incident.");
  });
  section.append(editor, show, preview);
}

export function mountPrivacyWorkspace(root: HTMLElement, bridge: IncidentBridge): void {
  let record = emptyPrivacyWorkspace(), dirty = false, revision = 0, latestImport = 0;
  let draftCheck = () => false;
  const mayLeave = () => !draftCheck() || window.confirm("Discard unsaved assessment form edits? Save the form first to keep them.");
  const title = node("h1", "Privacy operations"); title.tabIndex = -1;
  const status = node("p"); status.setAttribute("role", "status");
  const content = node("section"), toolbar = node("div");
  const say = (message: string) => { status.textContent = message; };
  const api: PrivacyUI = { read: () => record, say, setDraftCheck: check => { draftCheck = check; }, write: next => {
    const issue = validatePrivacyWorkspace(next);
    if (issue) { say(issue); return false; }
    if (new Blob([JSON.stringify(next, null, 2)]).size > maxWorkspaceBytes) { say("The workspace exceeds the 1 MB backup limit."); return false; }
    record = next; revision++; dirty = true; render(); return true;
  }};
  const assessment = createAssessmentModule(api, bridge.download);
  const modules: [string, (host: HTMLElement) => void][] = [
    ["Assessment", host => assessment.render(host)],
    ["Processing inventory", host => inventoryModule(host, api, bridge)],
    ["Safeguards and processors", host => safeguardsModule(host, api, bridge.incident)],
    ["Conditional obligations", host => obligationModule(host, api)],
    ["Retention and erasure", host => retentionModule(host, api)],
    ["Rights and grievances", host => rightsModule(host, api, bridge.download)],
    ["Purpose notices and consent", host => consentModule(host, api, bridge.download)],
  ];
  modules.push(["Accountability", host => accountabilityView(host, api.read(), bridge.incident(), openRecord)]);
  function openRecord(row: FollowUp) {
    if (row.module === "Incident") { bridge.openDelivery(row.id); return; }
    const index = modules.findIndex(([name]) => name === row.module);
    if (index < 0) return;
    if (row.module === "Assessment") assessment.open(row.id);
    activeModule = index; render();
    const item = [...content.querySelectorAll<HTMLDetailsElement>("details[data-record]")].find(el => el.dataset["record"] === row.id);
    if (item) { item.open = true; item.querySelector("summary")?.focus(); item.scrollIntoView({ block: "nearest" }); }
  }
  const navigation = node("nav"); navigation.setAttribute("aria-label", "Privacy operations modules");
  let activeModule = 1;
  function render() {
    draftCheck = () => false;
    content.className = "";
    content.replaceChildren();
    for (const [i, link] of Array.from(navigation.children).entries()) link.setAttribute("aria-pressed", String(i === activeModule));
    modules[activeModule]![1](content);
  }
  for (const [index, [name]] of modules.entries()) navigation.append(action(name, () => { if (!mayLeave()) return; activeModule = index; render(); }));
  navigation.hidden = modules.length < 2;
  root.classList.add("privacy-workspace");
  const picker = node("input"); picker.type = "file"; picker.accept = ".json,application/json"; picker.setAttribute("aria-label", "Privacy workspace backup"); picker.hidden = true;
  picker.addEventListener("change", async () => {
    const file = picker.files?.[0]; picker.value = ""; if (!file || !mayLeave()) return;
    const attempt = ++latestImport, start = revision;
    if (file.size > maxWorkspaceBytes) { say("Choose a privacy backup under 1 MB."); return; }
    try {
      const next = parsePrivacyWorkspace(await file.text());
      if (attempt !== latestImport) return;
      if (start !== revision) { say("The workspace changed while importing. Choose the file again."); return; }
      if (dirty && !window.confirm("Replace this privacy workspace with the selected backup? Export first to keep current edits.")) return;
      record = next; revision++; dirty = false; render(); say("Privacy workspace restored.");
    } catch (error) { if (attempt === latestImport) say(error instanceof Error ? error.message : "Could not restore the privacy workspace."); }
  });
  toolbar.append(action("Return to breach guide", () => { if (mayLeave()) { render(); bridge.leave(); } }), action("Export privacy workspace", () => {
    if (draftCheck()) { say("Save the assessment form before exporting the workspace."); return; }
    bridge.download("privacy-workspace.json", JSON.stringify(record, null, 2), "application/json");
    dirty = false; say("Backup download requested. Confirm the file was saved.");
  }), action("Import privacy workspace", () => picker.click()), picker);
  const encrypted = node("div");
  secureWorkspaceControls(encrypted, { read: () => record, version: () => revision, hasDraft: () => draftCheck(), say, download: bridge.download,
    replace(next) {
      if (dirty && !window.confirm("Replace the current workspace? Save a backup first to keep current edits.")) return false;
      record = next; revision++; latestImport++; dirty = false; render(); return true;
    } });
  root.append(title, node("p", "Keep organisation-level records here using role names and references. Export this separate local workspace before closing."), toolbar, encrypted, status, navigation, content);
  window.addEventListener("beforeunload", e => { if (dirty || draftCheck()) { e.preventDefault(); e.returnValue = ""; } });
  render();
}
