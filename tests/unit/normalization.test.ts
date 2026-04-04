import {
  buildGeocodeQuery,
  normalizePaymentTerms,
  normalizeRegion,
  parseFloorInfo,
} from "@/lib/domain/normalization";

describe("normalization", () => {
  it("parses floor variants", () => {
    expect(parseFloorInfo("中层(共6层)")).toMatchObject({
      band: "mid",
      totalFloors: 6,
    });
    expect(parseFloorInfo("共4层")).toMatchObject({
      band: "unknown",
      totalFloors: 4,
    });
    expect(parseFloorInfo("地下(共6层)")).toMatchObject({
      band: "basement",
      level: 0,
    });
  });

  it("normalizes payment terms", () => {
    expect(normalizePaymentTerms("付1押1")).toBe("月付");
    expect(normalizePaymentTerms("押一付三")).toBe("季付");
    expect(normalizePaymentTerms("半年付押1")).toBe("半年付");
  });

  it("cleans region labels and geocode queries", () => {
    expect(normalizeRegion("东阳 横店距离地铁金义东线义东段明清宫站站1575米")).toBe(
      "横店镇",
    );
    expect(
      buildGeocodeQuery({
        community: "绿城桂语江南",
        address: "长征路,近影视大道",
        region: "横店 新时代",
      }),
    ).toContain("浙江省 金华市 东阳市 横店镇");
  });
});
