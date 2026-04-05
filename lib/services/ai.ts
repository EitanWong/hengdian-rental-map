import type {
  AiOutputMeta,
  PortfolioAnalysisResult,
  PortfolioListingScore,
  PortfolioRegionInsight,
  PortfolioShortlistItem,
  ListingRouteInsight,
  ListingRoutePlan,
  SelectedListingAnalysisProgress,
  SelectedListingAnalysisResult,
} from "@/lib/ai/contracts";
import { buildSelectedListingAnalysisPrompt } from "@/lib/ai/prompts";
import type { NormalizedListing } from "@/lib/domain/listings";

interface AiInterpretation {
  summary: string;
  pros: string[];
  cons: string[];
}

const routeAnalysisCache = new Map<
  string,
  { expiresAt: number; payload: { routeContext: ListingRouteInsight[] } }
>();
const routeTargetCache = new Map<string, { expiresAt: number; payload: { lat: number; lng: number } | null }>();
const routeTargetInflightCache = new Map<string, Promise<{ lat: number; lng: number } | null>>();
const routeAnalysisInflightCache = new Map<string, Promise<{ routeContext: ListingRouteInsight[] }>>();
const selectedListingAnalysisCache = new Map<
  string,
  { expiresAt: number; payload: SelectedListingAnalysisResult }
>();
const selectedListingAnalysisInflightCache = new Map<string, Promise<SelectedListingAnalysisResult>>();
const portfolioAnalysisCache = new Map<string, { expiresAt: number; payload: PortfolioAnalysisResult }>();
const remoteAiJsonCache = new Map<string, { expiresAt: number; payload: unknown }>();
const remoteAiJsonInflightCache = new Map<string, Promise<unknown | null>>();

const ROUTE_CACHE_TTL_MS = 10 * 60 * 1000;
const SELECTED_ANALYSIS_CACHE_TTL_MS = 10 * 60 * 1000;
const PORTFOLIO_ANALYSIS_CACHE_TTL_MS = 10 * 60 * 1000;
const REMOTE_AI_JSON_CACHE_TTL_MS = 10 * 60 * 1000;
const MAP_REQUEST_TIMEOUT_MS = 4_500;
const DEFAULT_ROUTE_TARGETS = [
  {
    id: "town_center",
    name: "横店镇中心生活区",
    address: "东阳市横店镇万盛南街",
    region: "横店镇",
    rationale: "判断买菜、吃饭、日常配套是否方便。",
  },
  {
    id: "mingqinggong",
    name: "明清宫苑片区",
    address: "东阳市横店镇明清宫苑景区",
    region: "明清宫苑",
    rationale: "判断前往横店核心拍摄片区的时间成本。",
  },
  {
    id: "coach_station",
    name: "横店客运中心",
    address: "东阳市横店镇影视大道横店客运中心",
    region: "横店镇",
    rationale: "判断跨镇出行和接驳交通的便利度。",
  },
] as const;

function buildMeta(task: AiOutputMeta["task"], source: AiOutputMeta["source"]): AiOutputMeta {
  return {
    task,
    model: process.env.OPENAI_MODEL ?? "gpt-4.1-mini",
    promptVersion: "2026-04-05.v3",
    generatedAt: new Date().toISOString(),
    source,
  };
}

function readTimedCache<T>(
  cache: Map<string, { expiresAt: number; payload: T }>,
  key: string,
) {
  const cached = cache.get(key);
  if (!cached) {
    return null;
  }

  if (cached.expiresAt <= Date.now()) {
    cache.delete(key);
    return null;
  }

  return cached.payload;
}

function writeTimedCache<T>(
  cache: Map<string, { expiresAt: number; payload: T }>,
  key: string,
  payload: T,
  ttlMs: number,
) {
  cache.set(key, {
    expiresAt: Date.now() + ttlMs,
    payload,
  });
}

function median(values: number[]) {
  if (!values.length) {
    return 0;
  }

  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function clampScore(value: number) {
  return Math.max(0, Math.min(100, Math.round(value)));
}

function formatDuration(seconds: number) {
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return "未知";
  }

  const totalMinutes = Math.round(seconds / 60);
  if (totalMinutes < 60) {
    return `${totalMinutes}分钟`;
  }

  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return minutes ? `${hours}小时${minutes}分钟` : `${hours}小时`;
}

function formatDistance(meters: number) {
  if (!Number.isFinite(meters) || meters <= 0) {
    return "未知";
  }

  if (meters < 1000) {
    return `${Math.round(meters)}米`;
  }

  return `${(meters / 1000).toFixed(meters >= 10000 ? 0 : 1)}公里`;
}

function buildVerdict(score: number): PortfolioListingScore["verdict"] {
  if (score >= 86) return "strong_match";
  if (score >= 74) return "good_option";
  return "watchlist";
}

function createTimeoutSignal(timeoutMs: number) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  return {
    signal: controller.signal,
    clear: () => clearTimeout(timer),
  };
}

function getRemoteAiTimeoutMs() {
  const value = Number(process.env.REMOTE_AI_TIMEOUT_MS ?? 5_000);
  return Number.isFinite(value) && value > 0 ? value : 5_000;
}

async function fetchJsonWithTimeout<T>(url: URL, init?: RequestInit, timeoutMs = MAP_REQUEST_TIMEOUT_MS) {
  const { signal, clear } = createTimeoutSignal(timeoutMs);

  try {
    const response = await fetch(url, {
      ...init,
      signal,
    });

    if (!response.ok) {
      return null;
    }

    return (await response.json()) as T;
  } catch {
    return null;
  } finally {
    clear();
  }
}

function readNumeric(...values: Array<number | string | null | undefined>) {
  for (const value of values) {
    const parsed = typeof value === "number" ? value : Number(value);
    if (Number.isFinite(parsed) && parsed > 0) {
      return parsed;
    }
  }

  return 0;
}

function getAmapServerKey() {
  return process.env.AMAP_SERVER_KEY?.trim();
}

