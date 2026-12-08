import { action, node, selectField } from "./privacyWorkspace";
import type { ReadinessContext } from "./privacyReadiness";
import { workReminders, type WorkReminder } from "../privacy/workInbox";

export function workInbox(host: HTMLElement, ctx: ReadinessContext, open: (item: WorkReminder) => void, escalate: (question: string, draft: string) => void) {
  host.append(node("h3", "Work inbox"), node("p", "Open items due within seven days and overdue items for this assessment round."));
  const items = workReminders(ctx.run, ctx.today);
  const owners = [...new Set(items.map(i => i.owner))].sort();
  const owner = selectField(host, "Responsible person or role", [["", "All owners"], ...owners.map((o): [string, string] => [o, o])]);
  owner.dataset["navigation"] = "true";
  const list = node("div"); list.setAttribute("aria-live", "polite"); host.append(list);
  function render() {
    list.replaceChildren();
    for (const item of items.filter(i => !owner.value || i.owner === owner.value)) {
      const row = node("article"); row.className = "readiness-action";
      const status = item.due < ctx.today ? "Overdue" : item.due === ctx.today ? "Due today" : "Due soon";
      row.append(node("h4", item.title), node("p", [status, item.due, item.owner, item.department].filter(Boolean).join(" · ")),
        action("Open work item", () => open(item)));
      if (item.due <= ctx.today && (ctx.api.discussion || (!ctx.api.readOnly?.() && !ctx.run.signoff))) {
        row.append(action("Draft team escalation", () => escalate(item.question,
          "Please review " + item.title + " (due " + item.due + ", assigned to " + item.owner + ") and record the next action.")));
      }
      list.append(row);
    }
    if (!list.children.length) list.append(node("p", "No work is due in this period for the selected owner."));
  }
  owner.addEventListener("change", render); render();
}
