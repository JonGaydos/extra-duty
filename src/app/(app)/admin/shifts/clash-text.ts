import type { ShiftClash } from "@/domain/shifts/clashes";
import { dayLabel, timeRange } from "../../_personnel/format";

const PLACE: Record<ShiftClash["status"], string> = { signed_up: "Signed up", pending_short: "Shorter shift pending", backup: "On backup" };
const WHY: Record<ShiftClash["reason"], string> = { shift: "during the new shift", rest: "too close before a shift for the rest rule" };

/** "#1042 Stadium security, Mon, Mar 5, 5:00 to 11:00 PM. Signed up, during the new shift." */
export function clashText(c: ShiftClash): string {
  return `#${c.number} ${c.title}, ${dayLabel(c.startAt)}, ${timeRange(c.startAt, c.endAt)}. ${PLACE[c.status]}, ${WHY[c.reason]}.`;
}