async function geocodeRouteTarget(target: (typeof DEFAULT_ROUTE_TARGETS)[number]) {
  const cacheKey = `route-target:${target.id}`;
  const cached = routeTargetCache.get(cacheKey);
  if (cached) {
    if (cached.expiresAt > Date.now()) {
      return cached.payload;
    }

    routeTargetCache.delete(cacheKey);
  }

  const key = getAmapServerKey();
  if (!key) {
    return null;
  }

  const inflight = routeTargetInflightCache.get(cacheKey);
  if (inflight) {
    return inflight;
  }

  const requestPromise = (async () => {
    const url = new URL("https://restapi.amap.com/v3/geocode/geo");
    url.searchParams.set("key", key);
    url.searchParams.set("address", target.address);
    url.searchParams.set("city", "东阳市");
    url.searchParams.set("output", "JSON");

    const geocodePayload = await fetchJsonWithTimeout<{
      status?: string;
      geocodes?: Array<{ location?: string }>;
    }>(url, {
      headers: { Accept: "application/json" },
    });
    if (!geocodePayload || geocodePayload.status !== "1") {
      writeTimedCache(routeTargetCache, cacheKey, null, ROUTE_CACHE_TTL_MS);
      return null;
    }

    const location = geocodePayload.geocodes?.[0]?.location;

    if (!location) {
      writeTimedCache(routeTargetCache, cacheKey, null, ROUTE_CACHE_TTL_MS);
      return null;
    }

    const [lng, lat] = location.split(",").map(Number);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      writeTimedCache(routeTargetCache, cacheKey, null, ROUTE_CACHE_TTL_MS);
      return null;
    }

    const targetCoords = { lat, lng };
    writeTimedCache(routeTargetCache, cacheKey, targetCoords, ROUTE_CACHE_TTL_MS);
    return targetCoords;
  })();

  routeTargetInflightCache.set(cacheKey, requestPromise);
  return requestPromise.finally(() => {
    routeTargetInflightCache.delete(cacheKey);
  });
}

async function requestRoutePlan(input: {
  mode: "walking" | "driving" | "cycling";
  origin: { lat: number; lng: number };
  destination: { lat: number; lng: number };
}): Promise<ListingRoutePlan | null> {
  const key = getAmapServerKey();
  if (!key) {
    return null;
  }

  const url = new URL(
    input.mode === "driving"
      ? "https://restapi.amap.com/v3/direction/driving"
      : input.mode === "cycling"
        ? "https://restapi.amap.com/v4/direction/bicycling"
        : "https://restapi.amap.com/v3/direction/walking",
  );
  url.searchParams.set("key", key);
  url.searchParams.set("origin", `${input.origin.lng},${input.origin.lat}`);
  url.searchParams.set("destination", `${input.destination.lng},${input.destination.lat}`);
  url.searchParams.set("output", "JSON");

  if (input.mode === "driving") {
    url.searchParams.set("extensions", "base");
    url.searchParams.set("strategy", "10");
  }

  const payload = await fetchJsonWithTimeout<{
    status?: string;
    route?: {
      paths?: Array<{
        distance?: string | number;
        duration?: string | number;
        cost?: {
          duration?: string | number;
        };
      }>;
    };
    data?: {
      paths?: Array<{
        distance?: string | number;
        duration?: string | number;
      }>;
    };
  }>(url, {
    headers: { Accept: "application/json" },
  });

  if (!payload || (payload.status && payload.status !== "1")) {
    return null;
  }

  const bestPath = payload.route?.paths?.[0] ?? payload.data?.paths?.[0];
  const distanceMeters = readNumeric(bestPath?.distance);
  const durationFromCost =
    bestPath && "cost" in bestPath
      ? (bestPath as { cost?: { duration?: string | number } }).cost?.duration
      : undefined;
  const durationSeconds = readNumeric(bestPath?.duration, durationFromCost);

  if (!Number.isFinite(distanceMeters) || !Number.isFinite(durationSeconds) || distanceMeters <= 0) {
    return null;
  }

  return {
    mode: input.mode,
    distanceMeters,
    durationSeconds,
    distanceText: formatDistance(distanceMeters),
    durationText: formatDuration(durationSeconds),
  };
}

function emitSelectedListingProgress(
  onProgress: ((update: SelectedListingAnalysisProgress) => void) | undefined,
  update: SelectedListingAnalysisProgress,
) {
  onProgress?.({
    ...update,
    progress: Math.max(0, Math.min(100, Math.round(update.progress))),
  });
}

function buildFallbackFitScore(listing: NormalizedListing, stats: {
  medianUnitPrice: number;
  medianArea: number;
  medianPrice: number;
}) {
  const unitPriceDelta = stats.medianUnitPrice - listing.pricePerSqm;
  const totalPriceDelta = stats.medianPrice - listing.price;
  const areaDelta = listing.area - stats.medianArea;
  const riskPenalty =
    listing.riskLevel === "high" ? 16 : listing.riskLevel === "medium" ? 7 : 0;
  const elevatorBonus = listing.isElevator ? 5 : listing.floor.band === "high" ? -8 : -2;
  const paymentBonus =
    listing.paymentTerms === "月付"
      ? 5
      : listing.paymentTerms === "双月付"
        ? 2
        : listing.paymentTerms === "待确认"
          ? -6
          : -2;
  const floorPenalty =
    listing.floor.band === "basement"
      ? -10
      : !listing.isElevator && listing.floor.band === "high"
        ? -8
        : 0;
  const comfortBonus =
    areaDelta >= 18 ? 7 : areaDelta >= 6 ? 4 : areaDelta <= -15 ? -8 : areaDelta <= -8 ? -4 : 0;
  const valueBonus =
    unitPriceDelta >= 18 ? 10 : unitPriceDelta >= 8 ? 6 : unitPriceDelta <= -18 ? -10 : unitPriceDelta <= -8 ? -5 : 0;
  const totalPriceBonus =
    totalPriceDelta >= 900 ? 4 : totalPriceDelta >= 300 ? 2 : totalPriceDelta <= -1500 ? -6 : totalPriceDelta <= -600 ? -3 : 0;
  const notePenalty = Math.min(8, listing.scoreBreakdown.notes.length * 2);

  return clampScore(
    62 +
      comfortBonus +
      valueBonus +
      totalPriceBonus +
      elevatorBonus +
      paymentBonus +
      floorPenalty -
      riskPenalty -
      notePenalty,
  );
}

