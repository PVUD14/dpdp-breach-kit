import { obligationGuidance, type ObligationAssessment, type ObligationKind, type AssessmentResult } from "../privacy/obligations";
import { action, field, node, selectField, type PrivacyUI } from "./privacyWorkspace";

const results: [AssessmentResult, string][] = [
  ["undetermined", "Needs assessment"], ["applies", "Applies to this scope"],
  ["outside_scope", "Outside this scope"], ["exception_claimed", "Exception claimed for review"],
];

export function obligationModule(section: HTMLElement, api: PrivacyUI) {
  section.append(node("h2", "Conditional obligations"), node("p",
    "Record a reviewer’s decision for the organisation or one processing purpose. Unassessed topics remain open."));
  const workspace = api.read(), rows = workspace.obligations ?? [];
  const title = (row: ObligationAssessment) => obligationGuidance[row.kind].title + " · " +
    (workspace.inventory.find(p => p.id === row.purposeId)?.purpose ?? "Organisation");
  const editor = node("form");
  const choose = selectField(editor, "Assessment", [["", "New assessment"], ...rows.map((r): [string, string] => [r.id, title(r)])]);
  const kind = selectField(editor, "Review topic", Object.entries(obligationGuidance).map(([key, g]) => [key, g.title]));
  const purpose = selectField(editor, "Applies to", [["", "Organisation"], ...workspace.inventory.map((p): [string, string] => [p.id, p.serviceName + " · " + p.purpose])]);
  const guidance = node("section"); editor.append(guidance);
  function showGuidance() {
    const item = obligationGuidance[kind.value as ObligationKind];
    const controls = node("ul"); for (const control of item.controls) controls.append(node("li", control));
    const source = node("a", item.law + " — official sources"); source.href = "./guide/conditional-sources.html#" + kind.value;
    source.target = "_blank"; source.rel = "noopener noreferrer";
    guidance.replaceChildren(node("h3", item.trigger), controls, source);
  }
  const result = selectField(editor, "Reviewer assessment", results);
  const owner = field(editor, "Responsible role"), basis = field(editor, "Reason and applicable conditions", true),
    evidence = field(editor, "Evidence or notification reference"), next = field(editor, "Next action", true);
  const dateField = (label: string) => {
    const wrap = node("label", label + " "), input = node("input");
    input.type = "date"; input.required = true; wrap.append(input); editor.append(wrap); return input;
  };
  const reviewed = dateField("Assessment date"), due = dateField("Next review date");
  owner.required = next.required = true;
  function load() {
    const row = rows.find(r => r.id === choose.value);
    kind.value = row?.kind ?? "children"; purpose.value = row?.purposeId ?? ""; result.value = row?.result ?? "undetermined";
    owner.value = row?.owner ?? ""; basis.value = row?.basis ?? ""; evidence.value = row?.evidence ?? "";
    next.value = row?.nextAction ?? ""; reviewed.value = row?.reviewedOn ?? ""; due.value = row?.reviewDue ?? ""; showGuidance();
  }
  function requirements() { basis.required = evidence.required = result.value !== "undetermined"; }
  choose.addEventListener("change", () => { load(); requirements(); });
  result.addEventListener("change", requirements); kind.addEventListener("change", showGuidance); load(); requirements();
  const save = node("button", "Save assessment"); save.type = "submit"; editor.append(save);
  editor.addEventListener("submit", event => {
    event.preventDefault();
    const row: ObligationAssessment = {
      id: choose.value || crypto.randomUUID(), kind: kind.value as ObligationKind, result: result.value as AssessmentResult,
      purposeId: purpose.value, owner: owner.value.trim(), basis: basis.value.trim(), evidence: evidence.value.trim(),
      nextAction: next.value.trim(), reviewedOn: reviewed.value, reviewDue: due.value,
    };
    const current = api.read(), list = current.obligations ?? [];
    const obligations = list.some(r => r.id === row.id) ? list.map(r => r.id === row.id ? row : r) : [...list, row];
    if (api.write({ ...current, obligations })) api.say("Assessment saved.");
  });
  const detail = node("section"); detail.append(node("h3", "Assessment register"));
  for (const row of [...rows].sort((a, b) => a.reviewDue.localeCompare(b.reviewDue))) {
    const group = node("details"), caption = results.find(([key]) => key === row.result)![1];
    group.dataset["record"] = row.id;
    group.append(node("summary", title(row) + " · " + caption + " · review " + row.reviewDue),
      node("p", "Responsible role: " + row.owner + ". Assessment date: " + row.reviewedOn),
      node("p", "Reason: " + (row.basis || "To be assessed")), node("p", "Evidence: " + (row.evidence || "To be collected")),
      node("p", "Next action: " + row.nextAction),
      action("Edit assessment", () => { choose.value = row.id; load(); requirements(); choose.focus(); }));
    detail.append(group);
  }
  if (!rows.length) detail.append(node("p", "No assessments recorded yet."));
  section.append(editor, detail);
}
