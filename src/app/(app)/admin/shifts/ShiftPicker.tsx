"use client";

import { useState } from "react";
import { Button } from "@/ui/components/Button";
import { FormField, Select } from "@/ui/components/FormField";
import type { ShiftClash } from "@/domain/shifts/clashes";
import { useCoordAction } from "../../coordinate/_coordinator/status";
import { setUserShiftAction, shiftClashesAction } from "./actions";
import { ClashList } from "./ClashList";

type Option = { id: string; name: string };

/**
 * Team and shift time for one person, saved together; None for both takes them off any shift. When the new shift
 * would block upcoming sign-ups, they are listed with links first and the save waits for Save anyway.
 */
export function ShiftPicker({ userId, teams, times, teamId, timeId }: Readonly<{ userId: string; teams: Option[]; times: Option[]; teamId: string | null; timeId: string | null }>) {
  const [team, setTeam] = useState(teamId ?? "");
  const [time, setTime] = useState(timeId ?? "");
  const [clashes, setClashes] = useState<ShiftClash[]>([]);
  const [checking, setChecking] = useState(false);
  const { run, busy } = useCoordAction();
  const choice = { userId, shiftTeamId: team || null, shiftTimeId: time || null };
  const save = () => {
    setClashes([]);
    run(() => setUserShiftAction(choice));
  };
  const pick = (set: (v: string) => void) => (v: string) => {
    setClashes([]);
    set(v);
  };
  return (
    <form
      aria-label="Shift"
      className="flex flex-col gap-3"
      onSubmit={async (e) => {
        e.preventDefault();
        setChecking(true);
        const found = await shiftClashesAction(choice).finally(() => setChecking(false));
        if (found.length) setClashes(found);
        else save();
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <FormField label="Team">
          <Select value={team} onChange={(e) => pick(setTeam)(e.target.value)}>
            <option value="">None</option>
            {teams.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField label="Shift time">
          <Select value={time} onChange={(e) => pick(setTime)(e.target.value)}>
            <option value="">None</option>
            {times.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </Select>
        </FormField>
      </div>
      <ClashList clashes={clashes} />
      {clashes.length ? (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" busy={busy} onClick={save}>
            Save anyway
          </Button>
          <Button size="sm" variant="secondary" onClick={() => setClashes([])}>
            Cancel
          </Button>
        </div>
      ) : (
        <Button type="submit" size="sm" busy={busy || checking} className="w-fit">
          Save shift
        </Button>
      )}
    </form>
  );
}
