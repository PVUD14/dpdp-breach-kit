import { validateObligations, type ObligationAssessment } from "./obligations";
import { validateSafeguards, type Safeguards } from "./safeguards";
import { erasureIssue, type ErasureJob } from "./retention";
import { rightsCasesIssue, type RightsCase } from "./rights";
import { validateConsent, type ConsentRecords } from "./consent";
import { validateAssessments, type AssessmentRun } from "./assessment";
export type ProcessingGround = "pending" | "consent" | "legitimate_use";

export interface ProcessingPurpose {
  id: string;
  serviceId: string;
  serviceName: string;
  purpose: string;
  ground: ProcessingGround;
  groundReference: string;
  categories: string[];
  ownerRole: string;
  systems: string[];
  processors: string[];
  destinations: string[];
  retention: string;
}

export interface PrivacyWorkspace {
  format: "dpdp-privacy-workspace";
  version: 1;
  inventory: ProcessingPurpose[];
  safeguards?: Safeguards;
  obligations?: ObligationAssessment[];
  consent?: ConsentRecords;
  rightsCases?: RightsCase[];
  erasureJobs?: ErasureJob[];
  assessments?: AssessmentRun[];
}

export const maxWorkspaceBytes = 1_000_000;

export function emptyPrivacyWorkspace(): PrivacyWorkspace {
  return { format: "dpdp-privacy-workspace", version: 1, inventory: [] };
}

export function objectWithKeys(value: unknown, allowed: readonly string[]): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).every(key => allowed.includes(key));
}

export function isText(value: unknown, allowEmpty = false): value is string {
  return typeof value === "string" && value.length <= 2000 && (allowEmpty || value.trim().length > 0);
}

function isList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(s => isText(s) && !/[\r\n]/.test(s)) && new Set(value).size === value.length;
}

export function validatePrivacyWorkspace(raw: unknown): string | null {
  if (!objectWithKeys(raw, ["format", "version", "inventory", "consent", "rightsCases", "erasureJobs", "safeguards", "obligations", "assessments"]) || raw["format"] !== "dpdp-privacy-workspace" || raw["version"] !== 1 ||
      !Array.isArray(raw["inventory"])) return "Choose a supported privacy workspace backup.";
  const ids = new Set<string>();
  const serviceNames = new Map<string, string>();
  const keys = ["id", "serviceId", "serviceName", "purpose", "ground", "groundReference", "categories", "ownerRole",
    "systems", "processors", "destinations", "retention"];
  for (const row of raw["inventory"]) {
    if (!objectWithKeys(row, keys) || !["id", "serviceId", "serviceName", "purpose"].every(k => isText(row[k])) ||
        !["ownerRole", "groundReference", "retention"].every(k => isText(row[k], true)) ||
        !["systems", "processors", "destinations", "categories"].every(k => isList(row[k]))) return "Check the inventory fields and list entries.";
    const id = String(row["id"]), serviceId = String(row["serviceId"]), name = String(row["serviceName"]);
    if (ids.has(id)) return "Each processing purpose requires a distinct ID.";
    if (serviceNames.has(serviceId) && serviceNames.get(serviceId) !== name) return "Use the same service name for all purposes linked to its ID.";
    if (!["pending", "consent", "legitimate_use"].includes(String(row["ground"]))) return "Select a supported processing ground.";
    if (row["ground"] === "legitimate_use" && !isText(row["groundReference"])) return "Record the applicable legitimate use and the reason it applies.";
    ids.add(id); serviceNames.set(serviceId, name);
  }
  const consentIssue = raw["consent"] === undefined ? null : validateConsent(raw["consent"], raw["inventory"] as ProcessingPurpose[]);
  const safeguardsIssue = raw["safeguards"] === undefined ? null : validateSafeguards(raw["safeguards"], raw["inventory"] as ProcessingPurpose[]);
  return consentIssue ?? safeguardsIssue ?? validateAssessments(raw["assessments"]) ?? validateObligations(raw["obligations"], ids) ?? rightsCasesIssue(raw["rightsCases"]) ?? erasureIssue(raw["erasureJobs"], raw["inventory"] as ProcessingPurpose[], raw["rightsCases"] as RightsCase[] | undefined);
}

export function parsePrivacyWorkspace(text: string): PrivacyWorkspace {
  if (new TextEncoder().encode(text).length > maxWorkspaceBytes) throw new Error("The workspace exceeds the 1 MB file limit.");
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { throw new Error("The file does not contain valid JSON."); }
  const error = validatePrivacyWorkspace(raw);
  if (error) throw new Error(error);
  return raw as PrivacyWorkspace;
}

export function inventoryPrefill(purpose: ProcessingPurpose, existing: readonly string[]): string[] {
  const known = new Set(existing.map(value => value.trim().toLowerCase()));
  return purpose.categories.filter(value => {
    const key = value.trim().toLowerCase();
    if (known.has(key)) return false;
    known.add(key); return true;
  });
}
