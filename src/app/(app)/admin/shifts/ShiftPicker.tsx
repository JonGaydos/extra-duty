"use client";

import { useState } from "react";
import { Button } from "@/ui/components/Button";
import { FormField, Select } from "@/ui/components/FormField";
import { useCoordAction } from "../../coordinate/_coordinator/status";
import { setUserShiftAction } from "./actions";

type Option = { id: string; name: string };

/** Team and shift time for one person, saved together; None for both takes them off any shift. */
export function ShiftPicker({ userId, teams, times, teamId, timeId }: Readonly<{ userId: string; teams: Option[]; times: Option[]; teamId: string | null; timeId: string | null }>) {
  const [team, setTeam] = useState(teamId ?? "");
  const [time, setTime] = useState(timeId ?? "");
  const { run, busy } = useCoordAction();
  return (
    <form
      aria-label="Shift"
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        run(() => setUserShiftAction({ userId, shiftTeamId: team || null, shiftTimeId: time || null }));
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <FormField label="Team">
          <Select value={team} onChange={(e) => setTeam(e.target.value)}>
            <option value="">None</option>
            {teams.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField label="Shift time">
          <Select value={time} onChange={(e) => setTime(e.target.value)}>
            <option value="">None</option>
            {times.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </Select>
        </FormField>
      </div>
      <Button type="submit" size="sm" busy={busy} className="w-fit">
        Save shift
      </Button>
    </form>
  );
}
