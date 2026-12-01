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
