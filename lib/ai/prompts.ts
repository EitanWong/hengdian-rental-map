import type { ListingRouteInsight } from "@/lib/ai/contracts";
import type { NormalizedListing } from "@/lib/domain/listings";

function summarizeRoute(route: ListingRouteInsight) {
  const parts: string[] = [];

  if (route.walking) {
    parts.push(`步行 ${route.walking.durationText} / ${route.walking.distanceText}`);
  }

  if (route.driving) {
    parts.push(`驾车 ${route.driving.durationText} / ${route.driving.distanceText}`);
  }

  return parts.join("；") || "暂无可靠路径结果";
}

export function buildSelectedListingAnalysisPrompt(input: {
  listing: NormalizedListing;
  routeContext: ListingRouteInsight[];
}) {
  const { listing, routeContext } = input;

  return [
    "你是横店租房决策顾问，要分析一套已选中的房源。",
    "你的任务不是泛泛介绍，而是直接结合房源结构化字段、坐标位置、周边地址信息，以及高德地图 Web 服务 API 路径规划结果，给出可执行的租房判断。",
    "请只输出 JSON，不要输出 Markdown，不要解释过程。",
    "输出字段必须完整：title, summary, sourceInsight, locationInsight, thinkingSteps, routeHighlights, strengths, risks, recommendation。",
    "写作规则：",
    "1. 所有字段都必须是简体中文。",
    "2. title 为 8-16 字的结论型标题。",
    "3. summary 为 2-3 句，直接回答这套房值不值得优先看。",
    "4. sourceInsight 不要假设你看过网页正文。它应聚焦当前房源字段本身的信息完整度，例如标题、地址、片区、面积、装修、楼层、电梯、付款方式、风险等级、备注摘要是否足够支撑决策，还要指出字段缺口和待核验项。",
    "5. locationInsight 聚焦房源经纬度、解析地址、所在片区、周边 POI，对生活便利度和横店典型通勤场景做判断。",
    "6. thinkingSteps 必须是 3-4 条短句，按判断顺序写出你看了什么、发现了什么、为什么影响结论。这是展示给用户的分析依据，不是隐藏推理。",
    "7. routeHighlights 必须是 3-5 条短句，优先引用高德路径规划返回的时长和距离差异，说明到关键目的地的出行成本；如果只有距离没有时长，也要明确写出不确定性。",
    "8. strengths 和 risks 各 3 条以内，必须具体，不能重复 summary。",
    "9. recommendation 用 1-2 句给出动作建议，例如优先看、带着哪些问题去核验、还是仅作备选。",
    "10. 如果路径结果缺失、字段不完整或地理信息不稳定，要明确写出不确定性，不能假装知道。",
    "11. 你的判断必须综合价格、面积、单价、楼层、电梯、装修、朝向、付款方式、风险等级、字段完整度、地理位置和路径规划结果。",
    "12. 文风要像专业租房顾问，结论明确，少空话。",
    JSON.stringify(
      {
        listing: {
          id: listing.id,
          title: listing.title,
          community: listing.community,
          roomType: listing.roomType,
          price: listing.price,
          area: listing.area,
          pricePerSqm: listing.pricePerSqm,
          region: listing.region,
          address: listing.address,
          resolvedAddress: listing.resolvedAddress,
          nearbyPoi: listing.nearbyPoi,
          lat: listing.lat,
          lng: listing.lng,
          floor: listing.floor.label,
          floorBand: listing.floor.band,
          isElevator: listing.isElevator,
          decoration: listing.decoration,
          orientation: listing.orientation,
          paymentTerms: listing.paymentTerms,
          riskLevel: listing.riskLevel,
          score: listing.score,
          aiSummary: listing.aiSummary,
          pros: listing.pros,
          cons: listing.cons,
          scoreBreakdownNotes: listing.scoreBreakdown.notes,
          sourceUrl: listing.sourceUrl,
        },
        routeContext: routeContext.map((route) => ({
          targetId: route.targetId,
          targetName: route.targetName,
          targetAddress: route.targetAddress,
          rationale: route.rationale,
          walking: route.walking,
          driving: route.driving,
          summary: summarizeRoute(route),
        })),
      },
      null,
      2,
    ),
  ].join("\n");
}
