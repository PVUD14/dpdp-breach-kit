import { action, field, node, selectField, type PrivacyUI } from "./privacyWorkspace";
import { assessmentQuestions } from "../privacy/assessmentCatalog";
import { answerLabels, effectiveAssessmentAnswer, type AssessmentRun } from "../privacy/assessment";
import { actionWorksheet, applyCompanyProfile, companySuggestions, emptyCompany, generateImprovementPlan, guidedResponse, readinessDashboard, readinessReport, suggestedDate,
  type CompanyProfile, type Knowledge, type TeamAssignment } from "../privacy/readiness";
import { departments, readinessGuidance } from "../privacy/readinessGuidance";

export type ReadinessTab = "company" | "dashboard" | "guided" | "team" | "plan";
export interface ReadinessContext {
  run: AssessmentRun; today: string; api: PrivacyUI;
  commit(run: AssessmentRun, message: string): boolean;
  go(tab: string, questionId?: string, findingId?: string): void;
  download(filename: string, text: string, mime: string): void;
}
const input = (form: HTMLElement, label: string, value: string, id: string, multiline = false, required = false) => {
  const el = field(form, label, multiline); el.id = "readiness-" + id; el.value = value; el.required = required;
  if (el instanceof HTMLInputElement) el.type = "text"; return el;
};
const select = (form: HTMLElement, label: string, options: [string,string][], value: string, id: string) => {
  const el = selectField(form, label, options); el.value = value; el.id = "readiness-" + id; return el;
};
function submit(form: HTMLFormElement, label: string, handler: () => void) {
  const button = node("button", label); button.type = "submit"; button.className = "primary"; form.append(button);
  form.addEventListener("submit", e => { e.preventDefault(); handler(); });
}
function stat(value: string, label: string) { const el = node("div"); el.className = "assessment-stat"; el.append(node("strong", value), node("span", label)); return el; }
function list(host: HTMLElement, items: string[]) { const ul = node("ul"); items.forEach(t => ul.append(node("li", t))); host.append(ul); }
const lines = (v: string) => [...new Set(v.split(/\r?\n/).map(s => s.trim()).filter(Boolean))];

export function companyView(host: HTMLElement, c: ReadinessContext) {
  const p = c.run.company ?? { ...emptyCompany(), name: c.run.profile.organisation, industry: c.run.profile.sector, owner: c.run.profile.owner };
  host.append(node("h3", "Tell us about your company"), node("p", "Start with what you know. These answers prepare a draft scope and suggest which teams to involve. Legal applicability still needs review."));
  const form = node("form");
  form.append(node("h4", "1. Your business"));
  const name = input(form, "Company name", p.name, "company-name", false, true);
  const industry = input(form, "Industry / business activity", p.industry, "company-industry", false, true);
  const size = select(form, "Number of employees", [["unknown", "Not sure"], ["1-49", "1–49"], ["50-249", "50–249"], ["250-999", "250–999"], ["1000+", "1,000 or more"]], p.size, "company-size");
  const services = input(form, "Services or business activities (one per line)", p.services.join("\n"), "company-services", true, true);
  services.placeholder = "Online orders\nCustomer support\nRecruitment";
  const owner = input(form, "Who will coordinate this assessment?", p.owner, "company-owner", false, true);
  form.append(node("h4", "2. Whose information do you handle?"));
  const choices: [string,string][] = [["unknown", "I don't know yet"], ["yes", "Yes"], ["no", "No"]];
  const employees = select(form, "Employee or applicant information", choices, p.employees, "company-employees");
  const customers = select(form, "Customer or prospective customer information", choices, p.customers, "company-customers");
  const children = select(form, "Children's information", choices, p.children, "company-children");
  form.append(node("h4", "3. Where does the information go?"));
  const countries = input(form, "Countries where data is collected, used or stored (one per line)", p.countries.join("\n"), "company-countries", true);
  const vendors = select(form, "Do service providers handle personal data for you?", choices, p.vendors, "company-vendors");
  const overseas = select(form, "Is personal data processed or stored outside India?", choices, p.overseas, "company-overseas");
  form.append(node("p", "Saving an updated company profile refreshes the draft scope and requires fresh evidence and departmental reviews. It does not decide your processing role or exclude questions."));
  submit(form, "Save company profile", () => {
    const company: CompanyProfile = { name: name.value.trim(), industry: industry.value.trim(), size: size.value as CompanyProfile["size"], services: lines(services.value), countries: lines(countries.value), owner: owner.value.trim(),
      employees: employees.value as Knowledge, customers: customers.value as Knowledge, children: children.value as Knowledge, vendors: vendors.value as Knowledge, overseas: overseas.value as Knowledge };
    if (c.commit(applyCompanyProfile(c.run, company, c.api.read().inventory), "Company profile saved. Confirm the draft scope and start the guided check.")) c.go("dashboard");
  });
  host.append(form);
  if (c.run.company) { host.append(node("h4", "Suggested starting points")); list(host, companySuggestions(c.run.company)); }
}

