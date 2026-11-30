import type { ConsentEvent } from "./consent";
import { objectWithKeys, type PrivacyWorkspace } from "./model";
import { parseIsoWithOffset } from "../core/time";

export function withdrawalTask(workspace: PrivacyWorkspace, event: ConsentEvent, destination: string) {
  const data = workspace.consent;
  const notice = data?.notices.find(n => n.id === event.noticeId);
  const latest = data?.events.filter(e => e.subjectRef === event.subjectRef &&
    data.notices.some(n => n.id === e.noticeId && n.purposeId === notice?.purposeId)).at(-1);
  if (!notice || event.action !== "withdraw" || latest?.id !== event.id || !event.destinations.includes(destination)) {
    throw Error("Choose the latest verified withdrawal for this subject, purpose and destination.");
  }
  return { format: "dpdp-tsi-withdrawal/1", eventId: event.id, purposeId: notice.purposeId, destination,
    subjectRef: event.subjectRef, createdAt: new Date().toISOString() };
}

export function importTsiReceipt(workspace: PrivacyWorkspace, raw: unknown): PrivacyWorkspace {
  if (!objectWithKeys(raw, ["format","eventId","destination","purposeId","subjectRef","at","reference"]) ||
    raw["format"] !== "dpdp-tsi-receipt/1" || typeof raw["at"] !== "string" || !parseIsoWithOffset(raw["at"]).ok ||
    typeof raw["reference"] !== "string" || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(raw["reference"])) {
    throw Error("Invalid TSI confirmation.");
  }
  const records = workspace.consent, e = records?.events.find(x => x.id === raw["eventId"]);
  const n = records?.notices.find(item => item.id === e?.noticeId);
  const destination = raw["destination"];
  if (!records || !e || e.action !== "withdraw" || !n || raw["subjectRef"] !== e.subjectRef ||
    raw["purposeId"] !== n.purposeId || typeof destination !== "string" || !e.destinations.includes(destination) ||
    Date.parse(raw["at"]) < Date.parse(e.recordedAt)) throw Error("The receipt does not match this recorded withdrawal.");
  const reference = "TSI " + raw["reference"];
  if (records.deliveries.some(d => d.eventId === e.id && d.destination === destination && d.reference === reference)) return workspace;
  return { ...workspace, consent: { ...records, deliveries: [...records.deliveries, { eventId: e.id, destination,
    status: "confirmed", at: raw["at"], reference }] } };
}
