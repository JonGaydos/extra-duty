import { describe, expect, test } from "vitest";
import { isBusy, LOCK_BUSY_MESSAGE, pgCode } from "@/lib/db-errors";

describe("database errors", () => {
  test("reads the Postgres code through the query wrapper's cause", () => {
    const driver = Object.assign(new Error("canceling statement due to lock timeout"), { code: "55P03" });
    const wrapped = Object.assign(new Error("Failed query"), { cause: driver });
    expect(pgCode(wrapped)).toBe("55P03");
    expect(pgCode(new Error("plain"))).toBeNull();
  });

  test("a lock timeout or a deadlock is a busy row to try again; other errors are not", () => {
    expect(isBusy(Object.assign(new Error("Failed query"), { cause: { code: "55P03" } }))).toBe(true);
    expect(isBusy(Object.assign(new Error("Failed query"), { cause: { code: "40P01" } }))).toBe(true);
    expect(isBusy(Object.assign(new Error("dup"), { code: "23505" }))).toBe(false);
    expect(LOCK_BUSY_MESSAGE).toBe("Someone else is saving this right now. Try again.");
  });
});
