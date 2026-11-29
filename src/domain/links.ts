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
 * The number in an invoice address: "ED-000004", "ED000004" or "4". With the agency's `prefix`, an address made
 * with it reads back exactly, whatever the prefix ("2026-", "#", or "INV2", where INV2000004 is invoice 4). An
 * address made with one of the `earlier` prefixes (newest first) reads back exactly too, so it keeps naming the same
 * invoice after the prefix changes. Anything else is read in the general form (letters and digits, starting with a
 * letter, and an optional "-"). Null for anything else, a UUID included.
 */
export function parseInvoiceRef(ref: string, prefix = "", earlier: readonly string[] = []): number | null {
  const text = decodeURIComponent(ref).trim();
  if (prefix && text.startsWith(prefix) && /^\d{1,9}$/.test(text.slice(prefix.length))) return Number(text.slice(prefix.length));
  for (const p of earlier) {
    const rest = text.slice(p.length);
    // Only an address this prefix could have made: the number written out exactly as formatInvoiceNumber does.
    if (p && text.startsWith(p) && /^\d{1,9}$/.test(rest) && formatInvoiceNumber(p, Number(rest)) === text) return Number(rest);
  }
  const digits = /\d{1,9}$/.exec(text);
  if (!digits) return null;
  const before = text.slice(0, digits.index);
  return before === "" || /^[A-Za-z][A-Za-z0-9]{0,15}-?$/.test(before) ? Number(digits[0]) : null;
}
