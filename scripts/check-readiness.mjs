import fs from "node:fs";
import path from "node:path";

export async function checkReadiness(send, check, origin, work, defaultDownloads, events) {
  const downloads = path.join(work, "readiness-downloads"); fs.mkdirSync(downloads);
  const { result: { targetId } } = await send("Target.createTarget", { url: "about:blank" });
  const { result: { sessionId } } = await send("Target.attachToTarget", { targetId, flatten: true });
  const s = (method, params = {}) => send(method, params, sessionId);
  const evaluate = async expression => {
    const r = await s("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true, userGesture: true });
    if (r.result?.exceptionDetails) throw Error("Readiness check: " + JSON.stringify(r.result.exceptionDetails));
    return r.result?.result?.value;
  };
  const until = async expression => { for (let n = 0; n < 100; n++) { if (await evaluate(expression)) return true; await new Promise(r => setTimeout(r, 60)); } return false; };
  const click = label => evaluate(`(() => { const b = [...document.querySelectorAll('button')].find(b => b.textContent === ${JSON.stringify(label)} && b.getClientRects().length); if (!b) throw Error('Missing button: ' + ${JSON.stringify(label)}); b.click(); })()`);
  const set = (id, value) => evaluate(`(() => { const e = document.getElementById(${JSON.stringify(id)}); if (!e) throw Error('Missing input: ' + ${JSON.stringify(id)}); e.value = ${JSON.stringify(value)}; e.dispatchEvent(new Event('input', {bubbles:true})); e.dispatchEvent(new Event('change', {bubbles:true})); })()`);
  const fill = async pairs => { for (const [id, value] of pairs) await set(id, value); };
  const status = () => evaluate("document.querySelector('#privacy-operations [role=status]').textContent");
  const chooseFile = async (selector, file) => {
    const { result: { root } } = await s("DOM.getDocument");
    const { result: { nodeId } } = await s("DOM.querySelector", { nodeId: root.nodeId, selector });
    await s("DOM.setFileInputFiles", { nodeId, files: [file] });
  };
  try {
    for (const method of ["Page.enable", "Runtime.enable", "DOM.enable", "Log.enable", "Network.enable"]) await s(method);
    await send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: downloads });
    await s("Page.navigate", { url: origin + "/index.html" });
    await until("!!document.querySelector('.app-header')");
    await click("Check company DPDP readiness"); await click("New assessment");
    check("company readiness opens directly from the landing page", await evaluate("!!document.getElementById('readiness-company-name')"));
    await fill([["readiness-company-name", "Fictional Example Company"], ["readiness-company-industry", "Software services"], ["readiness-company-services", "Customer support\nRecruitment"],
      ["readiness-company-owner", "Privacy lead"], ["readiness-company-countries", "India"], ["readiness-company-employees", "yes"], ["readiness-company-customers", "yes"], ["readiness-company-vendors", "yes"]]);
    await click("Save company profile");
    check("company profile prepares an unassessed readiness dashboard", await evaluate("document.querySelector('.readiness-hero').textContent.includes('Fictional Example Company') && document.querySelector('.readiness-hero').textContent.includes('Not assessed')"));
    await click("1. Scope");
    check("company profile creates a draft scope without deciding the legal role", await evaluate("document.getElementById('assessment-scope').value.includes('Recruitment') && document.getElementById('assessment-role').value === 'undetermined'"));
    await click("Guided check");
    check("guided questions include plain explanations and suggested departments", await evaluate("document.querySelector('.assessment-module').textContent.includes('Suggested team: Privacy') && document.querySelector('.assessment-module').textContent.includes('Evidence example:')"));
    await fill([["readiness-guided-response", "yes"], ["readiness-guided-notes", "Activity map exists"]]); await click("Save response and continue");
    check("guided yes response advances without claiming evidence verification", await evaluate("document.querySelector('.assessment-module h3').textContent.includes('2 of 26') && [...document.querySelectorAll('.assessment-stat')].some(e => e.textContent.includes('0/26Questions reviewed'))"));
    await set("readiness-guided-response", "unknown"); await click("Save response and continue");
    await click("Team workspace"); await set("readiness-team-question", "security");
    await fill([["readiness-team-assignee", "Security colleague"], ["readiness-team-due", "2099-01-01"], ["readiness-team-note", "Review the access controls"], ["readiness-team-status", "submitted"]]);
    await click("Save team assignment");
    check("department colleagues can submit contributions without verifying answers", (await status()).includes("Team assignment saved") && await evaluate("document.getElementById('readiness-team-status').value === 'submitted'"));
    await fill([["readiness-comment-author", "Privacy colleague"], ["readiness-comment-text", "Please review <img src=x onerror=alert(1)>"]]); await click("Add discussion note");
    check("team discussion is retained and rendered safely as text", await evaluate("document.querySelector('.assessment-module').textContent.includes('Please review <img') && !document.querySelector('img[onerror]')"));
    await click("Guided check"); await fill([["readiness-guided-response", "gap"], ["readiness-guided-notes", "Revoked access is still active"]]); await click("Save response and continue");
    await click("Readiness dashboard");
    check("readiness highlights a critical security gap", await evaluate("[...document.querySelectorAll('.readiness-stats .assessment-stat')].some(e => e.textContent === '1Critical gaps') && document.querySelector('.readiness-hero').textContent.includes('Needs action')"));
    await click("Improvement plan"); await click("Generate suggested actions");
    check("improvement plan includes prioritised owned actions and dependencies", await evaluate("document.querySelectorAll('.readiness-action').length === 26 && document.querySelector('.readiness-action').textContent.includes('critical') && document.querySelector('.readiness-action').textContent.includes('Security colleague') && document.querySelector('.readiness-plan').textContent.includes('Depends on:')"));
    await click("Generate suggested actions");
    check("regenerating the plan preserves existing actions without duplicates", (await status()).includes("0 suggested action(s)") && await evaluate("document.querySelectorAll('.readiness-action').length === 26"));
    await click("Export privacy workspace");
    const backup = path.join(downloads, "privacy-workspace.json");
    for (let n = 0; n < 80 && !fs.existsSync(backup); n++) await new Promise(r => setTimeout(r, 60));
    const data = JSON.parse(fs.readFileSync(backup, "utf8"));
    check("backup retains company team discussion and action dependencies", data.assessments[0].company.name === "Fictional Example Company" && data.assessments[0].team.comments.length === 1 && data.assessments[0].findings.some(f => f.dependencies.length));
    await evaluate("document.querySelector('.secure-workspace').open = true");
    await fill([["workspace-passphrase", "fictional test backup passphrase"], ["workspace-passphrase-confirm", "fictional test backup passphrase"]]);
    await click("Download encrypted backup");
    check("encrypted backup download clears the passphrase", await until("document.querySelector('#privacy-operations [role=status]').textContent.includes('Encrypted backup download requested') && !document.getElementById('workspace-passphrase').value"));
    const encrypted = path.join(downloads, "privacy-workspace.encrypted.json");
    for (let n = 0; n < 80 && !fs.existsSync(encrypted); n++) await new Promise(r => setTimeout(r, 60));
    check("encrypted backup omits readable company information", fs.existsSync(encrypted) && !fs.readFileSync(encrypted, "utf8").includes("Fictional Example Company"));
    await evaluate("window.__readinessReloadMarker = true");
    await s("Page.reload");
    if (!await until("!window.__readinessReloadMarker && !!document.querySelector('.app-header')")) throw Error("Readiness page did not finish reloading");
    await click("Open privacy operations");
    await evaluate("document.querySelector('.secure-workspace').open = true");
    await set("workspace-passphrase", "incorrect but long passphrase"); await chooseFile("#workspace-encrypted-file", encrypted); await click("Restore encrypted backup");
    check("wrong backup passphrase leaves the current workspace intact", await until("document.querySelector('#privacy-operations [role=status]').textContent.includes('Could not unlock')"));
    await set("workspace-passphrase", "fictional test backup passphrase"); await chooseFile("#workspace-encrypted-file", encrypted); await click("Restore encrypted backup");
    check("encrypted backup restores in a fresh browser session", await until("document.querySelector('#privacy-operations [role=status]').textContent.includes('Encrypted workspace restored')"));
    await click("Assessment"); await click("Readiness dashboard");
    check("restored readiness includes the company and its critical gap", await evaluate("document.querySelector('.readiness-hero').textContent.includes('Fictional Example Company') && [...document.querySelectorAll('.readiness-stats .assessment-stat')].some(e => e.textContent === '1Critical gaps')"));
    await s("Emulation.setDeviceMetricsOverride", { width: 360, height: 780, deviceScaleFactor: 1, mobile: true });
    for (const label of ["Company profile", "Guided check", "Readiness dashboard", "Improvement plan", "Team workspace"]) {
      await click(label); check("company readiness mobile layout: " + label, await evaluate("document.documentElement.scrollWidth <= 360"));
    }
    await click("Readiness dashboard"); await click("Download readiness overview");
    const report = path.join(downloads, "company-readiness.txt");
    for (let n = 0; n < 80 && !fs.existsSync(report); n++) await new Promise(r => setTimeout(r, 60));
    check("company readiness overview includes department assignments and priorities", fs.readFileSync(report, "utf8").includes("DEPARTMENT ASSIGNMENTS") && fs.readFileSync(report, "utf8").includes("Critical gaps: 1"));
    if (process.env.CAPTURE_ASSESSMENT_UI === "1") {
      await s("Emulation.setDeviceMetricsOverride", { width: 1280, height: 1000, deviceScaleFactor: 1, mobile: false });
      await evaluate("document.querySelector('.assessment-module').scrollIntoView({block:'start'})");
      const shot = await s("Page.captureScreenshot", { format: "png" }); fs.writeFileSync(path.join(process.cwd(), "dist/company-readiness.png"), Buffer.from(shot.result.data, "base64"));
    }
    const logs = events.filter(e => e.sessionId === sessionId);
    check("company readiness has no browser exceptions CSP violations or external requests", !logs.some(e => e.method === "Runtime.exceptionThrown" || e.method === "Log.entryAdded" && /Content Security Policy/i.test(e.params.entry.text) || e.method === "Network.requestWillBeSent" && !e.params.request.url.startsWith(origin + "/") && !/^(blob:|data:)/.test(e.params.request.url)));
  } finally { await send("Target.closeTarget", { targetId }); await send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: defaultDownloads }); }
}
