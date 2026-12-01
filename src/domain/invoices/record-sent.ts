import { withTx } from "@/db/client";
import { recordAudit } from "@/domain/audit/audit";
import type { W9ReadAudit } from "@/domain/w9/w9";
import { errorForLog } from "@/lib/log-error";

/**
 * After an invoice email went out: records it as sent, trying three times. If that never works, `alert` tells the
 * coordinators, since the invoice still looks unsent and sending it again would email the vendor twice. Never
 * throws: a throw would make the queue run the job, and send the email, again.
 */
export async function recordSent(label: string, mark: () => Promise<void>, alert: () => Promise<void>): Promise<void> {
  // Sequential: each attempt runs only after the previous one failed.
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      await mark();
      return;
    } catch (err) {
      console.error(`${label} was emailed but marking it sent failed (attempt ${attempt}):`, errorForLog(err));
    }
  }
  try {
    await alert();
  } catch (err) {
    console.error(`${label} was emailed but is not marked sent, and the coordinators could not be told:`, errorForLog(err));
  }
}

/**
 * The email went out but the transaction that read its W-9s could not commit, so their read entries were lost: they
 * are written again here, since a W-9 that left the app is always in the audit log. Never throws (see recordSent).
 */
export async function keepW9Reads(label: string, reads: W9ReadAudit[]): Promise<void> {
  if (reads.length === 0) return;
  try {
    await withTx(async (tx) => {
      // Sequential: audit rows in this transaction.
      for (const entry of reads) await recordAudit(tx, entry);
    });
  } catch (err) {
    console.error(`${label} was emailed but its W-9 read entries could not be written:`, errorForLog(err));
  }
}
