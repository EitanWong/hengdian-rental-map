import { scoreListing } from "@/lib/domain/scoring";

const baseListing = {
  id: "a",
  title: "测试房源",
  price: 950,
  area: 26,
  region: "新时代",
  address: "长征路",
  lat: 29.1,
  lng: 120.3,
  floor: {
    raw: "高层(共12层)",
    label: "高层",
    band: "high" as const,
    level: 11,
    totalFloors: 12,
  },
  orientation: "南",
  isElevator: false,
  decoration: "简装",
  paymentTerms: "待确认",
  roomType: "1室1厅",
  community: "示例小区",
  sourceUrl: "https://example.com",
  pricePerSqm: 36.5,
  locationSource: "synthetic" as const,
};

describe("scoreListing", () => {
  it("penalizes no elevator plus high floor", () => {
    const result = scoreListing(baseListing);
    expect(result.breakdown.elevator).toBeLessThan(0);
    expect(result.breakdown.floor).toBeLessThan(0);
  });

  it("penalizes tiny area and weak decoration", () => {
    const result = scoreListing(baseListing);
    expect(result.breakdown.area).toBeLessThan(0);
    expect(result.breakdown.decoration).toBeLessThan(0);
  });

  it("flags suspicious prices", () => {
    const result = scoreListing({
      ...baseListing,
      price: 150000,
      area: 191,
      pricePerSqm: 785,
    });
    expect(result.breakdown.risk).toBeLessThanOrEqual(-16);
    expect(result.riskLevel).toBe("high");
  });
});
