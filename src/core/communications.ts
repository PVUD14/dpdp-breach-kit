import { deliveryOutcome, type DeliveryGroup } from "./delivery";
import type { ResponseState } from "./response";

export type Audience = "people" | "board_initial" | "board_detailed";
export interface ReviewedNotice {
  id: string;
  kind: Audience;
  version: string;
  language: string;
  reviewer: string;
  at: string;
  wording: string;
}

export interface Dispatch {
  id: string;
  noticeId: string;
  recipient: string;
  channel: string;
  sentAt: string;
  reference: string;
}

export interface Correspondence {
  dispatchId: string;
  at: string;
  kind: "acknowledgement" | "extension_request" | "extension_grant" | "extension_refusal" | "correction";
  reference: string;
}

export interface DeliveryRevision {
  recordedAt: string;
  before: DeliveryGroup | null;
  after: DeliveryGroup;
}

export function recordDelivery(r: ResponseState, index: number, value: DeliveryGroup, now: string): void {
  const rows = r.deliveryGroups ?? [];
  const previous = rows[index];
  (r.deliveryRevisions ??= []).push({ recordedAt: now, before: previous ? { ...previous } : null, after: { ...value } });
  rows[index] = value;
  r.deliveryGroups = rows;
}

export function correspondenceIssues(r: ResponseState): string[] {
  const issues: string[] = [];
  const notices = new Map((r.noticeVersions ?? []).map(n => [n.id, n]));
  const dispatches = new Map((r.dispatches ?? []).map(d => [d.id, d]));
  if (notices.size !== (r.noticeVersions?.length ?? 0) || dispatches.size !== (r.dispatches?.length ?? 0)) {
    issues.push("Notice versions and dispatches need distinct IDs.");
  }
  for (const d of dispatches.values()) {
    const n = notices.get(d.noticeId);
    if (!n || Date.parse(d.sentAt) < Date.parse(n.at)) issues.push("A dispatch requires its reviewed version at or before the send time.");
  }
  for (const event of r.correspondence ?? []) {
    const d = dispatches.get(event.dispatchId);
    if (!d || Date.parse(event.at) < Date.parse(d.sentAt)) issues.push("Correspondence requires an existing dispatch at or before the event time.");
    if (event.kind.startsWith("extension_") && d && notices.get(d.noticeId)?.kind === "people") {
      issues.push("Extension correspondence must be linked to a Board submission.");
    }
  }
  const invalidTime = (v: DeliveryGroup) => v.firstSentAt !== undefined && Date.parse(v.firstSentAt) > Date.parse(v.at);
  if (r.deliveryGroups?.some(invalidTime)) issues.push("First dispatch must be at or before the last delivery update.");
  for (const revision of r.deliveryRevisions ?? []) {
    for (const value of [revision.before, revision.after]) {
      if (value && (invalidTime(value) || !Number.isSafeInteger(value.targeted + value.retries) || value.delivered + value.failed > value.targeted)) {
        issues.push("Historical delivery counts exceed their group.");
      }
    }
  }
  return issues;
}

export function communicationsText(r: ResponseState): string[] {
  const lines: string[] = [];
  for (const n of r.noticeVersions ?? []) {
    lines.push(`Approved version ${n.id} | ${n.kind} | ${n.version} | ${n.language} | ${n.at} | ${n.reviewer}`, n.wording);
    for (const d of (r.dispatches ?? []).filter(item => item.noticeId === n.id)) {
      lines.push(`Dispatch ${d.id} | ${d.sentAt} | ${d.recipient} | ${d.channel} | ${d.reference}`);
      for (const item of (r.correspondence ?? []).filter(item => item.dispatchId === d.id)) {
        lines.push(`${item.kind} | ${item.at} | ${item.reference}`);
      }
    }
  }
  for (const change of r.deliveryRevisions ?? []) {
    lines.push(`Delivery update recorded ${change.recordedAt}`);
    if (change.before) lines.push("Before: " + deliveryOutcome(change.before));
    lines.push("After: " + deliveryOutcome(change.after));
  }
  return lines;
}
