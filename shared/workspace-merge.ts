import { parsePrivacyWorkspace, type PrivacyWorkspace } from "../src/privacy/model";

type Unit = Record<string, unknown>;
type Area = "workspace" | "round" | "team" | "unit";
export interface WorkspaceDifference {
  label: string;
  side: "local" | "saved" | "both" | "conflict";
  local: unknown;
  saved: unknown;
}
export interface WorkspaceComparison {
  changes: WorkspaceDifference[];
  merged: PrivacyWorkspace | null;
  reason: string;
}

const object = (value: unknown): value is Unit => Boolean(value && typeof value === "object" && !Array.isArray(value));
const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
function containsDecision(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(containsDecision);
  if (!object(value)) return false;
  if (value["signoff"] || value["reviewedOn"] || value["verifiedOn"] || value["verifiedBy"] ||
      ["verified","not_applicable","accepted","changes_requested","approved","closed","reviewed"].includes(String(value["status"])) ||
      ["approved", "mitigated", "accepted", "revise"].includes(String(value["decision"]))) return true;
  return Object.values(value).some(containsDecision);
}
function changedQuestions(before: Unit, after: Unit): Set<string> {
  const rows = (run: Unit) => [...(Array.isArray(run["answers"]) ? run["answers"] : []),
    ...(object(run["team"]) && Array.isArray(run["team"]["assignments"]) ? run["team"]["assignments"] : [])] as Unit[];
  const a = rows(before), b = rows(after);
  return new Set([...a,...b].map(row => String(row["questionId"])).filter(id =>
    !equal(a.filter(row=>row["questionId"]===id), b.filter(row=>row["questionId"]===id))));
}