function buildFallbackReason(listing: NormalizedListing, stats: {
  medianUnitPrice: number;
  medianArea: number;
}) {
  const reasons: string[] = [];
  if (listing.pricePerSqm <= stats.medianUnitPrice) reasons.push("单价低于样本中位数");
  if (listing.area >= stats.medianArea) reasons.push("面积高于样本中位数");
  if (listing.isElevator) reasons.push("电梯条件更稳");
  if (listing.paymentTerms === "月付") reasons.push("付款压力更轻");
  if (listing.riskLevel === "low") reasons.push("核验风险较低");
  return reasons.slice(0, 2).join("，") || "基础条件均衡，可作为备选";
}

function buildFallbackListingScores(listings: NormalizedListing[]): PortfolioListingScore[] {
  const stats = {
    medianUnitPrice: median(listings.map((listing) => listing.pricePerSqm)),
    medianArea: median(listings.map((listing) => listing.area)),
    medianPrice: median(listings.map((listing) => listing.price)),
  };

  return listings.map((listing) => {
    const fitScore = buildFallbackFitScore(listing, stats);
    const pageSignals = [
      listing.community ? `小区：${listing.community}` : "",
      listing.roomType ? `户型：${listing.roomType}` : "",
      listing.paymentTerms ? `付款：${listing.paymentTerms}` : "",
      ...listing.scoreBreakdown.notes,
    ].filter(Boolean).slice(0, 3);

    return {
      listingId: listing.id,
      fitScore,
      verdict: buildVerdict(fitScore),
      reason: buildFallbackReason(listing, stats),
      pageSignals,
    };
  });
}

function buildFallbackPortfolioAnalysis(listings: NormalizedListing[]): PortfolioAnalysisResult {
  const listingScores = buildFallbackListingScores(listings)
    .sort((left, right) => right.fitScore - left.fitScore);
  const listingById = new Map(listings.map((listing) => [listing.id, listing]));
  const count = listings.length;
  const medianPrice = Math.round(median(listings.map((listing) => listing.price)));
  const medianArea = Math.round(median(listings.map((listing) => listing.area)));
  const medianUnitPrice = Math.round(median(listings.map((listing) => listing.pricePerSqm)));
  const lowRiskRate = count
    ? Math.round((listings.filter((listing) => listing.riskLevel === "low").length / count) * 100)
    : 0;

  const shortlist: PortfolioShortlistItem[] = listingScores.slice(0, 5).map((item) => {
    const listing = listingById.get(item.listingId);
    return {
      listingId: item.listingId,
      fitScore: item.fitScore,
      verdict: item.verdict,
      reason: item.reason,
      cautions: listing ? [...listing.cons, ...listing.scoreBreakdown.notes].slice(0, 2) : [],
    };
  });

  const groupedRegion = new Map<
    string,
    { count: number; totalFit: number; totalUnitPrice: number; highRiskCount: number }
  >();

  for (const item of listingScores) {
    const listing = listingById.get(item.listingId);
    if (!listing) continue;
    const current = groupedRegion.get(listing.region) ?? {
      count: 0,
      totalFit: 0,
      totalUnitPrice: 0,
      highRiskCount: 0,
    };
    current.count += 1;
    current.totalFit += item.fitScore;
    current.totalUnitPrice += listing.pricePerSqm;
    if (listing.riskLevel === "high") current.highRiskCount += 1;
    groupedRegion.set(listing.region, current);
  }

  const regionInsights: PortfolioRegionInsight[] = Array.from(groupedRegion.entries())
    .map(([region, value]) => {
      const avgFit = Math.round(value.totalFit / Math.max(value.count, 1));
      const avgUnitPrice = Math.round(value.totalUnitPrice / Math.max(value.count, 1));
      const highRiskRate = Math.round((value.highRiskCount / Math.max(value.count, 1)) * 100);
      return {
        region,
        summary: `${value.count} 套，AI 均分 ${avgFit}，均单价 ¥${avgUnitPrice}/㎡。`,
        opportunity:
          avgUnitPrice <= medianUnitPrice
            ? "单价落在更友好的区间，可以优先找性价比。"
            : "如果重视供给稳定性，可以保留为第二梯队。",
        caution:
          highRiskRate >= 30
            ? "高风险房源比例偏高，实勘核验要更严格。"
            : "区域整体风险可控，但仍需核对付款和房况。",
      };
    })
    .slice(0, 4);

  const riskChecks = Array.from(
    new Set(
      listings.flatMap((listing) => listing.scoreBreakdown.notes).concat(
        listings.some((listing) => !listing.isElevator && listing.floor.band === "high")
          ? ["高楼层无电梯房源较多，重点确认日常上下楼成本。"]
          : [],
      ),
    ),
  ).slice(0, 6);

  return {
    summary: `当前样本的中位租金约 ¥${medianPrice}，中位面积 ${medianArea}㎡，中位单价约 ¥${medianUnitPrice}/㎡。优先锁定低风险、单价更稳、面积不过小的房源。`,
    marketSignals: [
      `低风险房源约占 ${lowRiskRate}%，当前筛选结果仍有可选空间。`,
      `建议把高于中位单价、且付款方式不清晰的房源降权。`,
      `面积过小和高层无电梯，通常会成为入住后的真实成本。`,
    ],
    selectionStrategy: [
      "先看 AI fitScore 高、且页面信息更完整的房源。",
      "同价位优先比较单价、面积、电梯和付款方式，而不是只看总价。",
      "把页面描述模糊、异常低价、风险提示多的房源放到第二轮。",
    ],
    budgetAdvice:
      medianPrice <= 1200
        ? "当前样本偏低总价，先排除异常低价和信息不完整房源。"
        : medianPrice <= 2600
          ? "当前预算带更容易找到均衡盘，重点比较单价和面积。"
          : "当前样本已进入较高预算段，建议更看重页面信息完整度和居住品质。",
    listingScores,
    shortlist,
    regionInsights,
    riskChecks,
    meta: buildMeta("recommend_shortlist", "fallback"),
  };
}

