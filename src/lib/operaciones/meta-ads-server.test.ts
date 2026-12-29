import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const insert = vi.fn<(row: Record<string, unknown>) => Promise<{ error: null }>>(async () => ({ error: null }));
const rpc = vi.fn();
vi.mock("@/lib/automations/admin-client", () => ({ supabaseAdmin: () => ({ from: () => ({ insert }), rpc }) }));

import { META_ADS_BY_BRAND } from "./meta-ads-config";
import { changeCampaignStatus, runDueMetaAdsSchedules } from "./meta-ads-server";

const fetchMock = vi.fn();
const reply = (body: unknown) => ({ ok: true, status: 200, json: async () => body });
const req = { accountId: "acc", campaignId: "1111111", action: "PAUSED" as const, source: "manual" as const, userId: "u" };

beforeEach(() => {
  fetchMock.mockReset();
  rpc.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("META_ADS_ACCOUNT_ID", "123456789");
  vi.stubEnv("META_ADS_ACCESS_TOKEN", "t");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

// The default brand in tests is Salud Digna.
describe("meta ads changes in the Salud Digna CRM", () => {
  it("keeps each brand on its own connection", () => {
    expect(META_ADS_BY_BRAND.ebia.provider).toBe("make");
    expect(META_ADS_BY_BRAND.saluddigna.provider).toBe("graph");
  });

  it("never touches a campaign outside its ad account", async () => {
    fetchMock.mockResolvedValue(reply({ data: [{ id: "9999999", name: "Otra", effective_status: "ACTIVE" }] }));
    expect(await changeCampaignStatus(req)).toMatchObject({ ok: false, status: 404 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(insert.mock.calls[0][0]).toMatchObject({ ok: false, campaign_id: "1111111" });
  });

  it("changes the campaign in Meta, not Make, and logs it", async () => {
    fetchMock
      .mockResolvedValueOnce(reply({ data: [{ id: "1111111", name: "Laboratorio", effective_status: "ACTIVE" }] }))
      .mockResolvedValueOnce(reply({ success: true }));
    expect(await changeCampaignStatus(req)).toEqual({ ok: true, campaignName: "Laboratorio" });
    expect(fetchMock.mock.calls.every(([url]) => String(url).startsWith("https://graph.facebook.com/"))).toBe(true);
    expect(insert.mock.calls[0][0]).toMatchObject({ ok: true, campaign_name: "Laboratorio", action: "PAUSED" });
  });

  it("runs due schedules with one campaign list", async () => {
    const s = { account_id: "acc", campaign_id: "1111111", campaign_name: "L", action: "PAUSED", created_by: "u" };
    rpc.mockResolvedValue({ data: [{ id: "s1", ...s }, { id: "s2", ...s }], error: null });
    fetchMock
      .mockResolvedValueOnce(reply({ data: [{ id: "1111111", name: "L", effective_status: "ACTIVE" }] }))
      .mockResolvedValue(reply({ success: true }));
    expect(await runDueMetaAdsSchedules()).toEqual({ claimed: 2, ok: 2 });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(insert.mock.calls[0][0]).toMatchObject({ source: "programado", schedule_id: "s1" });
  });

  it("stays quiet while the migration is not applied", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "Could not find the function public.meta_ads_claim_due(p_limit)" } });
    expect(await runDueMetaAdsSchedules()).toEqual({ claimed: 0, ok: 0 });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
