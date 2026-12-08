import { emptyConsent, publicPurposeNotice, recordConsent, scopeMatches, type ConsentEvent, type PurposeNotice } from "./consent";
import { isText, objectWithKeys, type PrivacyWorkspace } from "./model";
import { receiveRequest, replyFor, requestKinds, type RequestKind } from "./rights";

interface PortalScope {
  subject: string;
  actor: string;
  role: string;
  authority: string;
  consent: boolean;
  rights: boolean;
  serviceIds: string[];
  grievanceDays: number;
}

function portalData(workspace: PrivacyWorkspace, scope: PortalScope) {
  const records = workspace.consent ?? emptyConsent();
  const available = workspace.inventory.filter(p => scope.serviceIds.includes(p.serviceId));
  const latest = new Map<string, PurposeNotice>();
  const noticesById = new Map(records.notices.map(n => [n.id,n]));
  const own = new Map<string, ConsentEvent>();
  for (const n of records.notices) {
    const key = JSON.stringify([n.purposeId, n.language]), previous = latest.get(key);
    if (!previous || Date.parse(n.at) >= Date.parse(previous.at)) latest.set(key, n);
  }
  for (const event of records.events) {
    const n = noticesById.get(event.noticeId);
    if (n && event.subjectRef === scope.subject) own.set(n.purposeId, event);
  }
  const services = [...new Map(available.map(p => [p.serviceId, {id:p.serviceId, name:p.serviceName}])).values()];
  const notices = [...latest.values()].flatMap(n => {
    const p = available.find(p => p.id === n.purposeId);
    if (!p || !n.issuedScope || !scopeMatches(n.issuedScope, p)) return [];
    const previous = own.get(p.id);
    return [{ ...publicPurposeNotice(n, p), categories:n.issuedScope.categories,
      mayGrant:scope.consent && p.ground === "consent" && !(previous?.action === "grant" && previous.noticeId === n.id) }];
  });
  const choices = scope.consent ? [...own.entries()].flatMap(([purposeId,e]) => {
    const notice = noticesById.get(e.noticeId)!;
    const serviceId = notice.issuedScope?.serviceId ?? workspace.inventory.find(p => p.id === purposeId)?.serviceId;
    if (!serviceId || !scope.serviceIds.includes(serviceId)) return [];
    const states = new Map(records.deliveries.filter(d => d.eventId === e.id).map(d => [d.destination, d.status]));
    const delivery = !e.destinations.length ? "recorded" : e.destinations.every(d => states.get(d) === "confirmed") ? "confirmed" :
      e.destinations.some(d => states.get(d) === "failed") ? "failed" : "pending";
    return [{id:e.id, noticeId:e.noticeId, purposeId, purpose:notice.issuedScope?.purpose ?? "Historical purpose",
      service:notice.issuedScope?.serviceName ?? "Historical service", action:e.action, at:e.at, delivery}];
  }) : [];
  const cases = scope.rights ? (workspace.rightsCases ?? []).filter(c => c.request.subjectRef === scope.subject && scope.serviceIds.includes(c.request.service)).map(c => ({
    id:c.request.id, kind:c.request.kind, service:c.request.service, status:c.events.at(-1)?.stage ?? "received",
    createdAt:c.request.createdAt, reply:replyFor(c),
  })) : [];
  return {services, notices, choices, cases};
}

export function portalSession(workspace: PrivacyWorkspace, scope: PortalScope) {
  return {subject:scope.subject, permissions:{consent:scope.consent, rights:scope.rights}, grievanceDays:scope.grievanceDays, ...portalData(workspace,scope)};
}

const receiptId = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function portalCommand(workspace: PrivacyWorkspace, scope: PortalScope, action: "consent" | "rights", body: unknown, at: string) {
  const allowed = action === "consent" ? ["id","noticeId","action"] : ["id","kind","service","details","nomineeRef"];
  if (!objectWithKeys(body,allowed) || typeof body["id"] !== "string" || !receiptId.test(body["id"])) throw Error("Use a valid request reference and fields.");
  const id = body["id"];
  const collision = () => { throw Error("That request reference cannot be used for this action."); };
  const priorConsent = workspace.consent?.events.find(e => e.id === id);
  const priorCase = workspace.rightsCases?.find(c => c.request.id === id);
  if (action === "consent") {
    const noticeId = body["noticeId"], choice = body["action"];
    if (!scope.consent || !isText(noticeId) || (choice !== "grant" && choice !== "withdraw")) throw Error("Select an available consent action.");
    if (priorCase || (priorConsent && (priorConsent.subjectRef !== scope.subject || priorConsent.action !== choice || priorConsent.noticeId !== noticeId))) collision();
    if (priorConsent) {
      const n = workspace.consent!.notices.find(n => n.id === noticeId);
      const service = n?.issuedScope?.serviceId ?? workspace.inventory.find(p => p.id === n?.purposeId)?.serviceId;
      if (!service || !scope.serviceIds.includes(service)) collision();
      return { workspace, receipt:{id, status:"recorded"} };
    }
    const view = portalData(workspace,scope);
    const allowed = choice === "grant" ? view.notices.some(n => n.noticeId === noticeId && n.mayGrant) :
      view.choices.some(c => c.noticeId === noticeId && c.action === "grant");
    if (!allowed) throw Error("This notice or consent decision has changed. Refresh the page.");
    const next = recordConsent(workspace, {format:"dpdp-consent-request", id, subjectRef:scope.subject, noticeId, action:choice, at},
      "Authenticated person portal", ["Account " + scope.actor,scope.role,scope.authority,id].filter(Boolean).join(" / "), at);
    return {workspace:next, receipt:{id, status:"recorded"}};
  }
  const service = body["service"], kind = body["kind"] as RequestKind, details = body["details"], nomineeRef = body["nomineeRef"];
  if (!scope.rights || !isText(service) || !scope.serviceIds.includes(service) || !requestKinds.includes(kind) || !isText(details,true) || !isText(nomineeRef,kind !== "nomination") ||
      (kind !== "nomination" && nomineeRef !== "")) throw Error("Check the service, request type and particulars.");
  if (priorConsent || (priorCase && (priorCase.request.subjectRef !== scope.subject || priorCase.request.kind !== kind ||
      priorCase.request.service !== service || priorCase.request.details !== details || priorCase.request.nomineeRef !== nomineeRef))) collision();
  if (priorCase) return {workspace, receipt:{id, status:priorCase.events.at(-1)?.stage ?? "received"}};
  if (!workspace.inventory.some(p => p.serviceId === service)) throw Error("Select a published service.");
  const cases = workspace.rightsCases ?? [];
  const accepted = receiveRequest(cases, {format:"dpdp-rights-request/1",id,kind,subjectRef:scope.subject,service,details,nomineeRef,createdAt:at},
    kind === "grievance" ? scope.grievanceDays : null, at);
  accepted.portalSubmission = {actor:scope.actor,role:scope.role,authority:scope.authority};
  return {workspace:{...workspace, rightsCases:[...cases,accepted]}, receipt:{id,status:"received"}};
}