export function dashboardView(host: HTMLElement, c: ReadinessContext) {
  const d = readinessDashboard(c.run, c.today, c.api.read().inventory, c.api.read());
  const hero = node("div"); hero.className = "readiness-hero";
  hero.append(node("p", c.run.profile.organisation || "Your company"), node("h3", d.status),
    node("p", "See what has been answered, what evidence has been reviewed and which practical tests are recorded. These measures describe this assessment's scope; they are not a compliance certificate."));
  hero.append(action("Continue guided check", () => c.go("guided", d.nextQuestion)), action("Review company scope", () => c.go("scope")), action("Open readiness records", () => c.go("records")));
  if (!c.run.company) hero.append(action("Set up company profile", () => c.go("company")));
  host.append(hero);
  const stats = node("div"); stats.className = "assessment-stats readiness-stats";
  stats.append(stat(`${d.answered}/${d.total}`, "Questions answered"), stat(`${d.verified + d.excluded}/${d.total}`, "Evidence decisions reviewed"), stat(`${d.passedTests}/${d.totalTests}`, "Current passed tests recorded"),
    stat(String(d.criticalGaps), "Critical gaps"), stat(String(d.overdueFindings.length), "Actions due or overdue")); host.append(stats);
  host.append(node("h4", "Readiness by area"));
  const areas = node("div"); areas.className = "readiness-areas";
  for (const a of d.areas) {
    const card = node("article"); card.className = "readiness-area";
    const progress = node("progress"); progress.max = a.total; progress.value = a.reviewed; progress.setAttribute("aria-label", a.area + ": reviewed questions");
    card.append(node("h4", a.area), node("p", `${a.reviewed}/${a.total} reviewed · ${a.gaps} gaps · ${a.unknown} unknown · ${a.pending} pending review`), progress,
      action("Review " + a.area, () => c.go("guided", assessmentQuestions.find(q => q.area === a.area)!.id))); areas.append(card);
  }
  host.append(areas, node("h4", "What needs attention"));
  list(host, d.blockers.length ? d.blockers : ["The recorded checks are ready for management review. Confirm the evidence and scope before signing off."]);
  if (d.operational.length) {
    const operational = node("details"); operational.open = true; operational.append(node("summary", "Company records requiring follow-up"));
    const table = node("table"), head = node("tr"); ["State", "Register / reference", "Owner", "Follow-up"].forEach(t => head.append(node("th", t))); table.append(head);
    for (const item of d.operational) { const row = node("tr"); [item.state.replaceAll("_", " "), item.module + " / " + item.reference, item.owner, item.detail].forEach(t => row.append(node("td", t))); table.append(row); }
    operational.append(table, node("p", "Gaps block approval. In-progress work and reviewed holds remain visible without being labelled overdue or non-compliant.")); host.append(operational);
  }
  if (d.overdueAssignments.length) host.append(node("p", `${d.overdueAssignments.length} departmental assignment(s) due or overdue.`));
  host.append(action("Open improvement plan", () => c.go("plan")), action("Open team assignments", () => c.go("team")),
    action("Download readiness overview", () => c.download("company-readiness.txt", readinessReport(c.run, c.today, c.api.read().inventory, c.api.read()), "text/plain;charset=utf-8")));
}

