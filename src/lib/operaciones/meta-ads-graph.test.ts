import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { graphCampaigns, graphKpis, graphSetStatus } from "./meta-ads-graph";

const fetchMock = vi.fn();
const reply = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body });

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("META_ADS_ACCOUNT_ID", "act_123456789");
  vi.stubEnv("META_ADS_ACCESS_TOKEN", "secret-token");
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("meta ads through the Marketing API", () => {
  it("does not call Meta until the account is configured", async () => {
    vi.stubEnv("META_ADS_ACCESS_TOKEN", "");
    expect(await graphCampaigns()).toMatchObject({ ok: false, status: 503, code: "not_configured" });
    vi.stubEnv("META_ADS_ACCESS_TOKEN", "t");
    vi.stubEnv("META_ADS_ACCOUNT_ID", "12/../me");
    expect(await graphCampaigns()).toMatchObject({ ok: false, code: "not_configured" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("follows pages and keeps the token out of the URL", async () => {
    fetchMock
      .mockResolvedValueOnce(
        reply({ data: [{ id: "1111111", name: "A", effective_status: "ACTIVE" }], paging: { next: "https://x", cursors: { after: "c1" } } }),
      )
      .mockResolvedValueOnce(reply({ data: [{ id: "2222222", name: "B", effective_status: "PAUSED" }], paging: { cursors: { after: "c2" } } }));
    const r = await graphCampaigns();
    expect(r.ok && r.campaigns.map((c) => c.id)).toEqual(["1111111", "2222222"]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [url, init] = fetchMock.mock.calls[1];
    expect(url).toContain("/act_123456789/campaigns?");
    expect(url).toContain("after=c1");
    expect(url).not.toContain("secret-token");
    expect(init.headers.Authorization).toBe("Bearer secret-token");
  });

  it("returns null totals when there was no activity", async () => {
    fetchMock.mockResolvedValue(reply({ data: [] }));
    expect(await graphKpis()).toEqual({ ok: true, kpis: null });
  });

  it("only reports a status change Meta confirmed", async () => {
    fetchMock.mockResolvedValueOnce(reply({ success: true }));
    expect(await graphSetStatus("1111111", "PAUSED")).toEqual({ ok: true });
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ method: "POST" });
    expect(String(fetchMock.mock.calls[0][1].body)).toBe("status=PAUSED");
    fetchMock.mockResolvedValueOnce(reply({}));
    expect(await graphSetStatus("1111111", "PAUSED")).toMatchObject({ ok: false, status: 502 });
  });

  it.each([
    [190, 502, /venció/],
    [200, 502, /permiso/],
    [80004, 429, /limitó/],
    [100, 502, /código 100/],
  ])("explains Meta error %i", async (code, status, text) => {
    fetchMock.mockResolvedValue(reply({ error: { code, message: "x" } }, 400));
    const r = await graphKpis();
    expect(r).toMatchObject({ ok: false, status });
    expect(!r.ok && r.error).toMatch(text);
  });
});
