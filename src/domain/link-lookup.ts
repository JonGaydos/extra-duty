import { eq } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { invoices, jobs } from "@/db/schema";
import { NotFoundError } from "./errors";
import { invoiceHref, jobHref } from "./links";
import { getSettings } from "./settings/settings";

/** Numbered paths for code that holds only an id (alerts sent from a sign-up, an invoice, a worker). */

export async function jobHrefById(tx: Tx, jobId: string, rest = ""): Promise<string> {
  const [j] = await tx.select({ number: jobs.number }).from(jobs).where(eq(jobs.id, jobId));
  if (!j) throw new NotFoundError("Detail not found.");
  return jobHref(j, rest);
}

export async function invoiceHrefById(tx: Tx, invoiceId: string, rest = ""): Promise<string> {
  const [i] = await tx.select({ number: invoices.number }).from(invoices).where(eq(invoices.id, invoiceId));
  if (!i) throw new NotFoundError("Invoice not found.");
  return invoiceHref(i, (await getSettings(tx)).invoiceNumberPrefix, rest);
}

/** The id of the invoice with this number, or null. */
export async function invoiceIdByNumber(tx: Tx, n: number): Promise<string | null> {
  const [i] = await tx.select({ id: invoices.id }).from(invoices).where(eq(invoices.number, n));
  return i?.id ?? null;
}
