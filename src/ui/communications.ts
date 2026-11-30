import { noticeTemplateLanguages, previewNoticeTemplate, type TemplateLanguage } from "../generators/noticeTemplates";
import type { Incident } from "../core/types";
import { communicationsText, correspondenceIssues, type Audience, type Correspondence } from "../core/communications";
import type { ResponseState } from "../core/response";
import { draftTabs, isoToLocalIst, localIstToIso } from "./model";

function element<K extends keyof HTMLElementTagNameMap>(tag: K, text = ""): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  el.textContent = text;
  return el;
}

function input(form: HTMLFormElement, label: string, type = "text"): HTMLInputElement {
  const field = element("input");
  field.type = type;
  field.required = true;
  if (type === "datetime-local") field.step = "1";
  const wrap = element("label", label + " ");
  wrap.append(field);
  form.append(wrap);
  return field;
}

function select(form: HTMLFormElement, label: string, options: [string, string][]): HTMLSelectElement {
  const field = element("select");
  field.required = true;
  for (const [value, text] of options) field.add(new Option(text, value));
  const wrap = element("label", label + " ");
  wrap.append(field);
  form.append(wrap);
  return field;
}

function onSave(form: HTMLFormElement, label: string, action: () => void) {
  const save = element("button", label);
  save.type = "submit";
  form.append(save);
  form.addEventListener("submit", e => { e.preventDefault(); action(); });
}

