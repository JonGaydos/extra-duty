import { describe, expect, it } from "vitest";
import { clashText } from "@/app/(app)/admin/shifts/clash-text";
import { agencyInstant } from "@/domain/time/agency-time";

const base = { jobId: "j1", number: 1042, title: "Stadium security", startAt: agencyInstant(2035, 3, 5, 17, 0), endAt: agencyInstant(2035, 3, 5, 23, 0) };

describe("clashText", () => {
  it("names the detail, when it is, the person's place and why it clashes", () => {
    expect(clashText({ ...base, status: "signed_up", reason: "shift" })).toBe("#1042 Stadium security, Mon, Mar 5, 5:00 to 11:00 PM. Signed up, during the new shift.");
  });

  it("says a backup place and the rest rule", () => {
    expect(clashText({ ...base, status: "backup", reason: "rest" })).toBe("#1042 Stadium security, Mon, Mar 5, 5:00 to 11:00 PM. On backup, too close before a shift for the rest rule.");
  });

  it("reads a clash that came through JSON, as the bulk review's plan does", () => {
    const clash = JSON.parse(JSON.stringify({ ...base, status: "signed_up", reason: "shift" }));
    expect(clashText(clash)).toBe("#1042 Stadium security, Mon, Mar 5, 5:00 to 11:00 PM. Signed up, during the new shift.");
  });
});
