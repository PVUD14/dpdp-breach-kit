import "../src/ui/styles.css";
import { createAssessmentModule } from "../src/ui/privacyAssessment";
import { action, field, inventoryModule, node, type PrivacyUI } from "../src/ui/privacyWorkspace";
import { emptyPrivacyWorkspace, maxWorkspaceBytes, parsePrivacyWorkspace, validatePrivacyWorkspace, type PrivacyWorkspace } from "../src/privacy/model";
import { newAssessment } from "../src/privacy/assessment";
import { secureWorkspaceControls } from "../src/ui/secureWorkspace";
import { toIstDate } from "../src/core/time";
import { SaveSession } from "./save-session";
import type { WorkspaceComparison } from "./workspace-merge";

const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const button = (id: string) => el<HTMLButtonElement>(id);
const say = (text: string) => { el("shared-status").textContent = text; };
interface Identity { actor: string; fingerprint: string; role: "reader" | "editor" | "reviewer" | "custodian"; tenant: string }
interface Row { id: string; revision: number; held: boolean; data: PrivacyWorkspace }
interface Comment { assessmentId: string; questionId: string; text: string; actor: string; at: string; fingerprint: string; revision: number }
class ApiError extends Error { constructor(message: string, readonly status: number) { super(message); } }
async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch("/api/v1/" + path, { ...options, headers: { "X-Workspace-Client": "1", ...options.headers } });
  const value = await response.json() as { error?: string };
  if (!response.ok) throw new ApiError(value.error ?? "The request failed.", response.status);
  return value as T;
}
function download(name: string, text: string, mime: string) {
  const url = URL.createObjectURL(new Blob([text], { type: mime })), link = node("a");
  link.href = url; link.download = name; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}
