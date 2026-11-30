import type { Incident } from "./types";

export interface DeliveryGroup {
  group: string;
  version: string;
  language: string;
  channel: string;
  at: string;
  firstSentAt?: string;
  targeted: number;
  retries: number;
  delivered: number;
  failed: number;
  reference: string;
}

export function deliveryOutcome(row: DeliveryGroup): string {
  const unknown = row.targeted - row.delivered - row.failed;
  return [row.group, row.at, `${row.targeted} targeted`, `${row.targeted + row.retries} attempts`,
    `${row.delivered} delivered`, `${row.failed} unresolved failures`, `${unknown} unknown`,
    row.version, row.language, row.channel, row.reference].filter(Boolean).join(" | ");
}

/** Legacy batches may refer to the same people as the newer aggregate register. */
export function deliveryEvidence(incident: Incident) {
  const notices = incident.noticesSent.filter(notice => notice.kind === "dp_intimation");
  const groups = incident.response?.deliveryGroups ?? [];
  const overlapNote = notices.length && groups.length
    ? "Legacy notice batches and delivery groups may overlap. Reconcile the two sources before combining counts."
    : null;
  return { notices, groups, overlapNote, present: Boolean(notices.length || groups.length) };
}