export function communicationPanel(r: ResponseState, incident: () => Incident | null, now: string,
  update: (message: string) => void, say: (message: string) => void): HTMLDetailsElement {
  const panel = element("details");
  panel.id = "communications-record";
  panel.append(element("summary", "Notice approvals, dispatches and correspondence"));
  const review = element("form");
  review.append(element("h3", "Save reviewed wording"));
  const kind = select(review, "Notice audience", [["people", "Affected people"], ["board_initial", "Initial Board report"], ["board_detailed", "Detailed Board report"]]);
  const version = input(review, "Version label"), language = input(review, "Reviewed language");
  const role = input(review, "Reviewing role"), approved = input(review, "Approval time (IST)", "datetime-local");
  approved.value = isoToLocalIst(now);
  const wrap = element("label", "Exact wording approved for the selected audience ");
  const wording = element("textarea");
  wording.required = true;
  wrap.append(wording);
  const draft = element("button", "Copy current draft for review");
  draft.type = "button";
  draft.addEventListener("click", () => {
    const current = incident();
    if (!current) { say("Resolve invalid incident inputs before loading the draft."); return; }
    if (wording.value && !window.confirm("Replace the wording in this editor with the current draft?")) return;
    wording.value = draftTabs(current).find(d => d.kind === (kind.value === "people" ? "data_principal_notice" : kind.value))?.text ?? "";
    wording.focus();
  });
  const catalogue = element("fieldset");
  catalogue.append(element("legend", "Plain-language notice templates for affected people"));
  const choices = element("select");
  for (const item of noticeTemplateLanguages) choices.add(new Option(item === "Hindi" ? "Hindi (draft translation)" : item, item));
  const labelledChoice = element("label", "Template language ");
  labelledChoice.append(choices);
  const summary = element("p");
  const preview = element("pre"); preview.className = "communications-history";
  const show = element("button", "Preview notice template"), use = element("button", "Use preview in wording editor");
  show.type = "button"; use.type = "button";
  function clearPreview() {
    preview.textContent = "";
    use.disabled = true;
    summary.textContent = choices.value === "Hindi"
      ? "Draft Hindi translation. A fluent reviewer must translate the recorded facts, check the wording and approve the final text."
      : "Confirm the recorded facts, current mitigation and business contact before approving the final wording.";
  }
  clearPreview();
  choices.addEventListener("change", clearPreview);
  kind.addEventListener("change", () => { catalogue.hidden = kind.value !== "people"; clearPreview(); });
  show.addEventListener("click", () => {
    const current = incident();
    if (!current) { clearPreview(); say("Resolve invalid incident inputs before previewing a template."); return; }
    preview.textContent = previewNoticeTemplate(current, choices.value as TemplateLanguage);
    preview.lang = choices.value === "Hindi" ? "hi" : "en";
    use.disabled = false;
  });
  use.addEventListener("click", () => {
    if (!preview.textContent) return;
    if (wording.value && !window.confirm("Replace the wording in the editor with this preview?")) return;
    wording.value = preview.textContent; language.value = choices.value;
    wording.focus();
  });
  catalogue.append(labelledChoice, summary, show, preview, use);
  review.append(catalogue);
  review.append(draft, wrap);
  onSave(review, "Save approved notice version", () => {
    const at = localIstToIso(approved.value);
    if (!at || ![version.value, language.value, role.value, wording.value].every(v => v.trim())) {
      say("Enter the approval time, version, language, role and exact wording."); return;
    }
    (r.noticeVersions ??= []).push({ id: crypto.randomUUID(), kind: kind.value as Audience,
      version: version.value.trim(), language: language.value.trim(), reviewer: role.value.trim(), at, wording: wording.value });
    update("Saved a reviewed notice version.");
  });
  panel.append(review);

  if (r.noticeVersions?.length) {
    const send = element("form");
    send.append(element("h3", "Link a reviewed version to a dispatch"));
    const chosen = select(send, "Reviewed version", r.noticeVersions.map(n => [n.id, [n.kind, n.version, n.language, n.at].join(" · ")]));
    const target = select(send, "Recorded dispatch or recipient group", []);
    const sent = input(send, "Actual dispatch time (IST)", "datetime-local");
    const channel = input(send, "Dispatch channel");
    const evidence = input(send, "Dispatch evidence reference");
    function refreshTarget() {
      target.replaceChildren();
      const n = r.noticeVersions?.find(x => x.id === chosen.value);
      const current = incident();
      if (!n || !current) return;
      if (n.kind === "people") {
        for (const group of r.deliveryGroups ?? []) target.add(new Option(group.group, group.group));
      } else {
        for (const notice of current.noticesSent.filter(x => x.kind === n.kind)) {
          target.add(new Option(n.kind + " · " + notice.sentAt, notice.sentAt));
        }
      }
      setTime();
    }
    function setTime() {
      const board = r.noticeVersions?.find(x => x.id === chosen.value)?.kind !== "people";
      sent.readOnly = board;
      sent.value = board && target.value ? isoToLocalIst(target.value) : isoToLocalIst(now);
    }
    chosen.addEventListener("change", refreshTarget); target.addEventListener("change", setTime);
    refreshTarget();
    send.append(element("p", "Use a delivery group for affected people. For Board submissions, record the send time under Notices already sent, then reopen this panel."));
    // Refresh the available send records after edits in the main incident form.
    panel.addEventListener("toggle", () => { if (panel.open) refreshTarget(); });
    onSave(send, "Record dispatch reference", () => {
      const sentAt = localIstToIso(sent.value);
      if (!sentAt || !target.value || !channel.value.trim() || !evidence.value.trim()) {
        say("Choose a recorded submission or delivery group and enter the dispatch details."); return;
      }
      const item = { id: crypto.randomUUID(), noticeId: chosen.value,
        recipient: sent.readOnly ? "Data Protection Board" : target.value, channel: channel.value.trim(), sentAt, reference: evidence.value.trim() };
      const dispatches = [...(r.dispatches ?? []), item];
      const issues = correspondenceIssues({ ...r, dispatches });
      if (issues.length) { say(issues[0]!); return; }
      r.dispatches = dispatches;
      update("Linked the dispatch to its reviewed wording.");
    });
    panel.append(send);
  }

  if (r.dispatches?.length) {
    const follow = element("form");
    follow.append(element("h3", "Record correspondence on a dispatch"));
    const related = select(follow, "Dispatch", r.dispatches.map(d => [d.id, [d.sentAt, d.recipient, d.reference].join(" · ")]));
    const eventKind = select(follow, "Correspondence type", [["acknowledgement", "Acknowledgement"], ["extension_request", "Written extension request"],
      ["extension_grant", "Extension granted"], ["extension_refusal", "Extension refused"], ["correction", "Correction reference"]]);
    const when = input(follow, "Correspondence time (IST)", "datetime-local"), reference = input(follow, "Correspondence reference");
    when.value = isoToLocalIst(now);
    follow.append(element("p", "Record the effective deadline separately in the existing extension fields using the Board decision."));
    onSave(follow, "Save correspondence", () => {
      const at = localIstToIso(when.value);
      if (!at || !reference.value.trim()) { say("Enter a correspondence time and reference."); return; }
      const item = { at, dispatchId: related.value, kind: eventKind.value as Correspondence["kind"], reference: reference.value.trim() };
      const correspondence = [...(r.correspondence ?? []), item];
      const issues = correspondenceIssues({ ...r, correspondence });
      if (issues.length) { say(issues[0]!); return; }
      r.correspondence = correspondence;
      update("Saved correspondence against its dispatch.");
    });
    panel.append(follow);
  }
  const history = element("details");
  const output = element("pre", communicationsText(r).join("\n"));
  output.className = "communications-history";
  history.append(element("summary", "Reviewed versions and communication history"), output);
  panel.append(history);
  return panel;
}
