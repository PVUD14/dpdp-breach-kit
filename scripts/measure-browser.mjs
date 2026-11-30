// Run via node scripts/check-network.mjs --measure-load after building the application.
// Each cohort uses fresh, independent browser caches. Only the loopback fixture is reachable.
import { setTimeout as delay } from "node:timers/promises";

const cohorts = 3;
const concurrentUsers = 4;

function navigationMetrics() {
  const nav = performance.getEntriesByType("navigation")[0];
  if (!document.querySelector("#app[data-view=landing]") || !nav?.loadEventEnd) return null;
  const entries = [nav, ...performance.getEntriesByType("resource")].filter(entry => entry.name.startsWith(location.origin + "/"));
  return {
    loadMs: nav.loadEventEnd,
    domReadyMs: nav.domContentLoadedEventEnd,
    transferBytes: entries.reduce((total, entry) => total + entry.transferSize, 0),
    landingNodes: document.querySelectorAll("*").length,
  };
}

function completeJourney() {
  function click(label) {
    const button = [...document.querySelectorAll("button")].find(item => item.textContent === label);
    if (!button?.checkVisibility()) throw new Error("Unavailable button: " + label);
    button.click();
  }
  function timed(action) {
    const start = performance.now();
    action();
    return performance.now() - start;
  }
  const privacyOpenMs = timed(() => click("Open privacy operations"));
  if (document.querySelector("#privacy-operations").hidden) throw new Error("Privacy workspace did not open");
  click("Accountability");
  if (!document.querySelector("#privacy-operations button[aria-pressed=true]")?.textContent.includes("Accountability")) throw new Error("Accountability module failed");
  click("Return to breach guide");
  const guideOpenMs = timed(() => click("Start a new incident"));
  if (document.querySelectorAll(".incident-choice").length !== 6) throw new Error("Missing incident choices");
  document.querySelector(".incident-choice").click();
  document.querySelector(".reviewer-shortcut-wrap summary").click();
  const reviewerOpenMs = timed(() => click("Open full incident form"));
  const field = document.querySelector("#f-description-nature");
  const fiveEditsMs = timed(() => {
    field.value = "Fictional update";
    for (const character of " 1234") {
      field.value += character;
      field.dispatchEvent(new Event("input", { bubbles: true }));
    }
  });
  if (document.querySelector("main").hidden || !document.querySelector("pre.draft")?.textContent.includes(field.value)) throw new Error("Reviewer draft did not reflect edits");
  return { privacyOpenMs, guideOpenMs, reviewerOpenMs, fiveEditsMs };
}

async function user(send, url) {
  async function call(method, params, sessionId) {
    const reply = await Promise.race([send(method, params, sessionId), delay(20_000, null, { ref: false })]);
    if (!reply) throw new Error(method + " timed out");
    if (reply.error) throw new Error(method + ": " + reply.error.message);
    return reply.result;
  }
  const { browserContextId } = await call("Target.createBrowserContext");
  try {
    const { targetId } = await call("Target.createTarget", { url: "about:blank", browserContextId });
    const { sessionId } = await call("Target.attachToTarget", { targetId, flatten: true });
    const tab = (method, args) => call(method, args, sessionId);
    async function evaluate(fn) {
      const result = await tab("Runtime.evaluate", { expression: "(" + fn.toString() + ")()", returnByValue: true, userGesture: true });
      if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
      return result.result.value;
    }
    await tab("Network.enable");
    await tab("Network.emulateNetworkConditions", { offline: false, latency: 30, downloadThroughput: 500_000, uploadThroughput: 500_000 });
    async function navigate() {
      await tab("Page.navigate", { url });
      const deadline = Date.now() + 20_000;
      while (Date.now() < deadline) {
        const metrics = await evaluate(navigationMetrics);
        if (metrics) return metrics;
        await delay(25);
      }
      throw new Error("Landing page did not finish loading within 20 seconds");
    }
    const cold = await navigate();
    await tab("Page.navigate", { url: "about:blank" });
    const warm = await navigate();
    return { cold, warm, interactions: await evaluate(completeJourney) };
  } finally {
    await call("Target.disposeBrowserContext", { browserContextId });
  }
}

export async function measureBrowser(send, url, browser) {
  const samples = [];
  for (let i = 0; i < cohorts; i++) {
    samples.push(...await Promise.all(Array.from({ length: concurrentUsers }, () => user(send, url))));
  }
  const metrics = {};
  for (const group of ["cold", "warm", "interactions"]) {
    for (const key of Object.keys(samples[0][group])) {
      const ordered = samples.map(sample => sample[group][key]).sort((a, b) => a - b);
      const percentile = q => Number(ordered[Math.ceil(q * ordered.length) - 1].toFixed(1));
      metrics[group + "." + key] = { p50: percentile(.50), p95: percentile(.95) };
    }
  }
  console.log(JSON.stringify({ browser, concurrentUsers, cohorts, completedJourneys: samples.length, metrics }, null, 2));
}