let identity: Identity | null = null, session: SaveSession | null = null, held = false;
let draftCheck = () => false, commentDraft = false, commentBusy = false, loading = false, listRequest = 0, loadRequest = 0, epoch = 0;
let cursor: string | null = null, activeTab: "assessment" | "inventory" = "assessment";
let comparison: { session: SaveSession; row: Row; review: WorkspaceComparison } | null = null;
let compareRequest = 0, comparing = false;
const content = el("shared-content"), selection = el<HTMLSelectElement>("shared-records");
const editable = () => Boolean(identity && ["editor", "custodian"].includes(identity.role) && session && !held && !session.conflict && !loading && !commentBusy);
const hasDraft = () => draftCheck() || commentDraft;
function status() {
  el("shared-save-status").textContent = !session ? "Open or create a company workspace." : session.conflict ? "Saving stopped. Compare your draft with the saved revision or download it before reloading." :
    session.error ? "Not saved: " + session.error : session.busy || session.dirty ? "Saving completed forms…" : `Saved to company workspace · ${session.id} · revision ${session.revision}${held ? " · on hold" : ""}`;
  el("shared-conflict").hidden = !session?.conflict;
  if (!session?.conflict) {
    comparison = null; el("comparison-summary").textContent = ""; el("comparison-entries").replaceChildren();
  }
  button("shared-compare").disabled = !session?.conflict || comparing || loading || commentBusy || Boolean(session.busy);
  button("shared-merge").disabled = !comparison?.review.merged || comparison.session !== session || comparing || held || loading || commentBusy;
  button("shared-retry").disabled = !session?.dirty || Boolean(session?.busy || session?.conflict || commentBusy);
  button("shared-reload").disabled = !session || loading || Boolean(session.busy) || commentBusy;
  button("shared-export").disabled = !session;
  el<HTMLInputElement>("shared-import").disabled = !editable();
  button("shared-create").disabled = !identity || !["editor", "custodian"].includes(identity.role) || loading || Boolean(session?.busy) || commentBusy;
  button("shared-open").disabled = loading || Boolean(session?.busy) || commentBusy;
}
function confirmLeave() {
  if (session?.busy || commentBusy || loading) { say("Wait for the current operation to finish."); return false; }
  return !(session?.dirty || hasDraft()) || confirm("Discard unsaved workspace or form changes? Download a backup and save forms first to keep them.");
}
async function save(id: string, revision: number, data: PrivacyWorkspace) {
  return api<{ revision: number }>("records/" + id, { method: "PUT", headers: { "Content-Type": "application/json", "If-Match": '"' + revision + '"' }, body: JSON.stringify(data) });
}
const ui: PrivacyUI = {
  read: () => session?.data ?? emptyPrivacyWorkspace(), say, readOnly: () => !editable(), externalDraft: () => commentDraft || commentBusy,
  setDraftCheck(check) { draftCheck = check; },
  write(next) {
    if (!editable() || !session) { say("An editable workspace and an authorised editor are required. Resolve any saving conflict first."); return false; }
    const issue = validatePrivacyWorkspace(next);
    if (issue) { say(issue); return false; }
    if (new TextEncoder().encode(JSON.stringify(next)).length > maxWorkspaceBytes) { say("The workspace exceeds the 1 MB application limit."); return false; }
    session.update(next); epoch++; render(); void session.flush(); return true;
  },
  discussion(host, assessmentId, questionId) { void discussion(host, assessmentId, questionId); },
};
const assessment = createAssessmentModule(ui, download);
function render() {
  draftCheck = () => false; commentDraft = false; content.replaceChildren(); content.className = "";
  button("shared-assessment-tab").setAttribute("aria-pressed", String(activeTab === "assessment"));
  button("shared-inventory-tab").setAttribute("aria-pressed", String(activeTab === "inventory"));
  if (!session) { content.append(node("p", "Choose a workspace or create one to start the company profile.")); return; }
  if (activeTab === "assessment") assessment.render(content);
  else {
    inventoryModule(content, ui, { incident: () => null, openDelivery() {}, categories: () => [], apply() {}, leave() {}, download });
    content.querySelectorAll("button").forEach(b => { if (b.textContent === "Preview incident prefill") b.remove(); });
    let dirty = false; content.addEventListener("input", () => { dirty = true; }, { once: true }); content.addEventListener("change", () => { dirty = true; }, { once: true }); draftCheck = () => dirty;
    if (!editable()) for (const form of content.querySelectorAll("form")) { const box = node("fieldset"); box.disabled = true; box.append(...Array.from(form.childNodes)); form.append(box); }
  }
}
async function list(next: string | null = null) {
  const request = ++listRequest;
  const data = await api<{ records: { id: string; revision: number; held: boolean }[]; nextCursor: string | null }>("records" + (next ? "?after=" + encodeURIComponent(next) : ""));
  if (request !== listRequest) return;
  cursor = data.nextCursor; button("shared-next").disabled = !cursor;
  selection.replaceChildren(...data.records.map(r => new Option(r.id + " · revision " + r.revision + (r.held ? " · on hold" : ""), r.id)));
  if (session && data.records.some(r => r.id === session!.id)) selection.value = session.id;
}
async function open(id: string, check = true) {
  if (!id) throw Error("Select a workspace first.");
  if (check && !confirmLeave()) return;
  const request = ++loadRequest; loading = true; status();
  try {
    const row = await api<Row>("records/" + id);
    if (request !== loadRequest) return;
    const issue = validatePrivacyWorkspace(row.data); if (issue) throw Error("Select a supported privacy workspace, rather than an incident backup.");
    session?.retire(); session = new SaveSession(row.id, row.revision, row.data, save, status); held = row.held; epoch++;
    activeTab = "assessment"; loading = false; render(); say("Company workspace opened. Save completed forms to synchronise your contribution.");
  } finally { if (request === loadRequest) { loading = false; status(); } }
}
function on(id: string, handler: () => void | Promise<void>) { button(id).addEventListener("click", () => { Promise.resolve().then(handler).catch(e => say(e instanceof Error ? e.message : "The operation failed.")); }); }
on("shared-refresh", () => list()); on("shared-next", () => list(cursor)); on("shared-open", () => open(selection.value));
on("shared-reload", () => session ? open(session.id) : undefined);
on("shared-retry", async () => { await session?.flush(); status(); });
on("shared-compare", async () => {
  const current = session;
  if (!current?.conflict || current.busy || loading || commentBusy) return;
  const request = ++compareRequest;
  comparison = null; comparing = true;
  el("comparison-summary").textContent = "Loading saved revision…"; el("comparison-entries").replaceChildren(); status();
  try {
    const row = await api<Row>("records/" + current.id);
    if (request !== compareRequest || current !== session || !current.conflict) return;
    if (row.id !== current.id || !Number.isSafeInteger(row.revision) || row.revision < current.revision || validatePrivacyWorkspace(row.data)) throw Error("The saved workspace could not be compared.");
    held = row.held;
    const review = current.compare(row.data);
    comparison = { session: current, row, review };
    const manual = review.reason || (held ? "The saved workspace is on hold." : "");
    el("comparison-summary").textContent = manual
      ? `Revision ${row.revision}. ${manual} Keep your local draft for manual reconciliation.`
      : `Revision ${row.revision}. Review the changes below. Save combined changes to apply this comparison.`;
    for (const entry of review.changes) {
      const detail = node("details");
      const who = {local: "local change", saved: "saved change", both: "same change", conflict: "overlap"}[entry.side];
      detail.append(node("summary", entry.label + " · " + who));
      detail.addEventListener("toggle", () => {
        if (!detail.open || detail.childElementCount > 1) return;
        for (const [label,value] of [["Your draft",entry.local],["Saved revision",entry.saved]] as const) {
          detail.append(node("h3",label),node("pre",value === undefined ? "Entry absent" : JSON.stringify(value,null,2)));
        }
      });
      el("comparison-entries").append(detail);
    }
  } catch (error) {
    if (request === compareRequest && current === session) el("comparison-summary").textContent = error instanceof Error ? error.message : "Comparison failed.";
  } finally { if (request === compareRequest) { comparing = false; status(); } }
});
on("shared-merge", async () => {
  const reviewed = comparison;
  if (!reviewed?.review.merged || reviewed.session !== session || !identity || !["editor","custodian"].includes(identity.role) || held || comparing || loading || commentBusy) return;
  if (hasDraft()) { say("Keep a copy of unfinished form or discussion text before resolving the conflict."); return; }
  reviewed.session.acceptComparison(reviewed.row.data,reviewed.row.revision);
  epoch++; render(); await reviewed.session.flush();
  if (session === reviewed.session && !session.error) say("Combined changes are saved.");
});
on("shared-export", () => {
  if (!session) return;
  if (hasDraft()) { say("Save form edits before downloading the current workspace."); return; }
  download("company-workspace.json", JSON.stringify(session.data, null, 2), "application/json"); say("Current workspace downloaded. Check its save status before sharing it.");
});
on("shared-create", async () => {
  if (!confirmLeave() || !identity || !["editor", "custodian"].includes(identity.role)) return;
  loading = true; status();
  try {
    const id = crypto.randomUUID(), data = { ...emptyPrivacyWorkspace(), assessments: [newAssessment(crypto.randomUUID(), toIstDate(Date.now()))] };
    await save(id, 0, data); loading = false; await list(); await open(id, false);
    if (!Array.from(selection.options).some(o => o.value === id)) selection.prepend(new Option(id + " · new workspace", id)); selection.value = id;
  } finally { loading = false; status(); }
});
for (const [id, tab] of [["shared-assessment-tab", "assessment"], ["shared-inventory-tab", "inventory"]] as const) on(id, () => {
  if (commentBusy) { say("Wait for the comment to finish saving."); return; }
  if (hasDraft() && !confirm("Discard unsaved form edits? Save the form first to keep them.")) return;
  activeTab = tab; render();
});
el<HTMLInputElement>("shared-import").addEventListener("change", async event => {
  const picker = event.target as HTMLInputElement, file = picker.files?.[0], current = session, version = epoch; picker.value = "";
  if (!file || !editable() || file.size > maxWorkspaceBytes) { say("Choose a privacy workspace file under 1 MB in an editable workspace."); return; }
  try {
    const data = parsePrivacyWorkspace(await file.text());
    if (current !== session || version !== epoch || hasDraft()) { say("The workspace changed or has unsaved form edits. Save them and select the file again."); return; }
    if (confirm("Replace this company's saved workspace with the imported file? Export current work first.")) ui.write(data);
  } catch (e) { say(e instanceof Error ? e.message : "Import failed."); }
});
secureWorkspaceControls(el("shared-encryption"), { read: ui.read, version: () => epoch, hasDraft, say, download,
  replace(data) { return confirm("Replace the shared workspace with this backup? The saved revision will be updated.") && ui.write(data); } });

