import {
  createDefaultPreferenceWeights,
  derivePreferenceInsight,
  rankListings,
  updatePreferenceWeights,
} from "@/lib/domain/preferences";
import type { NormalizedListing } from "@/lib/domain/listings";

const makeListing = (overrides: Partial<NormalizedListing>): NormalizedListing => ({
  id: "1",
  title: "测试房",
  price: 1200,
  area: 45,
  region: "新时代",
  address: "长征路",
  lat: 29.1,
  lng: 120.3,
  floor: {
    raw: "中层(共6层)",
    label: "中层",
    band: "mid",
    level: 3,
    totalFloors: 6,
  },
  orientation: "南",
  isElevator: true,
  decoration: "精装",
  paymentTerms: "月付",
  score: 80,
  tags: ["有电梯"],
  aiSummary: "顺手省心，适合优先去看。",
  pros: ["上下楼更省劲"],
  cons: [],
  riskLevel: "low",
  scoreBreakdown: {
    base: 66,
    price: 8,
    pricePerSqm: 2,
    area: 4,
    elevator: 4,
    floor: 4,
    decoration: 4,
    orientation: 3,
    paymentTerms: 4,
    risk: 0,
    notes: [],
    final: 80,
  },
  roomType: "1室1厅",
  community: "示例",
  sourceUrl: "https://example.com",
  pricePerSqm: 26.7,
  locationSource: "synthetic",
  ...overrides,
});

describe("preferences", () => {
  it("updates weights from reactions", () => {
    const weights = updatePreferenceWeights(
      createDefaultPreferenceWeights(),
      makeListing({}),
      "like",
    );

    expect(weights.elevator.has).toBeGreaterThan(0);
    expect(weights.floorBand.mid).toBeGreaterThan(0);
  });

  it("reranks based on learned preferences", () => {
    const weights = updatePreferenceWeights(
      createDefaultPreferenceWeights(),
      makeListing({ id: "preferred" }),
      "like",
    );

    const ranked = rankListings(
      [
        makeListing({ id: "preferred" }),
        makeListing({
          id: "fallback",
          isElevator: false,
          floor: {
            raw: "高层(共12层)",
            label: "高层",
            band: "high",
            level: 11,
            totalFloors: 12,
          },
          score: 81,
          riskLevel: "medium",
        }),
      ],
      weights,
      "balanced",
    );

    expect(ranked[0]?.id).toBe("preferred");
  });

  it("derives preference insights", () => {
    const weights = updatePreferenceWeights(
      updatePreferenceWeights(
        createDefaultPreferenceWeights(),
        makeListing({}),
        "like",
      ),
      makeListing({
        id: "bad",
        isElevator: false,
        floor: {
          raw: "高层(共12层)",
          label: "高层",
          band: "high",
          level: 11,
          totalFloors: 12,
        },
        riskLevel: "high",
      }),
      "dislike",
    );
    const insight = derivePreferenceInsight(weights);

    expect(insight.prefer.length).toBeGreaterThan(0);
    expect(insight.confidence).toBeGreaterThan(0);
  });
});
