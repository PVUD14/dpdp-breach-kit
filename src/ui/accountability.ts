import { accountability, type FollowUp } from "../privacy/accountability";
import type { PrivacyWorkspace } from "../privacy/model";
import type { Incident } from "../core/types";
import { action, node } from "./privacyWorkspace";

export function accountabilityView(host: HTMLElement, workspace: PrivacyWorkspace, incident: Incident | null, open: (row: FollowUp) => void) {
  host.append(node("h2", "Accountability dashboard"));
  host.append(node("p", "Open a count to review its records. Processor tasks can also appear under erasure or evidence. Delivery groups come from the currently open incident."));
  for (const group of accountability(workspace, incident, Date.now())) {
    const panel = node("details");
    panel.append(node("summary", group.label + " (" + group.rows.length + ")"));
    if (!group.rows.length) panel.append(node("p", "No matching records in this workspace."));
    const list = node("ul");
    for (const item of group.rows) {
      const li = node("li"); li.append(action(item.title, () => open(item)), node("p", item.details)); list.append(li);
    }
    panel.append(list); host.append(panel);
  }
}
