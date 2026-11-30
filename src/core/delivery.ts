export interface DeliveryGroup {
  group: string;
  version: string;
  language: string;
  channel: string;
  at: string;
  targeted: number;
  retries: number;
  delivered: number;
  failed: number;
  reference: string;
}

export function deliveryOutcome(row: DeliveryGroup): string {
  const unknown = row.targeted - row.delivered - row.failed;
  return [row.group, row.at, `${row.targeted} targeted`, `${row.targeted + row.retries} attempts`,
    `${row.delivered} delivered`, `${row.failed} unresolved failures`, `${unknown} unknown`,
    row.version, row.language, row.channel, row.reference].filter(Boolean).join(" | ");
}