// A question answer and its departmental contribution depend on each other. Published decisions,
// evidence collections, ordered operational event streams and non-question assessment fields stay atomic.
export function compareWorkspaces(base: PrivacyWorkspace, local: PrivacyWorkspace, saved: PrivacyWorkspace): WorkspaceComparison {
  const changes: WorkspaceDifference[] = [];
  let reason = "";
  function change(label: string, before: unknown, mine: unknown, theirs: unknown, area: Area): unknown {
    const mineChanged = !equal(before,mine), theirsChanged = !equal(before,theirs);
    if (!mineChanged && !theirsChanged) return theirs;
    const report = (side: WorkspaceDifference["side"]) => { changes.push({label,side,local:mine,saved:theirs}); };
    if (equal(mine,theirs)) { report("both"); return theirs; }
    if (area === "round" && before === undefined && mineChanged && theirsChanged) {
      report("conflict"); reason ||= "Both copies created different assessments with the same ID."; return theirs;
    }
    if (area === "round" && [before,mine,theirs].some(v=>object(v) && v["signoff"])) {
      report("conflict"); reason ||= "Signed assessment changes require manual reconciliation."; return theirs;
    }
    if (area === "round" && mineChanged && theirsChanged && object(before) && object(mine) && object(theirs)) {
      const localQuestions = changedQuestions(before,mine);
      if ([...changedQuestions(before,theirs)].some(id=>localQuestions.has(id))) {
        report("conflict"); reason ||= "Both copies changed the same question or its assignment."; return theirs;
      }
      const context = ["profile","company","inventoryScope","evidenceItems","evidenceRepositories","records","dpia","catalogVersion","previousId","findings"];
      if (context.some(key=>!equal(before[key],mine[key]) || !equal(before[key],theirs[key]))) {
        report("conflict"); reason ||= "Concurrent changes to assessment scope, evidence, findings or impact decisions need manual review."; return theirs;
      }
    }
    if (area !== "unit" && object(mine) && object(theirs) && (object(before) || before === undefined)) {
      const prior = object(before) ? before : {};
      const result: Unit = {};
      for (const key of new Set([...Object.keys(prior),...Object.keys(theirs),...Object.keys(mine)])) {
        const path = label ? label + " / " + key : key;
        const rowKey = area === "workspace" && ["inventory","assessments"].includes(key) ? "id" :
          (area === "round" && key === "answers" || area === "team" && key === "assignments") ? "questionId" : "";
        let next;
        // Whole collection removal is an explicit edit. Preserve absent optional collections.
        if (rowKey && (prior[key] === undefined || Array.isArray(prior[key])) && Array.isArray(theirs[key]) && Array.isArray(mine[key])) {
          const b = (prior[key] ?? []) as Unit[], m = mine[key] as Unit[], t = theirs[key] as Unit[];
          const keys = (rows: Unit[]) => rows.map(row=>String(row[rowKey]));
          const localIds = new Set(keys(m)), savedIds = new Set(keys(t));
          const baseIds = new Set(keys(b));
          const common = new Set([...baseIds].filter(id=>localIds.has(id) && savedIds.has(id)));
          const insertedBeforeExisting = (rows: Unit[]) => {
            let inserted = false;
            for (const id of keys(rows)) {
              if (!baseIds.has(id)) inserted = true;
              else if (inserted) return true;
            }
            return false;
          };
          const order = (rows: Unit[]) => keys(rows).filter(id=>common.has(id));
          if (!equal(order(b),order(m)) || !equal(order(b),order(t)) ||
              !equal(b,m) && !equal(b,t) && (insertedBeforeExisting(m) || insertedBeforeExisting(t))) {
            next = change(path,prior[key],mine[key],theirs[key],"unit");
          } else {
            const indexed = (rows: Unit[]) => new Map(rows.map(row=>[String(row[rowKey]),row]));
            const bm = indexed(b), mm = indexed(m), tm = indexed(t);
            const preferred = equal(b,t) ? mm : tm;
            next = [...new Set([...preferred.keys(),...tm.keys(),...mm.keys(),...bm.keys()])].map(id =>
              change(path+" / "+id,bm.get(id),mm.get(id),tm.get(id),key === "assessments" ? "round" : "unit")).filter(v=>v !== undefined);
          }
        } else next = change(path,prior[key],mine[key],theirs[key],area === "round" && key === "team" ? "team" : "unit");
        if (next !== undefined) result[key] = next;
      }
      return result;
    }
    if (containsDecision(before) || containsDecision(mine) || containsDecision(theirs)) {
      report("conflict"); reason ||= "Reviewed or approved entries require manual reconciliation."; return theirs;
    }
    if (mineChanged && theirsChanged) { report("conflict"); reason ||= "Both copies changed the same entry."; return theirs; }
    report(mineChanged ? "local" : "saved");
    return mineChanged ? mine : theirs;
  }
  // A simultaneous inventory change can invalidate another editor's review of that scope.
  const apartFromInventory = ({inventory: _inventory,...rest}: PrivacyWorkspace) => rest;
  if (!equal(base.inventory,local.inventory) && !equal(apartFromInventory(base),apartFromInventory(saved)) ||
      !equal(base.inventory,saved.inventory) && !equal(apartFromInventory(base),apartFromInventory(local))) {
    reason = "An inventory change overlaps work that depends on the processing scope. Compare the drafts manually.";
  }
  // Consent, erasure and rights streams can refer to the same individual or decision.
  // Changed operational streams need an operator to review the downstream implications.
  const operations = ({safeguards,obligations,consent,rightsCases,erasureJobs}: PrivacyWorkspace) =>
    ({safeguards,obligations,consent,rightsCases,erasureJobs});
  if (!equal(base,local) && !equal(base,saved) && !equal(local,saved) &&
      (!equal(operations(base),operations(local)) || !equal(operations(base),operations(saved)))) {
    reason = "Concurrent operational changes require manual reconciliation.";
  }
  const result = change("",base,local,saved,"workspace");
  let merged: PrivacyWorkspace | null = null;
  if (!reason) {
    try { merged = parsePrivacyWorkspace(JSON.stringify(result)); }
    catch (error) { reason = error instanceof Error ? error.message : "The combined workspace failed validation."; }
  }
  return {changes,merged,reason};
}
