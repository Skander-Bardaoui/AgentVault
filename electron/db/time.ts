import { randomUUID } from 'node:crypto';

/** Current time as an ISO 8601 UTC string with millisecond precision. */
export function nowIso(): string {
  return new Date().toISOString();
}

/** ISO 8601 UTC start of the current UTC day. */
export function startOfUtcDayIso(reference: Date = new Date()): string {
  const start = Date.UTC(
    reference.getUTCFullYear(),
    reference.getUTCMonth(),
    reference.getUTCDate(),
  );
  return new Date(start).toISOString();
}

export function newId(): string {
  return randomUUID();
}
