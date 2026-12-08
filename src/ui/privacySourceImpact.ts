import { sourceChangeOpen, sourceControls, sourceTemplates, type SourceImpact } from "../privacy/sourceImpact";
import type { AssessmentRun } from "../privacy/assessment";
import type { AssessmentRecord } from "../privacy/assessmentRecords";
import { action, field, node } from "./privacyWorkspace";
import { selection } from "./privacyAssessmentDetail";

export function sourceQueue(host: HTMLElement, run: AssessmentRun, select: (id: string) => void) {
  const records = run.records?.filter(sourceChangeOpen) ?? [];
  if (!records.length) return;
  host.append(node("h4", "Source changes awaiting re-review"));
  const list = node("ul");
  for (const r of records) {
    const a = r.sourceImpact;
    const row = node("li", a ? `${a.owner} · due ${a.due} · ` : "Owner and target pending · ");
    row.append(action("Review change · " + r.reference, () => select(r.id)));
    list.append(row);
  }
  host.append(list);
}

export function sourceImpactFields(form: HTMLElement, run: AssessmentRun, record: AssessmentRecord, today: string) {
  const initial = record.sourceImpact, section = node("details"); section.open = Boolean(initial);
  section.append(node("summary", "Assign source change and select affected controls or templates"));
  const makeField = (label: string, key: string, value: string, date = false) => {
    const input = field(section, label) as HTMLInputElement;
    input.id = "assessment-source-" + key; input.type = date ? "date" : "text"; input.value = value;
    return input;
  };
  const owner = makeField("Change owner role", "owner", initial?.owner ?? "");
  const found = makeField("Date this change was identified", "identified", initial?.identifiedOn ?? "", true); found.max = today;
  const due = makeField("Target for impact re-review", "due", initial?.due ?? "", true);
  const controls = node("details"); controls.append(node("summary", "Choose affected control tests")); section.append(controls);
  const controlIds = selection(controls, "Control IDs and tests", sourceControls(run).map(c => [c.id, c.id + " · " + c.title]), initial?.controlIds ?? [], "source-control");
  const templateIds = selection(section, "Affected outputs", Object.entries(sourceTemplates), initial?.templateIds ?? [], "source-template");
  const versions = new Map<string, HTMLInputElement>();
  for (const [id, label] of Object.entries(sourceTemplates)) {
    const input = makeField("Inspected version · " + label, "version-" + id, initial?.templateVersions?.[id] ?? "");
    versions.set(id, input);
  }
  const syncVersions = () => {
    const selected = new Set(templateIds());
    for (const [id, input] of versions) input.parentElement!.hidden = !selected.has(id);
  };
  section.addEventListener("change", syncVersions); syncVersions();
  section.append(node("p", "Set change follow-up to open and save a draft. Retest the selected controls. For affected outputs, inspect the actual version and record the outcome and evidence under change actions before resolving the review."));
  form.append(section);
  return (): SourceImpact | undefined => {
    const ids = controlIds(), templates = templateIds();
    if (!owner.value.trim() && !found.value && !due.value && !ids.length && !templates.length) return undefined;
    const templateVersions = Object.fromEntries(templates.flatMap(id => {
      const version = versions.get(id)!.value.trim();
      return version ? [[id, version]] : [];
    }));
    return { owner: owner.value.trim(), identifiedOn: found.value, due: due.value, controlIds: ids, templateIds: templates, templateVersions };
  };
}
