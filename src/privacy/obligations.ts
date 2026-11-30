import { isText, objectWithKeys } from "./model";

export const obligationGuidance = {
  children: {
    title: "Children’s data", law: "Act sections 2(f) and 9; Rules 10 and 12; Fourth Schedule",
    trigger: "Does the activity process personal data about anyone under 18?",
    controls: ["Record how parental consent is verified before processing.", "Check potential harm, tracking, behavioural monitoring and targeted advertising.", "For any claimed exception, identify the specific class or purpose, applicable condition and affected obligation."]
  },
  guardian: {
    title: "Lawful guardians", law: "Act section 9(1); Rule 11",
    trigger: "Does this activity involve a person with a disability who has a lawful guardian under the applicable law?",
    controls: ["Confirm the guardian’s authority and the scope of the appointment with the responsible reviewer.", "Record the appointment verification and consent evidence references before processing. Keep personal documents in the authorised system."]
  },
  significant: {
    title: "Significant Data Fiduciary", law: "Act section 10; Rule 13",
    trigger: "Has the Central Government notified this organisation or its class as a Significant Data Fiduciary?",
    controls: ["Record the notification and designation date, India-based DPO and independent auditor roles.", "Schedule the impact assessment and audit for each twelve-month period from designation. Record the report of significant observations to the Board.", "Review risks from technical measures, including algorithms, and orders covering specified data and traffic data."]
  },
  transfers: {
    title: "Cross-border transfers", law: "Act sections 3 and 16; Rules 13(4) and 15",
    trigger: "Is personal data transferred outside India as part of this activity?",
    controls: ["Identify the destination, recipient, data categories and responsible processor.", "Record applicable government orders and sector-specific restrictions and who checked them.", "Review any applicable restrictions for a notified Significant Data Fiduciary and specified data."]
  },
  exemption: {
    title: "Exemptions", law: "Act sections 3 and 17; Rule 16 and Second Schedule where relevant",
    trigger: "Is a scope exclusion, statutory exemption or notified exception claimed for a specific processing activity?",
    controls: ["Identify the precise provision, affected purpose and evidence for each condition.", "Identify the duties that continue to apply, the basis for that conclusion and a trigger for reassessment.", "For a notification-specific claim, record the notification and verify its coverage and effective date."]
  },
} as const;

export type ObligationKind = keyof typeof obligationGuidance;
export type AssessmentResult = "undetermined" | "applies" | "outside_scope" | "exception_claimed";

export interface ObligationAssessment {
  id: string;
  kind: ObligationKind;
  purposeId: string;
  owner: string;
  result: AssessmentResult;
  basis: string;
  evidence: string;
  nextAction: string;
  reviewedOn: string;
  reviewDue: string;
}

export function validReviewDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(value + "T00:00:00Z");
  return Number.isFinite(time) && new Date(time).toISOString().startsWith(value + "T");
}

export function validateObligations(value: unknown, purposes: ReadonlySet<string>): string | null {
  if (value === undefined) return null;
  if (!Array.isArray(value)) return "Expected a list of conditional assessments.";
  const ids = new Set<string>();
  const keys = ["id", "kind", "purposeId", "owner", "result", "basis", "evidence", "nextAction", "reviewedOn", "reviewDue"];
  for (const row of value) {
    if (!objectWithKeys(row, keys) || !isText(row["id"]) || ids.has(row["id"]) || !Object.hasOwn(obligationGuidance, String(row["kind"])) ||
        typeof row["kind"] !== "string" || !["undetermined","applies","outside_scope","exception_claimed"].includes(String(row["result"])) ||
        typeof row["result"] !== "string" || !isText(row["purposeId"], true) || (row["purposeId"] !== "" && !purposes.has(row["purposeId"]))) {
      return "Each assessment needs a distinct ID, a supported review topic and a valid scope.";
    }
    if (!isText(row["owner"]) || !isText(row["nextAction"]) || !isText(row["basis"], true) || !isText(row["evidence"], true)) {
      return "Enter the responsible role and next action. Use references for evidence.";
    }
    if (row["result"] !== "undetermined" && !(isText(row["basis"]) && isText(row["evidence"]))) {
      return "An applicability decision requires a reason and a supporting evidence reference.";
    }
    if (!validReviewDate(row["reviewedOn"]) || !validReviewDate(row["reviewDue"]) || row["reviewDue"] < row["reviewedOn"]) {
      return "Enter valid assessment and review dates. The next review must follow or match the assessment date.";
    }
    ids.add(row["id"]);
  }
  return null;
}
