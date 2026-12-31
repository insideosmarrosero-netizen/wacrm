import { describe, expect, it } from "vitest";
import {
  ecuadorToday,
  fmtUsd,
  isOwnImagePath,
  monthBar,
  parsePlan,
  planDays,
  planName,
  planState,
  sendProblem,
  toCents,
  type PlanInput,
} from "./meta-ads-plan";

const ACCOUNT = "acc-1";
const plan: PlanInput = {
  objective: "whatsapp",
  service: "laboratorio",
  headline: "Saber a tiempo es lo justo.",
  body: "Sube tu orden.",
  image_path: null,
  custom_image: false,
  daily_budget_cents: 500,
  total_cap_cents: null,
  variant: "",
  starts_on: "2027-01-18",
  ends_on: "2027-01-31",
  city: "Cuenca",
  radius_km: 17,
  age_min: 25,
  age_max: 64,
};
const errorOf = (patch: Record<string, unknown>) => {
  const r = parsePlan({ ...plan, ...patch }, ACCOUNT);
  return r.ok ? null : r.error;
};

describe("plan validation", () => {
  it("accepts a complete plan and drops unknown fields", () => {
    const r = parsePlan({ ...plan, headline: ` ${plan.headline} `, status: "sent", meta_campaign_id: "1" }, ACCOUNT);
    expect(r).toEqual({ ok: true, plan });
  });

  it.each([
    [{ daily_budget_cents: 0 }, /mayor que cero/],
    [{ daily_budget_cents: 5.5 }, /mayor que cero/],
    [{ daily_budget_cents: 50_000 }, /no puede pasar/],
    [{ total_cap_cents: 9_999 }, /\$100 o más/],
    [{ total_cap_cents: 0 }, /\$100 o más/],
    [{ variant: "a".repeat(21) }, /versión/],
    [{ ends_on: "2027-01-17" }, /igual o posterior/],
    [{ starts_on: "2027-02-30" }, /cuándo empieza/],
    [{ age_min: 55, age_max: 54 }, /edades/],
    [{ headline: "  " }, /titular y el texto/],
    [{ objective: "toString" }, /objetivo/],
    [{ city: "Quito" }, /ciudad/],
    [{ image_path: "account-other/x.jpg" }, /imagen/],
  ])("rejects %j", (patch, message) => {
    expect(errorOf(patch)).toMatch(message);
  });

  it("only accepts images from the account's own folder", () => {
    expect(isOwnImagePath("account-acc-1/17-anuncio.jpg", ACCOUNT)).toBe(true);
    expect(isOwnImagePath("account-acc-1/../account-x/a.jpg", ACCOUNT)).toBe(false);
    expect(isOwnImagePath("account-acc-1/..", ACCOUNT)).toBe(false);
  });

  it("asks for a future start and two days only when it is sent", () => {
    expect(sendProblem(plan, "2027-01-18")).toBeNull();
    expect(sendProblem(plan, "2027-01-19")).toMatch(/ya pasó/);
    expect(sendProblem({ starts_on: "2027-01-18", ends_on: "2027-01-18" }, "2027-01-10")).toMatch(/dos días/);
  });
});

describe("plan helpers", () => {
  it("reads amounts with comma or point", () => {
    expect([toCents("5"), toCents("5,50"), toCents("5.5"), toCents("1.005"), toCents("-5"), toCents("")]).toEqual([500, 550, 550, null, null, null]);
    expect(fmtUsd(500)).toBe("$5");
  });

  it("counts days with both ends and names the campaign", () => {
    expect(planDays("2027-01-18", "2027-01-31")).toBe(14);
    expect(planDays("2027-01-18", "")).toBe(0);
    expect(planName(plan)).toBe("Laboratorio · Mensajes");
  });

  it("uses Ecuador's date", () => {
    expect(ecuadorToday(new Date("2027-01-02T03:00:00Z"))).toBe("2027-01-01");
  });

  it("clips the bar to the month", () => {
    expect(monthBar({ starts_on: "2026-12-20", ends_on: "2027-01-31" }, "2027-01")).toEqual({ left: 0, width: 100 });
    expect(monthBar({ starts_on: "2027-02-01", ends_on: "2027-02-10" }, "2027-01")).toBeNull();
    expect(monthBar({ starts_on: "2027-01-31", ends_on: "2027-02-10" }, "2027-01")?.width).toBeCloseTo(100 / 31);
  });

  it("shows what Meta says about a sent plan", () => {
    const sent = { status: "sent" as const, meta_campaign_id: "1", ends_on: "2027-01-31" };
    const at = (s: string, today = "2027-01-20") => planState(sent, new Map([["1", s]]), today);
    expect(at("PAUSED")).toBe("paused");
    expect(at("ACTIVE")).toBe("active");
    expect(at("ACTIVE", "2027-02-01")).toBe("ended");
    expect(at("WITH_ISSUES")).toBe("live");
    expect(planState(sent, new Map(), "2027-01-20")).toBe("gone");
    expect(planState(sent, null, "2027-01-20")).toBe("live");
    expect(planState({ ...sent, status: "draft" }, null, "2027-01-20")).toBe("draft");
  });
});
