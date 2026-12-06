import { describe, expect, test } from "vitest";
import { useTestDb } from "../../setup/test-db";
import { useEmailQueue } from "../../setup/email-queue";
import { trainingOutbox } from "@/db/schema";
import { createSettingsSender } from "@/lib/email/provider";
import { createMemorySender, type OutgoingEmail } from "@/lib/email/types";

const SETTINGS = { provider: "smtp" as const, from: "no-reply@sheriff.example", smtp: { host: "smtp.test", port: 587, secure: false, user: "", passwordEnc: "" }, apiKeyEnc: "", region: "" };
const msg = (extra: Partial<OutgoingEmail> = {}): OutgoingEmail => ({ to: ["deputy@example.test"], subject: "Detail reminder", text: "t", html: "<p>t</p>", ...extra });

describe("pause outgoing email (owner decision 2026-12-06)", () => {
  const get = useTestDb();
  useEmailQueue(get);

  test("while paused only sign-in email and an admin's test go out; the rest is kept in the outbox", async () => {
    const server = createMemorySender();
    let paused = true;
    const sender = createSettingsSender(() => Promise.resolve({ ...SETTINGS, paused }), () => server);
    const outbox = async () => (await get().db.select().from(trainingOutbox)).length;
    const kept = await outbox();

    await sender.send(msg());
    await sender.send(msg({ subject: "Your sign-in code", auth: true }));
    await sender.send(msg({ subject: "Test email", test: true }));
    expect(server.sent.map((m) => m.subject)).toEqual(["Your sign-in code", "Test email"]);
    expect(await outbox()).toBe(kept + 1);

    paused = false;
    await sender.send(msg({ subject: "After" }));
    expect(server.sent.map((m) => m.subject)).toContain("After");
    expect(await outbox()).toBe(kept + 1);
  });
});
