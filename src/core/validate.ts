import { closureIssues } from "./closure";
import type { VendorUpdate } from "./vendor";
import { correspondenceIssues } from "./communications";
import schema from "./incident.schema.json";
import schemaV2 from "./incident.v2.schema.json";
import { parseIsoWithOffset } from "./time";
import type { Incident } from "./types";

/**
 * Validates an unknown value against incident.schema.json.
 *
 * Interprets only the keywords the schema uses (type, const, enum, properties, required,
 * additionalProperties:false, items, minLength, minimum, pattern, $ref to #/$defs,
 * format "date-time"). Driving validation from the schema keeps the two from drifting
 * without adding a validator dependency. "date-time" is also checked for a real calendar
 * instant, which a pattern alone cannot do.
 */

type Node = Record<string, unknown>;

export type ValidationResult =
  | { ok: true; incident: Incident }
  | { ok: false; errors: string[] };

const root = schema as unknown as Node;

function resolve(node: Node): Node {
  const ref = node["$ref"];
  if (typeof ref !== "string") return node;
  const prefix = "#/$defs/";
  if (!ref.startsWith(prefix)) throw new Error(`unsupported $ref ${ref}`);
  const defs = root["$defs"] as Record<string, Node>;
  const target = defs[ref.slice(prefix.length)];
  if (!target) throw new Error(`unresolved $ref ${ref}`);
  return target;
}

function typeOf(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  if (typeof value === "number" && Number.isInteger(value)) return "integer";
  return typeof value;
}

function typeMatches(value: unknown, expected: string): boolean {
  const actual = typeOf(value);
  return actual === expected || (expected === "number" && actual === "integer");
}

function check(value: unknown, rawNode: Node, path: string, errors: string[]): void {
  const node = resolve(rawNode);

  if ("const" in node && value !== node["const"]) {
    errors.push(`${path}: must equal ${JSON.stringify(node["const"])}`);
    return;
  }
  const allowed = node["enum"];
  if (Array.isArray(allowed) && !allowed.includes(value)) {
    errors.push(`${path}: must be one of ${JSON.stringify(allowed)}`);
    return;
  }
  const type = node["type"];
  if (type !== undefined) {
    const types = Array.isArray(type) ? (type as string[]) : [type as string];
    if (!types.some((t) => typeMatches(value, t))) {
      errors.push(`${path}: expected ${types.join(" | ")}, got ${typeOf(value)}`);
      return;
    }
  }

  if (typeof value === "string") {
    const minLength = node["minLength"];
    if (typeof minLength === "number" && value.length < minLength) {
      errors.push(`${path}: must not be empty`);
    }
    const pattern = node["pattern"];
    if (typeof pattern === "string" && !new RegExp(pattern).test(value)) {
      errors.push(`${path}: must be ISO-8601 with seconds and an explicit offset`);
      return;
    }
    if (node["format"] === "date-time") {
      const parsed = parseIsoWithOffset(value);
      if (!parsed.ok) errors.push(`${path}: ${parsed.error}`);
    }
  }

  if (typeof value === "number") {
    const minimum = node["minimum"];
    if (typeof minimum === "number" && value < minimum) errors.push(`${path}: must be >= ${minimum}`);
  }

  if (Array.isArray(value)) {
    const items = node["items"];
    if (items && typeof items === "object") {
      value.forEach((item, i) => check(item, items as Node, `${path}[${i}]`, errors));
    }
  }

  if (typeOf(value) === "object") {
    const obj = value as Record<string, unknown>;
    const props = (node["properties"] ?? {}) as Record<string, Node>;
    // Own-property checks only: inherited names such as "constructor" or "__proto__" must
    // neither satisfy "required" nor resolve to a schema through Object.prototype.
    for (const key of (node["required"] ?? []) as string[]) {
      if (!Object.hasOwn(obj, key)) errors.push(`${path}.${key}: is required`);
    }
    for (const [key, child] of Object.entries(obj)) {
      const childSchema = Object.hasOwn(props, key) ? props[key] : undefined;
      if (childSchema) check(child, childSchema, `${path}.${key}`, errors);
      else if (node["additionalProperties"] === false) errors.push(`${path}.${key}: is not allowed`);
    }
  }
}

export function validateVendorUpdate(input: unknown): { ok: true; update: VendorUpdate } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const vendorSchema = schemaV2.properties.response.properties.vendorUpdates.items;
  check(input, vendorSchema as unknown as Node, "vendorUpdate", errors);
  if (!errors.length) {
    const update = input as VendorUpdate;
    if (![update.incidentId, update.source, update.updateId, update.service].every(value => value.trim()))
      errors.push("Enter an incident, source, update reference and affected service.");
  }
  return errors.length ? { ok: false, errors } : { ok: true, update: input as VendorUpdate };
}

export function validateIncident(input: unknown): ValidationResult {
  const errors: string[] = [];
  const object = input && typeof input === "object" && !Array.isArray(input) ? input as Node : null;
  if (object?.["schemaVersion"] === 2) {
    check(input, schemaV2 as unknown as Node, "$", errors);
  } else {
    check(input, root, "$", errors);
  }
  if (!errors.length && object?.["schemaVersion"] === 2) {
    const incident = input as Incident;
    const seenUpdates = new Set<string>();
    for (const update of incident.response?.vendorUpdates ?? []) {
      const validated = validateVendorUpdate(update);
      if (!validated.ok) errors.push(...validated.errors);
      const key = JSON.stringify([update.source, update.updateId]);
      if (seenUpdates.has(key)) errors.push("Vendor update references must be distinct for each source.");
      seenUpdates.add(key);
      if (update.practice !== Boolean(incident.response?.practice)) errors.push("Vendor update practice status differs from the incident.");
    }
    const groups = new Set<string>();
    for (const row of (input as Incident).response?.deliveryGroups ?? []) {
      const key = row.group.trim().toLowerCase();
      if (!key || groups.has(key)) errors.push("Delivery groups must have distinct, non-empty names.");
      groups.add(key);
      if (!Number.isSafeInteger(row.targeted + row.retries) || row.delivered + row.failed > row.targeted) {
        errors.push("Delivery outcomes must fit within the targeted group and attempt counts must be safe integers.");
      }
    }
  }
  if (!errors.length) {
    const response = (input as Incident).response;
    if (response) errors.push(...correspondenceIssues(response), ...closureIssues(response));
  }
  return errors.length === 0 ? { ok: true, incident: input as Incident } : { ok: false, errors };
}

export { schema as incidentSchema };
export { schemaV2 as incidentSchemaV2 };
