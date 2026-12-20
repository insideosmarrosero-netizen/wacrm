import { describe, expect, it } from "vitest";
import { buildSchedule, describeDays, describeSchedule, ecuadorLocalToIso, isCampaignAction, isCampaignId } from "./meta-ads";

const NOW = new Date("2026-12-20T17:00:00Z"); // 12:00 in Ecuador

describe("meta ads helpers", () => {
  it("validates campaign ids and actions", () => {
    expect(isCampaignId("120248511648600617")).toBe(true);
    expect(isCampaignId("act_1265153358908481")).toBe(false);
    expect(isCampaignId("12/../x")).toBe(false);
    expect(isCampaignAction("PAUSED")).toBe(true);
    expect(isCampaignAction("DELETED")).toBe(false);
  });

  it("reads datetime-local values as Ecuador time", () => {
    expect(ecuadorLocalToIso("2026-12-24T19:00")).toBe("2026-12-25T00:00:00.000Z");
    expect(ecuadorLocalToIso("2026-12-24")).toBeNull();
  });

  it("builds a one-time schedule in the future only", () => {
    const ok = buildSchedule({ campaign_id: "120248511648600617", action: "PAUSED", kind: "once", local: "2026-12-24T19:00" }, NOW);
    expect(ok).toMatchObject({ kind: "once", run_at: "2026-12-25T00:00:00.000Z", weekdays: [] });
    const past = buildSchedule({ campaign_id: "120248511648600617", action: "PAUSED", kind: "once", local: "2026-12-20T11:00" }, NOW);
    expect(past).toEqual({ error: "La fecha programada ya pasó." });
  });

  it("builds a weekly schedule with sorted unique days", () => {
    const ok = buildSchedule(
      { campaign_id: "120248511648600617", action: "ACTIVE", kind: "weekly", time: "08:00", weekdays: [5, 1, 1, 9] },
      NOW,
    );
    expect(ok).toMatchObject({ kind: "weekly", time_of_day: "08:00", weekdays: [1, 5], run_at: null });
    expect(buildSchedule({ campaign_id: "120248511648600617", action: "ACTIVE", kind: "weekly", time: "8", weekdays: [1] }, NOW)).toEqual({
      error: "Indica la hora.",
    });
    expect(buildSchedule({ campaign_id: "1", action: "ACTIVE", kind: "weekly", time: "08:00", weekdays: [1] }, NOW)).toEqual({
      error: "Elige una campaña.",
    });
  });

  it("describes schedules in Spanish", () => {
    expect(describeDays([1, 2, 3, 4, 5])).toBe("de lunes a viernes");
    expect(describeDays([6])).toBe("los sábados");
    expect(describeDays([1, 3, 5])).toBe("lunes, miércoles y viernes");
    expect(describeSchedule({ action: "PAUSED", kind: "weekly", run_at: null, time_of_day: "19:00", weekdays: [6, 7] })).toBe(
      "Pausar sábados y domingos a las 19:00",
    );
    expect(describeSchedule({ action: "ACTIVE", kind: "once", run_at: "2026-12-25T00:00:00.000Z", time_of_day: null, weekdays: [] })).toMatch(
      /^Activar el 24\/12\/2026,? 19:00$/,
    );
  });
});
