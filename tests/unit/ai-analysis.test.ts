import { generateSelectedListingAnalysis } from "@/lib/services/ai";

const baseListing = {
  id: `listing-ai-timeout-${Date.now()}`,
  title: "横店测试房源",
  price: 1200,
  area: 35,
  region: "横店镇",
  address: "东阳市横店镇测试路1号",
  lat: 29.1601,
  lng: 120.2951,
  floor: {
    raw: "中层(共6层)",
    label: "中层",
    band: "mid" as const,
    level: 3,
    totalFloors: 6,
  },
  orientation: "南",
  isElevator: false,
  decoration: "简装",
  paymentTerms: "月付",
  score: 84,
  tags: [],
  aiSummary: "",
  pros: [],
  cons: [],
  riskLevel: "low" as const,
  scoreBreakdown: {
    base: 60,
    price: 8,
    pricePerSqm: 7,
    area: 5,
    elevator: -1,
    floor: 2,
    decoration: 1,
    orientation: 1,
    paymentTerms: 4,
    risk: 0,
    notes: [],
    final: 84,
  },
  roomType: "1室1厅",
  community: "测试小区",
  sourceUrl: "https://example.com/listing/1",
  pricePerSqm: 34.3,
  locationSource: "synthetic" as const,
  resolvedAddress: "浙江省金华市东阳市横店镇测试路1号",
  nearbyPoi: "测试便利店",
};

describe("generateSelectedListingAnalysis", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it("falls back quickly when remote AI hangs", async () => {
    vi.stubEnv("AMAP_SERVER_KEY", "test-amap-key");
    vi.stubEnv("ENABLE_REMOTE_AI", "true");
    vi.stubEnv("OPENAI_API_KEY", "test-openai-key");
    vi.stubEnv("OPENAI_BASE_URL", "https://example.com/v1");
    vi.stubEnv("OPENAI_MODEL", "test-model");
    vi.stubEnv("REMOTE_AI_TIMEOUT_MS", "50");

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);

      if (url.includes("/v3/geocode/geo")) {
        return new Response(
          JSON.stringify({
            status: "1",
            geocodes: [{ location: "120.3001,29.1611" }],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }

      if (url.includes("/v3/direction/walking")) {
        return new Response(
          JSON.stringify({
            status: "1",
            route: { paths: [{ distance: "1200", duration: "780" }] },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }

      if (url.includes("/v3/direction/driving")) {
        return new Response(
          JSON.stringify({
            status: "1",
            route: { paths: [{ distance: "2800", duration: "420" }] },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }

      if (url.includes("/chat/completions")) {
        return await new Promise<Response>((_, reject) => {
          const abort = () => reject(new DOMException("Aborted", "AbortError"));
          init?.signal?.addEventListener("abort", abort, { once: true });
        });
      }

      throw new Error(`Unexpected fetch url: ${url}`);
    });

    vi.stubGlobal("fetch", fetchMock);

    const start = Date.now();
    const result = await generateSelectedListingAnalysis(baseListing);
    const elapsedMs = Date.now() - start;

    expect(result.meta.source).toBe("fallback");
    expect(result.routeContext).toHaveLength(3);
    expect(result.routeContext.every((item) => item.walking && item.driving)).toBe(true);
    expect(elapsedMs).toBeLessThan(500);
  });
});