async function requestOpenAiJson<T>({ prompt }: { prompt: string }): Promise<T | null> {
  const apiKey = process.env.OPENAI_API_KEY;
  const baseUrl = process.env.OPENAI_BASE_URL ?? "https://api.openai.com/v1";
  const enabled = process.env.ENABLE_REMOTE_AI === "true";
  const model = process.env.OPENAI_MODEL ?? "gpt-4.1-mini";
  const enableWebSearch = process.env.ENABLE_REMOTE_AI_WEB_SEARCH === "true";
  const isDashscopeCompatible = /dashscope\.aliyuncs\.com\/compatible-mode\/v1\/?$/i.test(baseUrl);
  const isOpenAiResponsesApi = /api\.openai\.com\/v1\/?$/i.test(baseUrl);
  const qwenPrompt = isDashscopeCompatible ? `${prompt}\n/no_think` : prompt;

  if (!enabled || !apiKey) {
    return null;
  }

  const promptCacheKey = `${model}::${enableWebSearch ? "search" : "plain"}::${prompt}`;
  const cached = readTimedCache(remoteAiJsonCache, promptCacheKey);
  if (cached) {
    return cached as T;
  }

  const inflight = remoteAiJsonInflightCache.get(promptCacheKey);
  if (inflight) {
    return (await inflight) as T | null;
  }

  const requestPromise = (async () => {
    try {
      if (enableWebSearch && isOpenAiResponsesApi) {
        const { signal, clear } = createTimeoutSignal(getRemoteAiTimeoutMs());
        try {
          const response = await fetch(`${baseUrl.replace(/\/$/, "")}/responses`, {
            method: "POST",
            signal,
            headers: {
              Authorization: `Bearer ${apiKey}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              model,
              reasoning: { effort: "low" },
              tools: [
                {
                  type: "web_search",
                  search_context_size: "low",
                  user_location: {
                    type: "approximate",
                    country: "CN",
                    region: "Zhejiang",
                    city: "Dongyang",
                    timezone: "Asia/Shanghai",
                  },
                },
              ],
              tool_choice: "auto",
              text: {
                format: {
                  type: "json_object",
                },
              },
              input: [
                {
                  role: "system",
                  content: [
                    {
                      type: "input_text",
                      text:
                        "你是专业租房决策助手。必须只输出合法 JSON，不要输出 Markdown、代码块或任何多余解释。",
                    },
                  ],
                },
                {
                  role: "user",
                  content: [
                    {
                      type: "input_text",
                      text: prompt,
                    },
                  ],
                },
              ],
            }),
          });

          if (!response.ok) {
            return null;
          }

          const payload = (await response.json()) as {
            output_text?: string;
          };
          if (!payload.output_text) {
            return null;
          }

          const parsed = JSON.parse(payload.output_text) as T;
          writeTimedCache(remoteAiJsonCache, promptCacheKey, parsed, REMOTE_AI_JSON_CACHE_TTL_MS);
          return parsed;
        } finally {
          clear();
        }
      }

      const { signal, clear } = createTimeoutSignal(getRemoteAiTimeoutMs());
      try {
        const response = await fetch(`${baseUrl.replace(/\/$/, "")}/chat/completions`, {
          method: "POST",
          signal,
          headers: {
            Authorization: `Bearer ${apiKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            model,
            messages: [
              {
                role: "system",
                content:
                  "你是专业租房决策助手。必须只输出合法 JSON，不要输出 Markdown、代码块或任何多余解释。",
              },
              {
                role: "user",
                content: qwenPrompt,
              },
            ],
            enable_thinking: false,
            thinking_budget: 0,
            response_format: { type: "json_object" },
            max_tokens: 700,
            extra_body: {
              enable_thinking: false,
              preserve_thinking: false,
              thinking_budget: 0,
              enable_search: enableWebSearch,
              search_context_size: "low",
            },
          }),
        });

        if (!response.ok) {
          return null;
        }

        const payload = await response.json();
        const outputText = payload.choices?.[0]?.message?.content;
        if (!outputText) {
          return null;
        }

        const parsed = JSON.parse(outputText) as T;
        writeTimedCache(remoteAiJsonCache, promptCacheKey, parsed, REMOTE_AI_JSON_CACHE_TTL_MS);
        return parsed;
      } finally {
        clear();
      }
    } catch {
      return null;
    }
  })();

  remoteAiJsonInflightCache.set(promptCacheKey, requestPromise);
  return (await requestPromise.finally(() => {
    remoteAiJsonInflightCache.delete(promptCacheKey);
  })) as T | null;
}

async function requestOpenAiInterpretation(listing: NormalizedListing): Promise<AiInterpretation | null> {
  const prompt = [
    "你是租房决策助手。",
    "请根据结构化字段返回 JSON：summary, pros, cons。",
    "summary 必须是中文，20字以内，口语化，稍微有态度。",
    "pros 和 cons 各最多 3 条，中文短句。",
    JSON.stringify(
      {
        title: listing.title,
        price: listing.price,
        area: listing.area,
        region: listing.region,
        floor: listing.floor.label,
        elevator: listing.isElevator,
        decoration: listing.decoration,
        paymentTerms: listing.paymentTerms,
        riskLevel: listing.riskLevel,
        tags: listing.tags,
      },
      null,
      2,
    ),
  ].join("\n");

  return requestOpenAiJson<AiInterpretation>({ prompt });
}

function buildRouteHighlights(routeContext: ListingRouteInsight[]) {
  return routeContext
    .map((route) => {
      if (route.walking && route.cycling && route.driving) {
        return `${route.targetName}步行约${route.walking.durationText}，骑行约${route.cycling.durationText}，驾车约${route.driving.durationText}。`;
      }

      if (route.walking && route.cycling) {
        return `${route.targetName}步行约${route.walking.durationText}，骑行约${route.cycling.durationText}。`;
      }

      if (route.walking && route.driving) {
        return `${route.targetName}步行约${route.walking.durationText}，驾车约${route.driving.durationText}。`;
      }

      if (route.cycling && route.driving) {
        return `${route.targetName}骑行约${route.cycling.durationText}，驾车约${route.driving.durationText}。`;
      }

      if (route.walking) {
        return `${route.targetName}步行约${route.walking.durationText}，距离${route.walking.distanceText}。`;
      }

      if (route.cycling) {
        return `${route.targetName}骑行约${route.cycling.durationText}，距离${route.cycling.distanceText}。`;
      }

      if (route.driving) {
        return `${route.targetName}驾车约${route.driving.durationText}，距离${route.driving.distanceText}。`;
      }

      return `${route.targetName}路径结果暂不稳定，通勤成本还需人工复核。`;
    })
    .slice(0, 4);
}

function buildThinkingSteps(
  listing: NormalizedListing,
  routeContext: ListingRouteInsight[],
) {
  const dataStep =
    listing.title && listing.address && listing.area > 0
      ? "先检查房源标题、地址、面积、楼层、电梯和付款方式这些结构化字段，确认基础信息是否足够做初判。"
      : "先检查房源结构化字段是否完整；如果基础字段缺口较大，结论就必须保守处理。";
  const locationStep = `再看房源坐标、解析地址和片区，确认它在${listing.region}里的实际落点，以及附近生活配套是否有支撑。`;
  const routeStep = routeContext.some((item) => item.walking || item.cycling || item.driving)
    ? "接着把房源到横店核心生活区和主要片区的步行、骑行、驾车时长拉出来，判断通勤和日常出行成本。"
    : "路径规划结果不稳定，所以这一步只能先标记为待人工复核，避免把位置便利度判断得过满。";
  const decisionStep =
    listing.riskLevel === "high"
      ? "最后把价格、面积、电梯、付款方式和风险等级合并评估，结论偏向谨慎，除非现场核验能补齐不确定性。"
      : "最后把价格、面积、电梯、付款方式和风险等级合并评估，看它是不是值得放进优先实勘名单。";

  return [dataStep, locationStep, routeStep, decisionStep];
}

function buildFallbackSelectedListingAnalysis(
  listing: NormalizedListing,
  routeContext: ListingRouteInsight[],
): SelectedListingAnalysisResult {
  const strengths: string[] = [];
  const risks: string[] = [];
  const suspiciousLowPrice =
    listing.price <= 700 || listing.pricePerSqm <= 12 || (listing.price <= 900 && listing.area >= 35);

  if (listing.pricePerSqm <= 25 && !suspiciousLowPrice) strengths.push("单价落在更友好的区间");
  if (listing.area >= 45) strengths.push("面积不算局促，容错更高");
  if (listing.isElevator) strengths.push("电梯条件对日常生活更友好");
  if (listing.paymentTerms === "月付") strengths.push("付款节奏更轻");
  if (listing.decoration && listing.decoration !== "未知") strengths.push(`装修信息标注为${listing.decoration}，比纯空白房源更容易初步判断`);
  if (listing.resolvedAddress || listing.nearbyPoi) strengths.push("地址和周边线索相对明确，便于结合地图判断通勤与生活便利度");

  if (suspiciousLowPrice) {
    risks.push("价格明显偏低，优先警惕虚假低价引流、隔断房、房况老旧或付款条件异常");
  }
  if (!listing.address || !listing.resolvedAddress) risks.push("地址信息不够完整，实际落点和周边配套还要现场复核");
  if (!listing.isElevator && listing.floor.band === "high") risks.push("高层无电梯会放大日常上下楼成本");
  if (listing.riskLevel === "high") risks.push("系统风险等级偏高，看房时要逐项核验");
  if (listing.paymentTerms && !["月付", "双月付"].includes(listing.paymentTerms)) {
    risks.push(`付款方式为${listing.paymentTerms}，前期现金占用要提前算清`);
  }
  if (!listing.decoration || listing.decoration === "未知") risks.push("装修和配置字段不够清晰，实际居住品质需要靠现场确认");
  if (!risks.length) {
    risks.push("暂未发现明显硬伤，但仍要现场核对真实房况、采光噪音和付款细则");
  }

  const routeHighlights = buildRouteHighlights(routeContext);
  const closestRoute = routeContext
    .flatMap((route) => [route.walking, route.cycling, route.driving].filter(Boolean) as ListingRoutePlan[])
    .sort((left, right) => left.durationSeconds - right.durationSeconds)[0];

  return {
    title:
      listing.score >= 82
        ? "可优先实勘的均衡盘"
        : listing.riskLevel === "high"
          ? "价格可看但核验压力大"
          : "能看但更适合做备选",
    summary:
      suspiciousLowPrice
        ? "这套房价格有吸引力，但不能直接按高性价比看待。低价背后更需要重点核对真实房况、付款条件和是否存在引流成分。"
        : listing.score >= 82
        ? "这套房的基础条件比较均衡，适合放到优先看房名单。价格、面积和居住便利性没有明显短板。"
        : "这套房不是不能看，但更像要带着问题去验证的备选。是否值得优先，主要取决于现场房况和付款细节。",
    sourceInsight: [
      `已知信息包括${listing.roomType || "户型未标注"}、${listing.area}㎡、${listing.floor.label}${listing.isElevator ? "、带电梯" : "、无电梯"}、${listing.paymentTerms || "付款方式待补充"}。`,
      listing.aiSummary ? `房源摘要显示：${listing.aiSummary}` : "房源补充描述有限，说明页面之外仍有不少条件需要现场核验。",
    ].join(""),
    locationInsight: closestRoute
      ? `房源位于${listing.region}，解析地址为${listing.resolvedAddress || listing.address}。从路径结果看，至少一个核心目的地可在${closestRoute.durationText}内抵达，地理位置不算偏。`
      : `房源位于${listing.region}，解析地址为${listing.resolvedAddress || listing.address}。当前缺少稳定路径结果，地理便利度还需要结合实地通勤再判断。`,
    thinkingSteps: buildThinkingSteps(listing, routeContext),
    routeHighlights,
    strengths: strengths.slice(0, 3),
    risks: risks.slice(0, 3),
    recommendation:
      suspiciousLowPrice
        ? "建议带着避坑心态去核验，重点确认是否真房真价、是否整租、付款规则、采光噪音和屋内实际配置。只有这些都过关，再考虑提升优先级。"
        : listing.score >= 82
        ? "建议优先约看，重点核对采光、噪音、真实楼层状态，并现场确认付款细则、家电配置和周边实际通勤时间。"
        : "建议放入第二梯队，只有在现场确认房况和付款规则都过关后，再提升优先级。",
    routeContext,
    meta: buildMeta("analyze_selected_listing", "fallback"),
  };
}

export async function generateSelectedListingAnalysis(
  listing: NormalizedListing,
  options?: {
    onProgress?: (update: SelectedListingAnalysisProgress) => void;
  },
): Promise<SelectedListingAnalysisResult> {
  const analysisCacheKey = `selected-listing:${listing.id}:${listing.lat},${listing.lng}:${listing.score}`;
  const cachedAnalysis = readTimedCache(selectedListingAnalysisCache, analysisCacheKey);
  if (cachedAnalysis) {
    emitSelectedListingProgress(options?.onProgress, {
      stage: "finalize",
      progress: 100,
      label: "整理分析结果",
      detail: "已命中分析缓存。",
    });
    return cachedAnalysis;
  }

  const inflightAnalysis = selectedListingAnalysisInflightCache.get(analysisCacheKey);
  if (inflightAnalysis) {
    emitSelectedListingProgress(options?.onProgress, {
      stage: "model",
      progress: 88,
      label: "生成优先级判断",
      detail: "复用进行中的分析任务。",
    });
    return inflightAnalysis;
  }

  const requestPromise = (async () => {
    emitSelectedListingProgress(options?.onProgress, {
      stage: "page",
      progress: 8,
      label: "读取房源结构化数据",
      detail: "整理价格、面积、楼层、电梯、付款方式和地址信息。",
    });

    const cacheKey = `listing-routes:${listing.id}:${listing.lat},${listing.lng}`;
    const cachedRoutes = readTimedCache(routeAnalysisCache, cacheKey);

    emitSelectedListingProgress(options?.onProgress, {
      stage: "page",
      progress: 26,
      label: "读取房源结构化数据",
      detail: "基础字段已就绪，开始核对地理位置和出行路径。",
    });

    emitSelectedListingProgress(options?.onProgress, {
      stage: "geo",
      progress: 34,
      label: "校验坐标与片区位置",
      detail: "正在核对房源落点、解析地址和片区位置。",
    });

    emitSelectedListingProgress(options?.onProgress, {
      stage: "route",
      progress: 42,
      label: "拉取高德路径规划结果",
      detail: "开始计算生活区与核心片区的出行成本。",
    });

    const inflightRoutes = routeAnalysisInflightCache.get(cacheKey);
    const routePayload =
      cachedRoutes
        ? { routeContext: cachedRoutes.routeContext }
        : inflightRoutes
          ? await inflightRoutes
          : await (() => {
              const promise = Promise.all(
                DEFAULT_ROUTE_TARGETS.map(async (target, index) => {
                  const destination = await geocodeRouteTarget(target);
                  const [walking, cycling, driving] = destination
                    ? await Promise.all([
                        requestRoutePlan({
                          mode: "walking",
                          origin: { lat: listing.lat, lng: listing.lng },
                          destination,
                        }),
                        requestRoutePlan({
                          mode: "cycling",
                          origin: { lat: listing.lat, lng: listing.lng },
                          destination,
                        }),
                        requestRoutePlan({
                          mode: "driving",
                          origin: { lat: listing.lat, lng: listing.lng },
                          destination,
                        }),
                      ])
                    : [null, null, null];

                  emitSelectedListingProgress(options?.onProgress, {
                    stage: "route",
                    progress: 48 + ((index + 1) / DEFAULT_ROUTE_TARGETS.length) * 28,
                    label: "拉取高德路径规划结果",
                    detail: `${target.name} 路径已完成，继续汇总其他目标点。`,
                  });

                  return {
                    targetId: target.id,
                    targetName: target.name,
                    targetAddress: target.address,
                    rationale: target.rationale,
                    walking,
                    cycling,
                    driving,
                  } satisfies ListingRouteInsight;
                }),
              ).then((routeContext) => {
                const payload = { routeContext };
                writeTimedCache(routeAnalysisCache, cacheKey, payload, ROUTE_CACHE_TTL_MS);
                return payload;
              });

              routeAnalysisInflightCache.set(cacheKey, promise);
              return promise.finally(() => {
                routeAnalysisInflightCache.delete(cacheKey);
              });
            })();

    const routeContext = routePayload.routeContext;
    const fallback = buildFallbackSelectedListingAnalysis(listing, routeContext);
    const prompt = buildSelectedListingAnalysisPrompt({
      listing,
      routeContext,
    });

    emitSelectedListingProgress(options?.onProgress, {
      stage: "model",
      progress: 82,
      label: "生成优先级判断",
      detail: "正在汇总页面、位置和路径结果，生成最终建议。",
    });
    const remote = await requestOpenAiJson<Omit<SelectedListingAnalysisResult, "meta" | "routeContext">>({
      prompt,
    });

    emitSelectedListingProgress(options?.onProgress, {
      stage: "finalize",
      progress: 96,
      label: "整理分析结果",
      detail: remote ? "模型结果已返回，正在整理展示字段。" : "在线结果不可用，正在切换本地兜底分析。",
    });

    if (!remote) {
      writeTimedCache(
        selectedListingAnalysisCache,
        analysisCacheKey,
        fallback,
        SELECTED_ANALYSIS_CACHE_TTL_MS,
      );
      emitSelectedListingProgress(options?.onProgress, {
        stage: "finalize",
        progress: 100,
        label: "整理分析结果",
        detail: "分析完成。",
      });
      return fallback;
    }

    const result = {
      title: String(remote.title ?? fallback.title),
      summary: String(remote.summary ?? fallback.summary),
      sourceInsight: String(remote.sourceInsight ?? fallback.sourceInsight),
      locationInsight: String(remote.locationInsight ?? fallback.locationInsight),
      thinkingSteps: Array.isArray(remote.thinkingSteps)
        ? (remote.thinkingSteps.slice(0, 4).map(String).filter(Boolean).length
            ? remote.thinkingSteps.slice(0, 4).map(String).filter(Boolean)
            : fallback.thinkingSteps)
        : fallback.thinkingSteps,
      routeHighlights: Array.isArray(remote.routeHighlights)
        ? (remote.routeHighlights.slice(0, 5).map(String).filter(Boolean).length
            ? remote.routeHighlights.slice(0, 5).map(String).filter(Boolean)
            : fallback.routeHighlights)
        : fallback.routeHighlights,
      strengths: Array.isArray(remote.strengths)
        ? (remote.strengths.slice(0, 3).map(String).filter(Boolean).length
            ? remote.strengths.slice(0, 3).map(String).filter(Boolean)
            : fallback.strengths)
        : fallback.strengths,
      risks: Array.isArray(remote.risks)
        ? (remote.risks.slice(0, 3).map(String).filter(Boolean).length
            ? remote.risks.slice(0, 3).map(String).filter(Boolean)
            : fallback.risks)
        : fallback.risks,
      recommendation: String(remote.recommendation ?? fallback.recommendation),
      routeContext,
      meta: buildMeta("analyze_selected_listing", "remote"),
    };

    writeTimedCache(
      selectedListingAnalysisCache,
      analysisCacheKey,
      result,
      SELECTED_ANALYSIS_CACHE_TTL_MS,
    );

    emitSelectedListingProgress(options?.onProgress, {
      stage: "finalize",
      progress: 100,
      label: "整理分析结果",
      detail: "分析完成。",
    });

    return result;
  })();

  selectedListingAnalysisInflightCache.set(analysisCacheKey, requestPromise);
  return requestPromise.finally(() => {
    selectedListingAnalysisInflightCache.delete(analysisCacheKey);
  });
}

export async function generatePortfolioAnalysis(
  listings: NormalizedListing[],
): Promise<PortfolioAnalysisResult> {
  if (!listings.length) {
    return {
      summary: "当前没有可分析的房源。",
      marketSignals: [],
      selectionStrategy: [],
      budgetAdvice: "先放宽筛选条件，再做 AI 分析。",
      listingScores: [],
      shortlist: [],
      regionInsights: [],
      riskChecks: [],
      meta: buildMeta("recommend_shortlist", "fallback"),
    };
  }

  const portfolioCacheKey = listings
    .map((listing) => `${listing.id}:${listing.score}:${listing.price}:${listing.area}:${listing.riskLevel}`)
    .join("|");
  const cachedPortfolio = readTimedCache(portfolioAnalysisCache, portfolioCacheKey);
  if (cachedPortfolio) {
    return cachedPortfolio;
  }

  const fallback = buildFallbackPortfolioAnalysis(listings);
  const fallbackScoreMap = new Map(fallback.listingScores.map((item) => [item.listingId, item]));
  const rankedCandidates = [...fallback.listingScores].sort((left, right) => right.fitScore - left.fitScore);
  const listingById = new Map(listings.map((listing) => [listing.id, listing]));
  const candidateListings = rankedCandidates
    .slice(0, 24)
    .map((item) => listingById.get(item.listingId))
    .filter(Boolean) as NormalizedListing[];

  const sample = candidateListings.map((listing) => ({
    id: listing.id,
    title: listing.title,
    community: listing.community,
    region: listing.region,
    price: listing.price,
    area: listing.area,
    pricePerSqm: listing.pricePerSqm,
    roomType: listing.roomType,
    floor: listing.floor.label,
    isElevator: listing.isElevator,
    decoration: listing.decoration,
    paymentTerms: listing.paymentTerms,
    orientation: listing.orientation,
    riskLevel: listing.riskLevel,
    fallbackFitScore: fallbackScoreMap.get(listing.id)?.fitScore ?? 0,
    fallbackReason: fallbackScoreMap.get(listing.id)?.reason ?? "",
    existingSummary: listing.aiSummary,
    notes: listing.scoreBreakdown.notes.slice(0, 3),
    publicClues: {
      sourceUrl: listing.sourceUrl,
      nearbyPoi: listing.nearbyPoi,
      resolvedAddress: listing.resolvedAddress,
    },
  }));

  const prompt = [
    "你是专业租房分析师，需要帮助用户在横店房源中选房。",
    "你会看到房源结构化字段、系统已有摘要，以及少量公开线索。",
    "请返回 JSON，字段必须完整：summary, marketSignals, selectionStrategy, budgetAdvice, listingScores, shortlist, regionInsights, riskChecks。",
    "约束：",
    "1. listingScores 只针对 candidateListings 里的房源返回，字段为 listingId, fitScore, verdict, reason, pageSignals。",
    "2. fitScore 是 0-100 的整数，代表当前筛选语境下的推荐强度。",
    "3. verdict 只能是 strong_match, good_option, watchlist。",
    "4. 评分必须综合价格、面积、付款方式、电梯/楼层、风险提示、页面文本透露出的真实条件和信息完整度。",
    "5. 如果结构化字段稀缺、描述含糊、公开线索不足，或价格/面积/付款方式明显异常，要降分并写进 pageSignals 或 riskChecks。",
    "6. shortlist 最多 5 套，字段为 listingId, fitScore, verdict, reason, cautions。",
    "7. regionInsights 最多 4 个，字段为 region, summary, opportunity, caution。",
    "8. 所有内容必须是简体中文，不要输出 Markdown。",
    "9. 不要假装完整看过平台网页正文；优先依据结构化字段做判断，必要时结合已有公开线索和提供商联网搜索补充常识级信息。",
    JSON.stringify(
      {
        aggregate: {
          totalCount: listings.length,
          medianPrice: Math.round(median(listings.map((listing) => listing.price))),
          medianArea: Math.round(median(listings.map((listing) => listing.area))),
          medianUnitPrice: Math.round(median(listings.map((listing) => listing.pricePerSqm))),
          lowRiskRate: Math.round(
            (listings.filter((listing) => listing.riskLevel === "low").length / listings.length) * 100,
          ),
          highRiskRate: Math.round(
            (listings.filter((listing) => listing.riskLevel === "high").length / listings.length) * 100,
          ),
        },
        regionStats: Array.from(
          listings.reduce(
            (map, listing) => {
              const current = map.get(listing.region) ?? {
                region: listing.region,
                count: 0,
                totalPrice: 0,
                totalArea: 0,
                totalUnitPrice: 0,
                lowRiskCount: 0,
                highRiskCount: 0,
              };
              current.count += 1;
              current.totalPrice += listing.price;
              current.totalArea += listing.area;
              current.totalUnitPrice += listing.pricePerSqm;
              if (listing.riskLevel === "low") current.lowRiskCount += 1;
              if (listing.riskLevel === "high") current.highRiskCount += 1;
              map.set(listing.region, current);
              return map;
            },
            new Map<
              string,
              {
                region: string;
                count: number;
                totalPrice: number;
                totalArea: number;
                totalUnitPrice: number;
                lowRiskCount: number;
                highRiskCount: number;
              }
            >(),
          ).values(),
        ).map((item) => ({
          region: item.region,
          count: item.count,
          avgPrice: Math.round(item.totalPrice / Math.max(item.count, 1)),
          avgArea: Math.round(item.totalArea / Math.max(item.count, 1)),
          avgUnitPrice: Math.round(item.totalUnitPrice / Math.max(item.count, 1)),
          lowRiskRate: Math.round((item.lowRiskCount / Math.max(item.count, 1)) * 100),
          highRiskRate: Math.round((item.highRiskCount / Math.max(item.count, 1)) * 100),
        })),
        candidateListings: sample,
      },
      null,
      2,
    ),
  ].join("\n");

  const remote = await requestOpenAiJson<Omit<PortfolioAnalysisResult, "meta">>({ prompt });

  if (!remote) {
    writeTimedCache(
      portfolioAnalysisCache,
      portfolioCacheKey,
      fallback,
      PORTFOLIO_ANALYSIS_CACHE_TTL_MS,
    );
    return fallback;
  }

  const remoteListingScores = Array.isArray(remote.listingScores)
    ? remote.listingScores
        .filter((item) => item && typeof item.listingId === "string")
        .map((item) => ({
          listingId: item.listingId,
          fitScore: clampScore(Number(item.fitScore) || 0),
          verdict:
            item.verdict === "strong_match" || item.verdict === "good_option" || item.verdict === "watchlist"
              ? item.verdict
              : buildVerdict(Number(item.fitScore) || 0),
          reason: String(item.reason ?? ""),
          pageSignals: Array.isArray(item.pageSignals) ? item.pageSignals.slice(0, 4).map(String) : [],
        }))
    : [];
  const mergedListingScores = fallback.listingScores.map((item) => {
    const remoteItem = remoteListingScores.find((candidate) => candidate.listingId === item.listingId);
    return remoteItem ?? item;
  });
  const mergedScoreMap = new Map(mergedListingScores.map((item) => [item.listingId, item]));
  const shortlist = Array.isArray(remote.shortlist)
    ? remote.shortlist
        .filter((item) => item && typeof item.listingId === "string")
        .map((item) => ({
          listingId: item.listingId,
          fitScore: mergedScoreMap.get(item.listingId)?.fitScore ?? clampScore(Number(item.fitScore) || 0),
          verdict:
            item.verdict === "strong_match" || item.verdict === "good_option" || item.verdict === "watchlist"
              ? item.verdict
              : buildVerdict(Number(item.fitScore) || 0),
          reason: String(item.reason ?? ""),
          cautions: Array.isArray(item.cautions) ? item.cautions.slice(0, 3).map(String) : [],
        }))
        .slice(0, 5)
    : fallback.shortlist;

  const result = {
    summary: remote.summary || fallback.summary,
    marketSignals: Array.isArray(remote.marketSignals) ? remote.marketSignals.slice(0, 4).map(String) : fallback.marketSignals,
    selectionStrategy: Array.isArray(remote.selectionStrategy)
      ? remote.selectionStrategy.slice(0, 4).map(String)
      : fallback.selectionStrategy,
    budgetAdvice: String(remote.budgetAdvice ?? fallback.budgetAdvice),
    listingScores: mergedListingScores,
    shortlist,
    regionInsights: Array.isArray(remote.regionInsights)
      ? remote.regionInsights
          .filter((item) => item && typeof item.region === "string")
          .map((item) => ({
            region: item.region,
            summary: String(item.summary ?? ""),
            opportunity: String(item.opportunity ?? ""),
            caution: String(item.caution ?? ""),
          }))
          .slice(0, 4)
      : fallback.regionInsights,
    riskChecks: Array.isArray(remote.riskChecks) ? remote.riskChecks.slice(0, 6).map(String) : fallback.riskChecks,
    meta: buildMeta("recommend_shortlist", "remote"),
  };

  writeTimedCache(
    portfolioAnalysisCache,
    portfolioCacheKey,
    result,
    PORTFOLIO_ANALYSIS_CACHE_TTL_MS,
  );

  return result;
}

export async function generateAiInterpretation(listing: NormalizedListing): Promise<AiInterpretation> {
  const remote = await requestOpenAiInterpretation(listing);
  return remote ?? fallbackInterpretation(listing);
}

function fallbackInterpretation(listing: NormalizedListing): AiInterpretation {
  const pros: string[] = [];
  const cons: string[] = [];

  if (listing.isElevator) pros.push("上下楼更省劲");
  if (listing.area >= 60) pros.push("空间不压抑");
  if (listing.decoration.includes("豪") || listing.decoration.includes("精")) {
    pros.push("入住门槛低");
  }
  if (listing.paymentTerms === "月付") pros.push("现金压力更轻");

  if (!listing.isElevator && listing.floor.band === "high") {
    cons.push("高层无电梯会磨人");
  }
  if (listing.area < 30) cons.push("实际空间会偏紧");
  if (listing.riskLevel === "high") cons.push("看房时要多核验细节");
  if (listing.paymentTerms === "半年付") cons.push("前期现金占用高");

  let summary = "这套不难住，但还需要一点取舍。";

  if (listing.score >= 82) {
    summary = "顺手省心，适合优先去看。";
  } else if (!listing.isElevator && listing.floor.band === "high") {
    summary = "价格还行，但每天上下楼会很烦。";
  } else if (listing.area < 30) {
    summary = "住得下，但空间会比照片更紧。";
  } else if (listing.riskLevel === "high") {
    summary = "能看，但别只看价格，细节要当场确认。";
  }

  return {
    summary,
    pros: pros.slice(0, 3),
    cons: cons.slice(0, 3),
  };
}
