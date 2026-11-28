/**
 * App paths for a detail and an invoice, by number (owner request 2026-11-28): /jobs/1042 and /invoices/ED-000004,
 * the way people name them, in every alert, email, push, page link, calendar feed and PDF. Old id addresses still
 * open, by redirecting to these. No server code, so pages and client components use them too.
 */

/** "ED-000004": the prefix (an agency setting) and the number to six digits. */
export function formatInvoiceNumber(prefix: string, n: number): string {
  return `${prefix}${String(n).padStart(6, "0")}`;
}

/** /jobs/1042, with an optional query or hash ("?tab=manage#ops-plan"). */
export const jobHref = (job: { number: number }, rest = "") => `/jobs/${job.number}${rest}`;

/** /invoices/ED-000004 from the invoice's number and the agency's prefix. */
export const invoiceHref = (invoice: { number: number }, prefix: string, rest = "") => invoicePath(formatInvoiceNumber(prefix, invoice.number), rest);

/** /invoices/ED-000004 from a number already written out. */
export const invoicePath = (numberText: string, rest = "") => `/invoices/${encodeURIComponent(numberText)}${rest}`;

/**
 * The number in an invoice address: "ED-000004", "ED000004" or "4" (any prefix, so an address keeps working after
 * the prefix changes). Null for anything else, a UUID included.
 */
export function parseInvoiceRef(ref: string): number | null {
  const text = decodeURIComponent(ref).trim();
  const digits = /\d{1,9}$/.exec(text);
  if (!digits) return null;
  const prefix = text.slice(0, digits.index);
  return prefix === "" || /^[A-Za-z][A-Za-z0-9]{0,15}-?$/.test(prefix) ? Number(digits[0]) : null;
}