export function guidedView(host: HTMLElement, c: ReadinessContext, questionId: string) {
  const index = Math.max(0, assessmentQuestions.findIndex(q => q.id === questionId)), q = assessmentQuestions[index]!, g = readinessGuidance[q.id]!;
  const answer = c.run.answers.find(a => a.questionId === q.id);
  host.append(node("h3", `Guided check · ${index + 1} of ${assessmentQuestions.length}`));
  const progress = node("progress"); progress.max = assessmentQuestions.length; progress.value = index + 1; progress.setAttribute("aria-label", "Position in guided check"); host.append(progress);
  host.append(node("h4", g.plain), node("p", g.why), node("p", "Suggested team: " + g.department), node("p", "Evidence example: " + q.evidence),
    node("p", "Recorded status: " + answerLabels[effectiveAssessmentAnswer(c.run, answer, c.today, c.api.read().inventory)]));
  const help = node("details"); help.append(node("summary", "What would a useful answer include?"), node("p", g.action), node("p", "Reference: " + q.source)); host.append(help);
  const form = node("form");
  const response = select(form, "What does your company have in place?", [["unknown", "I don't know yet"], ["yes", "Yes, we have this in place"], ["gap", "Partly in place / not in place"], ["conditional", "This may not apply — needs review"]],
    answer?.status === "gap" ? "gap" : answer && ["implemented", "verified"].includes(answer.status) ? "yes" : "unknown", "guided-response");
  const notes = input(form, "What is in place, missing or uncertain?", answer?.notes ?? "", "guided-notes", true);
  form.append(node("p", "A 'yes' records a claim awaiting evidence review. 'I don't know' and possible non-applicability remain unassessed. Saving a changed response clears its previous evidence approval."));
  submit(form, "Save response and continue", () => {
    if (c.commit(guidedResponse(c.run, q.id, response.value as "yes" | "gap" | "unknown" | "conditional", notes.value), "Response saved. Evidence review remains separate.")) {
      if (index < assessmentQuestions.length - 1) c.go("guided", assessmentQuestions[index + 1]!.id); else c.go("dashboard");
    }
  }); host.append(form);
  const nav = node("div"); nav.className = "assessment-toolbar";
  if (index) nav.append(action("Previous question", () => c.go("guided", assessmentQuestions[index - 1]!.id)));
  if (index < assessmentQuestions.length - 1) nav.append(action("Next question", () => c.go("guided", assessmentQuestions[index + 1]!.id)));
  nav.append(action("Assign to a colleague", () => c.go("team", q.id)), action("Open detailed evidence checks", () => c.go("questions", q.id))); host.append(nav);
}

export function planView(host: HTMLElement, c: ReadinessContext) {
  const d = readinessDashboard(c.run, c.today, c.api.read().inventory, c.api.read());
  host.append(node("h3", "Your improvement plan"), node("p", "Generate suggested work from unknown answers, gaps and pending evidence. Existing open actions are retained. Suggested dates are internal planning targets; confirm any legal deadlines separately."));
  if (!c.run.signoff) host.append(action("Generate suggested actions", () => {
    const next = generateImprovementPlan(c.run, c.today, c.api.read().inventory, c.api.read());
    c.commit(next, `${next.findings.length - c.run.findings.length} suggested action(s) added. Confirm the owners, dates and dependencies.`);
  }));
  const filter = select(host, "Priority filter", [["all", "All priorities"], ["critical", "Critical"], ["high", "High"], ["medium", "Medium"], ["low", "Low"]], "all", "plan-priority"); filter.dataset["navigation"] = "true";
  const rows = node("div"); rows.className = "readiness-plan";
  function renderRows() {
    rows.replaceChildren();
    for (const f of d.actions.filter(f => filter.value === "all" || f.severity === filter.value)) {
      const row = node("article"); row.className = "readiness-action";
      const dependencies = (f.dependencies ?? []).map(id => c.run.findings.find(other => other.id === id)!).filter(Boolean);
      row.append(node("h4", f.title), node("p", `${f.severity} · ${f.owner} · target ${f.due} · ${f.status}`), node("p", f.action));
      if (dependencies.length) row.append(node("p", "Depends on: " + dependencies.map(dep => dep.title + " (" + dep.status + ")").join("; ")));
      row.append(action("Review action", () => c.go("findings", undefined, f.id)), action("Download action worksheet", () => c.download("action-" + f.id + ".md", actionWorksheet(c.run, f.id), "text/markdown;charset=utf-8"))); rows.append(row);
    }
    if (!rows.children.length) rows.append(node("p", "No open actions in this view. Unknown answers and outstanding evidence still need review."));
  }
  filter.addEventListener("change", renderRows); renderRows(); host.append(rows);
}

