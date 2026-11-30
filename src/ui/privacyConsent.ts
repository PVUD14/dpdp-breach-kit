import { withdrawalTask, importTsiReceipt } from "../privacy/tsi";
import { captureNoticeScope, publicPurposeNotice, parsePublicNotice, type PublicPurposeNotice, emptyConsent, parseConsentRequest, recordConsent, type ConsentRequest, type PurposeNotice } from "../privacy/consent";
import { node, field, selectField, action, type PrivacyUI } from "./privacyWorkspace";

export function consentModule(host: HTMLElement, api: PrivacyUI, download: (name: string, text: string, mime: string) => void) {
  const workspace = api.read(), records = workspace.consent ?? emptyConsent();
  host.append(node("h2", "Purpose notices and consent"));
  const allowed = workspace.inventory.filter(p => p.ground === "consent");
  const purposeName = (n: PurposeNotice) => n.issuedScope?.purpose ?? "Historical purpose unverified (" + n.purposeId + ")";
  const caption = (n: PurposeNotice) => [purposeName(n), n.version, n.language].join(" · ");
  const noticeChoices: [string, string][] = records.notices.map(n => [n.id, caption(n)]);
  const checkedWrite = (next: typeof records, message: string) => { if (api.write({ ...api.read(), consent: next })) api.say(message); };
  const form = (heading: string) => { const f = node("form"); f.append(node("h3", heading)); host.append(f); return f; };
  const submit = (f: HTMLFormElement, label: string, run: () => void) => {
    const b = node("button", label); b.type = "submit"; f.append(b);
    f.addEventListener("submit", e => { e.preventDefault(); try { run(); } catch (err) { api.say(err instanceof Error ? err.message : "Unable to save."); } });
  };
  function requestFile(event: ConsentRequest) { download("consent-request.json", JSON.stringify(event, null, 2), "application/json"); }
  if (allowed.length) {
    const f = form("Issue a versioned purpose notice");
    const p = selectField(f, "Inventory purpose", allowed.map(row => [row.id, row.serviceName + " · " + row.purpose]));
    const version = field(f, "Notice version"), language = field(f, "Language"), role = field(f, "Issuing role");
    const wording = field(f, "Exact notice wording including data, purpose, withdrawal, rights and grievance routes", true);
    for (const el of [version, language, role, wording]) el.required = true;
    submit(f, "Issue notice version", () => {
      const scope = allowed.find(row => row.id === p.value)!;
      const notice = { id: crypto.randomUUID(), issuedScope: captureNoticeScope(scope), purposeId: p.value, version: version.value.trim(), language: language.value.trim(),
        wording: wording.value, operator: role.value.trim(), at: new Date().toISOString() };
      checkedWrite({ ...records, notices: [...records.notices, notice] }, "Notice version recorded. Download the exact notice for publication.");
    });
  } else host.append(node("p", "Add an inventory purpose with consent as its processing ground to issue a consent notice."));
  if (noticeChoices.length) {
    const request = form("Prepare an individual request");
    const selected = selectField(request, "Notice to read", noticeChoices);
    const preview = node("pre"); preview.className = "communications-history"; request.append(preview);
    function selectedNotice() { return records.notices.find(n => n.id === selected.value)!; }
    const show = () => { preview.textContent = selectedNotice().wording; };
    selected.addEventListener("change", show); show();
    request.append(action("Download selected notice", () => download("purpose-notice.txt",
      [caption(selectedNotice()), selectedNotice().at, selectedNotice().wording].join("\n"), "text/plain")));
    request.append(action("Download public notice file", () => {
      const notice = selectedNotice(), scope = workspace.inventory.find(p => p.id === notice.purposeId)!;
      download("public-purpose-notice.json", JSON.stringify(publicPurposeNotice(notice, scope), null, 2), "application/json");
    }));
    const subject = field(request, "Opaque subject reference (letters, digits, underscores, hyphens)");
    subject.required = true;
    const choice = selectField(request, "Request action", [["grant", "Give consent to this purpose"], ["withdraw", "Withdraw consent for this purpose"]]);
    submit(request, "Download individual request", () => {
      if (choice.value === "grant" && !selectedNotice().issuedScope) throw new Error("Choose a newly issued notice with a confirmed processing scope.");
      const payload = parseConsentRequest(JSON.stringify({ format: "dpdp-consent-request", id: crypto.randomUUID(),
        subjectRef: subject.value.trim(), noticeId: selected.value, action: choice.value, at: new Date().toISOString() }));
      requestFile(payload); api.say("Request downloaded. Submit it through your organisation’s verified intake channel.");
    });
    const review = form("Record a verified request");
    const upload = node("input"); upload.type = "file"; upload.accept = ".json,application/json"; upload.required = true;
    const wrap = node("label", "Individual consent request "); wrap.append(upload); review.append(wrap);
    const summary = node("p"); review.append(summary);
    let pending: ConsentRequest | null = null, generation = 0;
    upload.addEventListener("change", async () => {
      const file = upload.files?.[0], serial = ++generation; pending = null; summary.textContent = "";
      if (!file) return;
      try {
        if (file.size > 16000) throw new Error("Choose a request under 16 KB.");
        const req = parseConsentRequest(await file.text());
        if (serial !== generation) return;
        const notice = records.notices.find(n => n.id === req.noticeId);
        if (!notice) throw new Error("This notice version does not belong to this workspace.");
        pending = req;
        summary.textContent = [req.action, req.subjectRef, caption(notice), req.at, req.id].join(" · ");
      } catch (e) { if (serial === generation) api.say(e instanceof Error ? e.message : "Invalid request."); }
    });
    const handler = field(review, "Verifying role"), evidence = field(review, "Identity and request verification evidence reference");
    handler.required = evidence.required = true;
    submit(review, "Record verified decision", () => {
      if (!pending) throw new Error("Choose and review a valid request first.");
      const next = recordConsent(api.read(), pending, handler.value.trim(), evidence.value.trim(), new Date().toISOString());
      if (api.write(next)) api.say("Decision recorded. Review downstream delivery status.");
    });
  }

  const external = form("Respond to a notice file");
  const noticeFile = node("input"); noticeFile.type = "file"; noticeFile.id = "public-purpose-file"; noticeFile.accept = ".json,application/json"; noticeFile.required = true;
  const wrapper = node("label", "Public purpose notice from the organisation "); wrapper.append(noticeFile); external.append(wrapper);
  const shown = node("pre"); shown.className = "communications-history"; external.append(shown);
  const subjectRef = field(external, "Your opaque subject reference"); subjectRef.required = true;
  const requestAction = selectField(external, "Your choice", [["grant","Give consent to this purpose"],["withdraw","Withdraw for this purpose"]]);
  let opened: PublicPurposeNotice | null = null, generation = 0;
  noticeFile.addEventListener("change", async () => {
    const file = noticeFile.files?.[0], token = ++generation; opened = null; shown.textContent = ""; if (!file) return;
    try {
      if (file.size > 64000) throw new Error("Choose a notice under 64 KB.");
      const notice = parsePublicNotice(await file.text());
      if (token !== generation) return;
      opened = notice; shown.textContent = [notice.service, notice.purpose, notice.language, notice.version, notice.issuedAt, notice.wording].join("\n");
    } catch (error) { if (token === generation) api.say(error instanceof Error ? error.message : "Could not open notice."); }
  });
  submit(external, "Download request for this notice", () => {
    if (!opened) throw new Error("Open the organisation’s public notice first.");
    requestFile(parseConsentRequest(JSON.stringify({ format: "dpdp-consent-request", id: crypto.randomUUID(), subjectRef: subjectRef.value.trim(),
      noticeId: opened.noticeId, action: requestAction.value, at: new Date().toISOString() })));
    api.say("Send the request through the organisation’s verified intake channel.");
  });

  const receiptLabel = node("label", "Import a trusted TSI withdrawal confirmation ");
  const receiptFile = node("input"); receiptFile.type = "file"; receiptFile.accept = ".json,application/json";
  receiptFile.addEventListener("change", async () => {
    const file = receiptFile.files?.[0]; receiptFile.value = "";
    if (!file) return;
    try {
      if (file.size > 16000) throw Error("Choose a receipt under 16 KB.");
      const raw: unknown = JSON.parse(await file.text());
      const current = api.read(), next = importTsiReceipt(current, raw);
      if (next === current) api.say("This TSI confirmation was already recorded.");
      else if (api.write(next)) api.say("TSI confirmation linked to its recorded withdrawal.");
    } catch (error) { api.say(error instanceof Error ? error.message : "Invalid receipt."); }
  });
  receiptLabel.append(receiptFile); host.append(receiptLabel);

  for (const e of records.events) {
    const n = records.notices.find(item => item.id === e.noticeId)!;
    const detail = node("details"); detail.dataset["record"] = e.id; detail.append(node("summary", [caption(n), e.subjectRef, e.action, e.at].join(" · ")));
    detail.append(node("p", "Request " + e.id + " · Verified by " + e.operator + " · " + e.evidence));
    const results = records.deliveries.filter(result => result.eventId === e.id);
    const statuses = e.destinations.map(destination => {
      const current = results.filter(result => result.destination === destination).sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).at(-1);
      return destination + " · " + (current ? current.status + " · " + current.at + " · " + current.reference : "Awaiting confirmation");
    });
    detail.append(node("p", statuses.join("\n") || "Downstream destinations were not recorded for this event."));
    detail.append(action("Export individual receipt", () => download("consent-receipt.json", JSON.stringify({
      requestId: e.id, subjectRef: e.subjectRef, purpose: purposeName(n), noticeId: n.id, version: n.version,
      language: n.language, wording: n.wording, action: e.action, occurredAt: e.at, recordedAt: e.recordedAt,
    }, null, 2), "application/json")));
    if (e.destinations.length) {
      const response = node("form"), dest = selectField(response, "Receiving system", e.destinations.map(d => [d, d]));
      const status = selectField(response, "Reported outcome", [["confirmed","Confirmed by system"],["failed","Failed"]]);
      const ref = field(response, "Downstream receipt or failure reference"); ref.required = true;
      submit(response, "Record downstream result", () => {
        const item = { eventId: e.id, destination: dest.value, status: status.value as "confirmed" | "failed", at: new Date().toISOString(), reference: ref.value.trim() };
        checkedWrite({ ...records, deliveries: [...records.deliveries, item] }, "Downstream response recorded.");
      });
      if (e.action === "withdraw") {
        response.append(action("Download scoped TSI withdrawal", () => {
          try {
            const task = withdrawalTask(api.read(), e, dest.value);
            download("tsi-withdrawal.json", JSON.stringify(task, null, 2), "application/json");
            api.say("Handoff downloaded. Use the trusted operator connector for this destination.");
          } catch (error) { api.say(error instanceof Error ? error.message : "Unable to prepare the handoff."); }
        }));
      }
      detail.append(response);
    }
    host.append(detail);
  }
}
