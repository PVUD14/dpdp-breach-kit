import { acceptVendorUpdate, maxVendorBytes, type VendorUpdate } from "../core/vendor";
import { validateVendorUpdate } from "../core/validate";
import { localIstToIso, safeFilename } from "./model";
import type { Incident } from "../core/types";

function details(title: string) {
  const panel = document.createElement("details");
  const summary = document.createElement("summary");
  summary.textContent = title;
  panel.append(summary);
  return panel;
}

export function vendorExportPanel(save: (name: string, text: string, type: string) => void, say: (message: string) => void) {
  const panel = details("Prepare a vendor update");
  const form = document.createElement("form");
  const note = document.createElement("p");
  note.textContent = "Use the incident reference supplied by the customer. Use service names and general descriptions only.";
  form.append(note);
  function field(name: string, label: string, type = "text", required = false) {
    const wrapper = document.createElement("label");
    wrapper.textContent = label + " ";
    const control = document.createElement("input");
    control.name = name; control.type = type; control.required = required; control.maxLength = 1000;
    if (type === "datetime-local") control.step = "1";
    wrapper.append(control); form.append(wrapper);
    return control;
  }
  const incidentId = field("incidentId", "Customer incident reference", "text", true);
  const source = field("source", "Vendor reference or organisation", "text", true);
  const updateId = field("updateId", "Unique update reference", "text", true);
  const service = field("service", "Affected service", "text", true);
  const aware = field("awareAt", "Vendor became aware (IST)", "datetime-local");
  const notified = field("notifiedAt", "Customer notified (IST)", "datetime-local");
  const next = field("nextUpdateAt", "Next update expected (IST)", "datetime-local");
  const categories = field("categories", "Affected data categories"), containment = field("containment", "Containment measures");
  const unknowns = field("unknowns", "Outstanding questions"), practice = field("practice", "Fictional practice", "checkbox");
  const submit = document.createElement("button"); submit.type = "submit"; submit.textContent = "Download vendor update";
  form.append(submit); panel.append(form);
  form.addEventListener("submit", event => {
    event.preventDefault();
    if ([aware, notified, next].some(field => field.value && !localIstToIso(field.value))) { say("Check the times in IST."); return; }
    const update: VendorUpdate = { format: "dpdp-vendor-update/1", practice: practice.checked,
      incidentId: incidentId.value.trim(), source: source.value.trim(), updateId: updateId.value.trim(), service: service.value.trim(),
      awareAt: localIstToIso(aware.value), notifiedAt: localIstToIso(notified.value), nextUpdateAt: localIstToIso(next.value),
      categories: categories.value.trim(), containment: containment.value.trim(), unknowns: unknowns.value.trim() };
    const result = validateVendorUpdate(update);
    if (!result.ok) { say(result.errors.join(" ")); return; }
    save(`${safeFilename(update.incidentId)}-${safeFilename(update.updateId)}${update.practice ? ".PRACTICE" : ""}.vendor.json`,
      JSON.stringify(update, null, 2), "application/json");
    say("Vendor update download requested. Share the saved file through your approved channel.");
  });
  return panel;
}

export function vendorImportPanel(current: () => Incident | null, onUpdate: (update: VendorUpdate) => void, say: (message: string) => void) {
  const panel = details("Vendor updates");
  const label = document.createElement("label"); label.textContent = "Import vendor update ";
  const fileInput = document.createElement("input"); fileInput.type = "file"; fileInput.accept = ".json,application/json";
  label.append(fileInput); panel.append(label);
  fileInput.addEventListener("change", async () => {
    const file = fileInput.files?.[0]; fileInput.value = "";
    if (!file) return;
    if (file.size > maxVendorBytes) { say("Choose a vendor update under 64 KiB."); return; }
    try {
      const raw: unknown = JSON.parse(await file.text());
      const target = current();
      if (!panel.isConnected || !target) { say("Reopen a valid incident to import this update."); return; }
      const result = acceptVendorUpdate(target, raw);
      if (!result.added) { say(result.message); return; }
      onUpdate(result.update); say("Vendor update imported. Review its times against the incident record.");
    } catch { say("Could not read the vendor update. Select a valid JSON file."); }
  });
  return panel;
}