export function teamView(host: HTMLElement, c: ReadinessContext, questionId: string) {
  const team = c.run.team ?? { assignments: [], comments: [] }, q = assessmentQuestions.find(q => q.id === questionId) ?? assessmentQuestions[0]!;
  host.append(node("h3", "Team assignments and discussion"), node("p", "Assign questions to the people who know the process. Submission means their contribution is ready for review; it does not verify the control automatically."));
  const picker = select(host, "Question to assign", assessmentQuestions.map(q => [q.id, readinessGuidance[q.id]!.plain]), q.id, "team-question"); picker.dataset["navigation"] = "true";
  picker.addEventListener("change", () => c.go("team", picker.value));
  const assigned = team.assignments.find(a => a.questionId === q.id), form = node("form");
  const department = select(form, "Responsible department", departments.map(d => [d,d]), assigned?.department ?? readinessGuidance[q.id]!.department, "team-department");
  const assignee = input(form, "Assigned colleague or role", assigned?.assignee ?? "", "team-assignee", false, true);
  const due = input(form, "Target date", assigned?.due ?? suggestedDate(c.today, 14), "team-due", false, true) as HTMLInputElement; due.type = "date";
  const state = select(form, "Contribution status", [["assigned", "Assigned"], ["in_progress", "In progress"], ["submitted", "Submitted for review"], ["changes_requested", "Changes requested"], ["accepted", "Contribution accepted"]], assigned?.status ?? "assigned", "team-status");
  const note = input(form, "Handoff / reviewer note", assigned?.note ?? "", "team-note", true);
  const reviewer = input(form, "Reviewer name or role", assigned?.reviewer ?? "", "team-reviewer");
  const reviewed = input(form, "Reviewed on", assigned?.reviewedOn ?? "", "team-reviewed") as HTMLInputElement; reviewed.type = "date";
  const invalidate = () => { if (["accepted", "changes_requested"].includes(state.value)) { state.value = "in_progress"; reviewer.value = ""; reviewed.value = ""; } };
  for (const control of [assignee, department, due, note]) { control.addEventListener("input", invalidate); control.addEventListener("change", invalidate); }
  submit(form, "Save team assignment", () => {
    const assignment: TeamAssignment = { questionId: q.id, department: department.value as TeamAssignment["department"], assignee: assignee.value.trim(), due: due.value,
      status: state.value as TeamAssignment["status"], note: note.value.trim(), reviewer: reviewer.value.trim(), reviewedOn: reviewed.value };
    c.commit({ ...c.run, team: { ...team, assignments: [...team.assignments.filter(a => a.questionId !== q.id), assignment] } }, "Team assignment saved. The colleague can complete the question and submit it for review.");
  }); host.append(form);
  list(host, team.assignments.map(a => `${readinessGuidance[a.questionId]!.plain} · ${a.department} · ${a.assignee} · ${a.status} · target ${a.due}`));
  host.append(node("p", "Assignment names and workflow decisions are self-reported. In the shared service, the authenticated change history identifies who saved each revision."));
  if (c.api.discussion) { const discussion = node("section"); discussion.dataset["externalDiscussion"] = "true"; host.append(discussion); c.api.discussion(discussion, c.run.id, q.id); }
  else {
    host.append(node("h4", "Discussion notes"));
    const comments = node("form"), author = input(comments, "Your name or role (self-reported)", "", "comment-author", false, true), text = input(comments, "Comment", "", "comment-text", true, true);
    text.dataset["discussionComment"] = "true";
    submit(comments, "Add discussion note", () => c.commit({ ...c.run, team: { ...team, comments: [...team.comments, { id: crypto.randomUUID(), questionId: q.id, author: author.value.trim(), text: text.value.trim(), at: new Date().toISOString() }] } }, "Discussion note saved in this workspace."));
    host.append(comments);
  }
  list(host, team.comments.filter(comment => comment.questionId === q.id || !comment.questionId).map(comment => `${comment.author} · ${comment.at}: ${comment.text}`));
}
