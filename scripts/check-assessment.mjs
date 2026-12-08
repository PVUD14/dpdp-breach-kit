import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import * as catalog from "../dist/dpdp-breach-core.js";
import { completedScopeReview } from "./assessment-fixtures.mjs";

export async function checkAssessment(send, check, origin, work, defaultDownloads, events) {
  const downloads = path.join(work, "assessment-downloads"); fs.mkdirSync(downloads);
  const { result: { targetId } } = await send("Target.createTarget", { url: "about:blank" });
  const { result: { sessionId } } = await send("Target.attachToTarget", { targetId, flatten: true });
  const s = (method, params = {}) => send(method, params, sessionId);
  const evaluate = async expression => {
    const result = await s("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true, userGesture: true });
    if (result.result?.exceptionDetails) throw Error("Assessment browser check: " + JSON.stringify(result.result.exceptionDetails));
    return result.result?.result?.value;
  };
  const until = async expression => {
    for (let n = 0; n < 60; n++) { if (await evaluate(expression)) return true; await new Promise(r => setTimeout(r, 50)); }
    return false;
  };
  const click = label => evaluate(`(() => { const b = [...document.querySelectorAll('button')].find(b => b.textContent === ${JSON.stringify(label)} && b.getClientRects().length); if (!b) throw Error('Missing button: ' + ${JSON.stringify(label)}); b.click(); })()`);
  const set = (id, value) => evaluate(`(() => { const e = document.getElementById('assessment-' + ${JSON.stringify(id)}); if (!e) throw Error('Missing field: ' + ${JSON.stringify(id)}); e.value = ${JSON.stringify(value)}; e.dispatchEvent(new Event('input', {bubbles:true})); e.dispatchEvent(new Event('change', {bubbles:true})); })()`);
  const fill = async pairs => { for (const [id, value] of pairs) await set(id,value); };
  const moduleText = () => evaluate("document.querySelector('.assessment-module').textContent");
  const status = () => evaluate("document.querySelector('#privacy-operations [role=status]').textContent");
  const stat = label => evaluate(`([...document.querySelectorAll('.assessment-stat')].find(e => e.textContent.includes(${JSON.stringify(label)})))?.querySelector('strong').textContent`);
  const chooseFile = async file => {
    const { result: { root } } = await s("DOM.getDocument");
    const { result: { nodeId } } = await s("DOM.querySelector", { nodeId: root.nodeId, selector: '#privacy-operations input[type="file"]' });
    await s("DOM.setFileInputFiles", { nodeId, files: [file] });
  };
  try {
    for (const method of ["Page.enable", "Runtime.enable", "DOM.enable", "Log.enable", "Network.enable"]) await s(method);
    await send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: downloads });
    await s("Page.navigate", { url: origin + "/index.html" });
    if (!await until("!!document.querySelector('.app-header')")) throw Error("Assessment page did not load");
    await click("Open privacy operations");
    const purpose = { id: "support", serviceId: "svc", serviceName: "Support", purpose: "Respond to enquiries", ground: "consent", groundReference: "", categories: ["Contact details"], ownerRole: "Support lead", systems: ["CRM"], processors: ["Support vendor"], destinations: ["India"], retention: "Case policy" };
    const seedFile = path.join(work, "assessment-inventory.json"); fs.writeFileSync(seedFile, JSON.stringify({ format: "dpdp-privacy-workspace", version: 1, inventory: [purpose] }));
    await chooseFile(seedFile); await until("document.querySelector('#privacy-operations [role=status]').textContent.includes('restored')");
    await click("Assessment"); await click("New assessment");
    check("assessment starts with every question unassessed", await stat("Not assessed") === "26" && await stat("Questions reviewed") === "0/26");
    await click("1. Scope");
    await fill([["organisation", "Fictional टीम"], ["scope", "Customer support"], ["owner", "Privacy lead"], ["role", "fiduciary"], ["role-basis", "Reviewed service map"],
      ["assessed-on", "2026-12-05"], ["next-review", "2099-03-01"], ["source-reference", "Source-review-1"], ["source-reviewed", "2026-12-05"], ["source-due", "2099-02-01"], ["inventory-rationale", "All support processing purposes"]]);
    await click("Save assessment scope");
    check("assessment saves organisation and scope", (await status()).includes("Scope saved"));
    check("assessment captures inventory systems processors and destinations", (await moduleText()).includes("CRM") && (await moduleText()).includes("Support vendor"));
    await click("Evidence register");
    await evaluate("document.getElementById('assessment-repository-base').closest('details').querySelector('summary').click()");
    await fill([["repository-base", "https://records.example.test/pilot/"], ["repository-approver", "Records lead"], ["repository-date", "2026-12-05"]]);
    await click("Record repository approval");
    await fill([["register-title", "Control test pack"], ["register-reference", "Repository/test-pack"], ["register-version", "1"], ["register-owner", "Evidence owner"], ["register-date", "2026-12-05"], ["register-due", "2099-01-01"]]);
    await set("register-permalink", "https://records.example.test/other/test/1"); await click("Save evidence version");
    check("evidence register refuses a link outside the approved project", (await status()).includes("approved HTTPS repository"));
    await set("register-permalink", "https://records.example.test/pilot/test/1");
    await evaluate(`(() => { const f = document.getElementById('assessment-register-file'), dt = new DataTransfer(); dt.items.add(new File(['assessment-evidence'], 'test-evidence.txt')); f.files = dt.files; f.dispatchEvent(new Event('change', {bubbles:true})); })()`);
    check("assessment fingerprints evidence files locally", await until("document.getElementById('assessment-register-hash').value.length === 64") && await evaluate("document.getElementById('assessment-register-hash').value") === createHash("sha256").update("assessment-evidence").digest("hex"));
    await click("Save evidence version");
    check("assessment saves an evidence version without storing the file", (await status()).includes("Evidence version saved") && (await moduleText()).includes("Repository/test-pack"));
    check("exact evidence version has an explicit repository link", await evaluate("document.querySelector('.assessment-module a[href=\"https://records.example.test/pilot/test/1\"]')?.rel.includes('noreferrer')"));
    await click("2. Questionnaire");
    await set("answer-status", "verified"); await click("Save answer and evidence");
    check("assessment cannot mark missing evidence verified", await stat("Questions reviewed") === "0/26" && await evaluate("document.querySelectorAll('.assessment-module form :invalid').length > 0"));
    for (const c of catalog.controlsForQuestion("scope")) await fill([[`${c.id}-result`, "pass"], [`${c.id}-tester`, "Test reviewer"], [`${c.id}-date`, "2026-12-05"], [`${c.id}-observation`, "Verified test outcome"]]);
    await evaluate("document.querySelectorAll('.assessment-control input[type=checkbox], input[id^=assessment-answer-purpose-]').forEach(e => { e.checked = true; e.dispatchEvent(new Event('change', {bubbles:true})); })");
    await fill([["answer-notes", "Scope checked <img src=x onerror=alert(1)>"], ["evidence", "Review pack"], ["evidence-version", "v1"], ["evidence-date", "2026-12-05"],
      ["evidence-due", "2099-01-01"], ["evidence-reviewer", "Independent review"], ["evidence-reviewed", "2026-12-05"], ["review-note", "Reviewed supporting record"], ["answer-status", "verified"]]);
    await click("Save answer and evidence");
    check("assessment counts an evidenced reviewer decision", await stat("Questions reviewed") === "1/26");
    await set("evidence", "Review pack v2");
    check("editing assessment evidence clears its previous approval", await evaluate("document.getElementById('assessment-answer-status').value === 'implemented' && document.getElementById('assessment-evidence-reviewer').value === ''"));
    await click("Save answer and evidence");
    check("assessment evidence changes reduce reviewed coverage", await stat("Questions reviewed") === "0/26");
    await set("answer-status", "gap"); await click("Save answer and evidence"); await click("Create finding for this gap");
    check("assessment gap creates a linked corrective action", await evaluate("document.getElementById('assessment-finding-question').value === 'scope'") && await stat("Open findings") === "1");
    await fill([["finding-owner", "Operations"], ["finding-action", "Confirm the map"], ["finding-due", "2020-01-01"]]); await click("Save finding");
    await click("Work inbox");
    check("work inbox shows the overdue finding and owner", (await moduleText()).includes("Overdue · 2020-01-01 · Operations"));
    await click("Draft team escalation");
    check("overdue-work escalation opens a draft for explicit review", await evaluate("document.querySelector('[data-discussion-comment]').value.includes('2020-01-01')"));
    await evaluate("document.querySelector('#readiness-comment-author').value = 'Fictional operations lead'");
    await click("Add discussion note");
    check("saving the escalation records it in the linked team discussion", (await moduleText()).includes("Fictional operations lead"));
    await click("3. Findings & actions");
    await fill([["finding-owner", "Operations"], ["finding-action", "Confirm the map"], ["finding-status", "closed"]]); await click("Save finding");
    check("assessment closure requires evidence and a separate reviewer", (await status()).includes("Closure needs evidence"));
    await evaluate("document.getElementById('assessment-finding-evidence-0').click()");
    await fill([["closure-evidence", "Closure test"], ["closure-verifier", "Independent reviewer"], ["closure-date", "2026-12-05"], ["finding-status", "closed"]]);
    await click("Save finding");
    check("assessment verifies action closure without automatically resolving the answer", await stat("Open findings") === "0" && await stat("Gaps identified") === "1");
    await click("4. DPIA");
    await fill([["dpia-applicability", "required"], ["dpia-basis", "Voluntary scoped review"], ["dpia-processing", "Support cases"], ["dpia-purposes", "Respond to requests"],
      ["dpia-necessity", "Alternatives reviewed"], ["dpia-flows", "Service to processor"], ["dpia-consultation", "Workshop record"]]);
    await click("Save DPIA review");
    await set("dpia-processing", "Support cases with updated scope");
    await fill([["risk-description", "Disclosure to wrong recipient"], ["risk-owner", "Operations"], ["risk-mitigation", "Recipient check"], ["risk-evidence", "Test reference"], ["risk-decision", "mitigated"]]);
    await click("Save DPIA risk");
    check("saving a DPIA risk preserves unsaved narrative changes", await evaluate("document.getElementById('assessment-dpia-processing').value === 'Support cases with updated scope'"));
    await fill([["dpia-reviewer", "Privacy reviewer"], ["dpia-reviewed", "2026-12-05"], ["dpia-due", "2099-01-01"], ["dpia-decision", "approved"]]);
    await click("Save DPIA review");
    check("assessment saves a reviewed DPIA with risk evidence", await evaluate("document.getElementById('assessment-dpia-decision').value === 'approved'") && (await moduleText()).includes("Disclosure to wrong recipient"));
    await set("risk-description", "Disclosure of an updated category"); await click("Save DPIA risk");
    check("changing DPIA risks invalidates DPIA approval", await evaluate("document.getElementById('assessment-dpia-decision').value === 'draft'"));
    await click("5. Report & reviews");
    await fill([["signoff-reviewer", "Reviewer"], ["signoff-date", "2026-12-05"], ["signoff-note", "Attempt incomplete approval"]]); await click("Sign off assessment");
    check("assessment blocks sign-off while gaps and unanswered questions remain", (await status()).includes("Resolve every unanswered question"));
    // Discard this deliberately unsaved sign-off form before testing exports and navigation.
    await evaluate("document.getElementById('assessment-signoff-reviewer').value = ''");
    await click("Download assessment report"); await click("Export questions and findings (CSV)"); await click("Download review reminders");
    for (let n = 0; n < 60 && !fs.existsSync(path.join(downloads, "assessment-reminders.ics")); n++) await new Promise(r => setTimeout(r, 50));
    const report = fs.readFileSync(path.join(downloads, "assessment-report.txt"), "utf8");
    check("assessment exports scope evidence findings and DPIA", report.includes("Fictional टीम") && report.includes("Review pack v2") && report.includes("Closure test") && report.includes("Disclosure of an updated category"));
    check("assessment exports spreadsheet and calendar files", fs.readFileSync(path.join(downloads, "assessment-findings.csv"), "utf8").includes('"Finding"') && fs.readFileSync(path.join(downloads, "assessment-reminders.ics"), "utf8").includes("BEGIN:VALARM"));
    await evaluate("document.body.classList.add('assessment-printing')");
    await s("Emulation.setEmulatedMedia", { media: "print" });
    check("assessment print layout shows the full report", await evaluate("getComputedStyle(document.querySelector('.assessment-print-copy')).display === 'block' && getComputedStyle(document.querySelector('.assessment-toolbar')).display === 'none'"));
    const pdf = await s("Page.printToPDF", { printBackground: false });
    check("assessment report can be rendered to PDF", pdf.result?.data?.startsWith("JVBERi0"));
    await s("Emulation.setEmulatedMedia", { media: "screen" }); await evaluate("document.body.classList.remove('assessment-printing')");
    // Explicitly accept discarding only the synthetic unsaved sign-off input.
    await evaluate("window.confirm = () => true"); await click("Start reassessment");
    check("assessment reassessment preserves both rounds", await evaluate("document.getElementById('assessment-round').options.length === 2"));
    await click("Export privacy workspace");
    const backupFile = path.join(downloads, "privacy-workspace.json");
    for (let n = 0; n < 60 && !fs.existsSync(backupFile); n++) await new Promise(r => setTimeout(r, 50));
    const backup = JSON.parse(fs.readFileSync(backupFile, "utf8"));
    const evidenceRun = backup.assessments[0];
    check("assessment backup preserves finding, evidence version and approved repository", evidenceRun.findings[0].evidenceIds[0] === evidenceRun.evidenceItems[0].id && evidenceRun.evidenceItems[0].repositoryUrl === "https://records.example.test/pilot/test/1" && evidenceRun.evidenceRepositories[0].approvedBy === "Records lead");
    check("privacy backup includes assessment rounds and DPIA risks", backup.assessments.length === 2 && backup.assessments[0].dpia.risks.length === 1 && backup.assessments[1].previousId === backup.assessments[0].id);
    const bad = structuredClone(backup); bad.assessments[0].answers[0].status = "verified"; bad.assessments[0].answers[0].evidence = "";
    const badFile = path.join(work, "bad-assessment.json"); fs.writeFileSync(badFile, JSON.stringify(bad)); await chooseFile(badFile);
    check("assessment rejects invalid imported approvals without losing the workspace", await until("document.querySelector('#privacy-operations [role=status]').textContent.includes('Reviewed answers need evidence')") && await evaluate("document.getElementById('assessment-round').options.length === 2"));
    await evaluate("window.__assessmentReloadMarker = true");
    await s("Page.reload");
    if (!await until("!window.__assessmentReloadMarker && !!document.querySelector('.app-header')")) throw Error("Assessment page did not finish reloading");
    await click("Open privacy operations"); await chooseFile(backupFile);
    await until("document.querySelector('#privacy-operations [role=status]').textContent.includes('restored')"); await click("Assessment");
    await click("1. Scope");
    check("assessment restores in a fresh page session", await evaluate("document.getElementById('assessment-round').options.length === 2 && document.getElementById('assessment-organisation').value === 'Fictional टीम'"));
    await click("Readiness records"); await set("record-kind", "source");
    await set("record-reference", "act"); await click("Save review record");
    check("readiness records preserve incomplete drafts", (await status()).includes("Review record saved") && await evaluate("document.getElementById('assessment-record-picker').options.length === 2"));
    const sourceId = await evaluate("document.getElementById('assessment-record-picker').options[1].value"); await set("record-picker", sourceId);
    await set("record-status", "reviewed"); await click("Save review record");
    check("readiness records reject unsupported review decisions", !(await status()).includes("Review record saved"));
    await fill([["record-url", catalog.legalSources[0].url], ["record-version", "Official Act"], ["record-verification", "verified"], ["record-effectiveOn", "2027-05-13"],
      ["record-affectedQuestions", "scope,schedule"], ["record-impact", "Fictional applicability exercise"], ["record-change", "no_change"], ["record-reviewer", "Reviewer"], ["record-reviewed-on", "2026-12-05"], ["record-review-due", "2099-01-01"]]);
    await evaluate("document.querySelectorAll('input[id^=assessment-record-evidence-]').forEach(e => { e.checked = true; e.dispatchEvent(new Event('change', {bubbles:true})); })");
    await set("record-status", "reviewed"); await click("Save review record");
    check("source reviews save evidence and amendment impact", (await status()).includes("Review record saved") && await evaluate("document.getElementById('assessment-record-picker').options[1].textContent.includes('reviewed')"));
    await evaluate("document.getElementById('assessment-source-owner').closest('details').querySelector('summary').click()");
    await fill([["source-owner", "Fictional content lead"], ["source-identified", "2026-12-05"], ["source-due", "2026-12-06"], ["record-change", "open"]]);
    await evaluate("document.getElementById('assessment-source-template-0').click()"); await click("Save review record");
    check("source-change queue retains assigned template review", (await status()).includes("Review record saved") && (await moduleText()).includes("Fictional content lead · due 2026-12-06"));
    await fill([["record-change", "resolved"], ["record-actionEvidence", "Exercised English sample against the revised source and evidence pack"], ["record-status", "reviewed"]]);
    await click("Save review record");
    check("source change asks which template version was inspected", (await status()).includes("inspected version"));
    await fill([["source-version-breach-notice-en", "sample-v2"], ["record-status", "reviewed"]]);
    await click("Save review record");
    check("evidenced template re-review clears its open change", (await status()).includes("Review record saved") && !(await moduleText()).includes("Source changes awaiting re-review"));
    await set("record-kind", "retention");
    await fill([["record-purpose", "support"], ["record-reference", "Fictional retention plan"], ["record-rule6", "applies"], ["record-rule6Basis", "Fictional scope"], ["record-securityFrom", "2026-12-05T00:00:00+05:30"],
      ["record-rule8", "applies"], ["record-rule8Basis", "Fictional processing records"], ["record-processedAt", "2026-12-05T00:00:00+05:30"], ["record-purposeEndsAt", "2026-12-06T00:00:00+05:30"], ["record-eraseAt", "2026-12-06T00:00:00+05:30"]]);
    await click("Check dates and calculations");
    check("retention review explains minimum dates and early-erasure conflicts", await evaluate("document.querySelector('.assessment-record-preview').textContent.includes('2027-12-04T18:30:00') && document.querySelector('.assessment-record-preview').textContent.includes('precedes')"));
    if (process.env.CAPTURE_ASSESSMENT_UI === "1") {
      await s("Emulation.setDeviceMetricsOverride", { width: 1280, height: 1000, deviceScaleFactor: 1, mobile: false });
      await evaluate("document.querySelector('.assessment-record-preview').scrollIntoView({block:'center'})");
      const shot = await s("Page.captureScreenshot", { format: "png" });
      fs.writeFileSync(path.join(process.cwd(), "dist", "assessment-retention.png"), Buffer.from(shot.result.data, "base64"));
    }
    await click("Save review record");
    check("retention decisions remain drafts until reviewed", (await status()).includes("Review record saved") && await evaluate("document.getElementById('assessment-record-picker').options[1].textContent.includes('draft')"));
    await s("Emulation.setDeviceMetricsOverride", { width: 360, height: 780, deviceScaleFactor: 1, mobile: true });
    for (const label of ["1. Scope", "2. Questionnaire", "3. Findings & actions", "4. DPIA", "Evidence register", "Readiness records", "5. Report & reviews"]) {
      await click(label);
      check("assessment mobile layout: " + label, await evaluate("document.documentElement.scrollWidth <= 360"));
    }
    check("assessment inputs have accessible names", await evaluate("[...document.querySelectorAll('.assessment-module input,.assessment-module textarea,.assessment-module select')].every(e => e.labels?.length || e.getAttribute('aria-label'))"));
    check("assessment renders imported evidence as text", await evaluate("document.querySelectorAll('img[onerror]').length === 0 && document.querySelector('.assessment-report').textContent.includes('<img src=x onerror=alert(1)>')"));
    await click("2. Questionnaire");
    const complete = completedScopeReview(catalog, "2026-12-05", [purpose], backup.assessments[0].id);
    const completeFile = path.join(work, "complete-assessment.json"); fs.writeFileSync(completeFile, JSON.stringify({ format: "dpdp-privacy-workspace", version: 1, inventory: [purpose], assessments: [complete] }));
    // Preserve the synthetic record edits before replacing this workspace with the sign-off fixture.
    await click("Export privacy workspace");
    await chooseFile(completeFile);
    await until("document.getElementById('assessment-round').options.length === 1"); await click("5. Report & reviews");
    await fill([["signoff-reviewer", "Accountable reviewer"], ["signoff-date", "2026-12-05"], ["signoff-note", "Synthetic completed review"]]);
    await click("Sign off assessment");
    check("assessment permits sign-off only after completing the review workflow", (await status()).includes("Assessment signed off") && (await moduleText()).includes("read-only"));
    await click("1. Scope");
    check("signed assessment rounds lock editing", await evaluate("document.getElementById('assessment-organisation').matches(':disabled')"));
    await click("Export privacy workspace");
    if (process.env.CAPTURE_ASSESSMENT_UI === "1") {
      await s("Emulation.setDeviceMetricsOverride", { width: 1280, height: 1000, deviceScaleFactor: 1, mobile: false });
      await click("1. Scope"); const shot = await s("Page.captureScreenshot", { format: "png" });
      fs.writeFileSync(path.join(process.cwd(), "dist", "assessment-workspace.png"), Buffer.from(shot.result.data, "base64"));
    }
    const pageEvents = events.filter(e => e.sessionId === sessionId);
    check("assessment has no browser exceptions or CSP violations", !pageEvents.some(e => e.method === "Runtime.exceptionThrown" || e.method === "Log.entryAdded" && /Content Security Policy/i.test(e.params.entry.text)));
    check("assessment makes no external requests", !pageEvents.some(e => e.method === "Network.requestWillBeSent" && !e.params.request.url.startsWith(origin + "/") && !/^(blob:|data:)/.test(e.params.request.url)));
  } finally {
    await send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: defaultDownloads });
    await send("Target.closeTarget", { targetId });
  }
}