async function discussion(host: HTMLElement, assessmentId: string, questionId: string) {
  const current = session; if (!current) return;
  host.append(node("h4", "Authenticated team discussion"), node("p", "Comments are recorded with your certificate identity in the encrypted audit history. They remain separate from editable workspace notes."));
  const listHost = node("div"), form = node("form"), text = field(form, "Comment for your team", true); text.maxLength = 2000;
  text.dataset["discussionComment"] = "true";
  const post = action("Post authenticated comment", () => { void postComment(); });
  post.disabled = !identity || identity.role === "reader" || held || current.conflict;
  form.addEventListener("submit", e => e.preventDefault()); text.addEventListener("input", () => { commentDraft = Boolean(text.value.trim()); }); form.append(post); host.append(form, listHost);
  async function load() {
    const data = await api<{ comments: Comment[] }>("records/" + current!.id + "/discussion");
    if (!host.isConnected || current !== session) return;
    listHost.replaceChildren();
    for (const item of data.comments.filter(c => c.assessmentId === assessmentId && c.questionId === questionId)) {
      const row = node("article"); row.className = "readiness-action";
      row.append(node("strong", item.actor + " · " + item.at), node("p", item.text), node("small", "Authenticated certificate: " + item.fingerprint)); listHost.append(row);
    }
    if (!listHost.children.length) listHost.append(node("p", "No comments for this question yet."));
  }
  async function postComment() {
    if (commentBusy || !text.value.trim() || current !== session || !identity || identity.role === "reader" || held || current!.conflict) return;
    const commentText = text.value.trim();
    commentBusy = true; post.disabled = true; text.disabled = true; status();
    try {
      await current!.flush();
      if (current!.dirty || current!.conflict || current!.error) throw Error("Save or reconcile the workspace before posting a comment.");
      const result = await api<{ revision: number }>("records/" + current!.id + "/discussion", { method: "POST", headers: { "Content-Type": "application/json", "If-Match": '"' + current!.revision + '"' },
        body: JSON.stringify({ assessmentId, questionId, text: commentText }) });
      if (current !== session) return;
      current!.revision = result.revision; epoch++; text.value = ""; commentDraft = false; await load(); say("Authenticated comment saved.");
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) { current!.conflict = true; current!.error = error.message; }
      say(error instanceof Error ? error.message : "Comment could not be saved.");
    } finally { commentBusy = false; text.disabled = false; post.disabled = current!.conflict || held; status(); }
  }
  try { await load(); } catch (error) { if (host.isConnected) listHost.textContent = error instanceof Error ? error.message : "Discussion unavailable."; }
}
window.addEventListener("beforeunload", e => { if (session?.dirty || session?.busy || hasDraft() || commentBusy) { e.preventDefault(); e.returnValue = ""; } });
async function start() {
  identity = await api<Identity>("identity");
  el("shared-identity").textContent = identity.tenant + " · " + identity.actor + " · " + identity.role + " · authenticated with client certificate";
  await list(); status(); render();
}
void start().catch(e => say(e instanceof Error ? e.message : "Could not connect to the company workspace."));
