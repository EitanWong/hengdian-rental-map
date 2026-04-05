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

  if (route.cycling) {
    parts.push(`骑行 ${route.cycling.durationText} / ${route.cycling.distanceText}`);
  }

  return parts.join("；") || "暂无可靠路径结果";
}

function compactJson(value: unknown) {
  return JSON.stringify(value);
}

export function buildSelectedListingAnalysisPrompt(input: {
  listing: NormalizedListing;
  routeContext: ListingRouteInsight[];
}) {
  const { listing, routeContext } = input;

  return [
    "你是横店租房决策顾问，要分析一套已选中的房源。",
    "按单 agent workflow 工作：读取结构化字段和高德路径结果，必要时做一次快速联网核验，然后直接给用户可执行结论。",
    "目标：让用户在几十秒内看懂这套房值不值得优先看，核心优势是什么，主要短板是什么，现场要核验什么。",
    "请只输出 JSON，不要输出 Markdown，不要解释过程。",
    "输出字段必须完整：title, summary, sourceInsight, locationInsight, thinkingSteps, routeHighlights, strengths, risks, recommendation。",
    "写法要求：短、准、能干活，不说废话，不重复。",
    "title：8-16 字，必须是结论型标题，直接表达综合判断。",
    "summary：2-3 句，先说是否值得优先看，再说为什么，再说是否适合放进优先实勘名单。",
    "sourceInsight：只分析基础字段本身透露出的信息完整度、可信度、缺口和待核验项，不要讨论你是否看过网页正文或数据来源限制。",
    "locationInsight：结合经纬度、片区、解析地址、周边 POI 和高德路径结果，判断日常生活便利度、步行/骑行/驾车通勤成本、位置是否偏。",
    "thinkingSteps：3-4 条，按判断顺序写给用户看，每条都要体现“看了什么 -> 发现什么 -> 为什么影响结论”。",
    "routeHighlights：3-5 条，优先引用高德步行、骑行、驾车路径时长和距离，突出生活区、核心片区、客运接驳的真实出行成本。",
    "strengths：最多 3 条，只写真正能支持决策的硬优点，例如价格、面积、付款、电梯、位置、通勤。",
    "risks：最多 3 条，只写真正影响入住或决策的硬缺点，例如信息不全、付款压力、高层无梯、位置偏、风险等级高。",
    "recommendation：1-2 句，明确告诉用户下一步怎么做，例如优先约看、带着哪些问题去核验、还是仅做备选。",
    "必须做避坑分析，不能只说优点。要主动识别异常低价、单价明显偏离、付款方式不常规、字段缺失、页面描述含糊、楼层和电梯不匹配、装修和配置不清、位置偏、通勤成本高、风险等级偏高等问题。",
    "如果房源明显便宜，要优先怀疑并说明潜在原因，例如合租隔断、采光差、临街噪音、房况老旧、虚假低价引流、付款条件苛刻、实际位置偏、信息不完整。不能把低价直接当成优势。",
    "summary、risks 和 recommendation 里都要体现风险判断：这套房是稳妥可看、带风险可看，还是更像低价陷阱备选。",
    "综合判断必须覆盖：价格、面积、单价、楼层、电梯、装修、朝向、付款方式、风险等级、字段完整度、位置、路径规划。",
    "如果平台页面被封控或直接访问失败，允许使用 API 提供商自带的联网搜索做一次快速核验，但路径判断必须以输入中的高德 API 结果为准。",
    "如果路径结果缺失、字段不完整或地理信息不稳定，要明确写出不确定性，不能假装知道。",
    "语言必须简体中文，简单易懂，偏实战，不要空泛形容词，不要套话。",
    compactJson(
      {
        listing: {
          id: listing.id,
          title: listing.title,
          price: listing.price,
          area: listing.area,
          pricePerSqm: listing.pricePerSqm,
          region: listing.region,
          address: listing.address,
          resolvedAddress: listing.resolvedAddress,
          nearbyPoi: listing.nearbyPoi,
          lat: listing.lat,
          lng: listing.lng,
          roomType: listing.roomType,
          community: listing.community,
          floor: listing.floor.label,
          floorBand: listing.floor.band,
          isElevator: listing.isElevator,
          decoration: listing.decoration,
          orientation: listing.orientation,
          paymentTerms: listing.paymentTerms,
          riskLevel: listing.riskLevel,
          score: listing.score,
          aiSummary: listing.aiSummary,
          scoreBreakdownNotes: listing.scoreBreakdown.notes,
        },
        routeContext: routeContext.map((route) => ({
          targetName: route.targetName,
          summary: summarizeRoute(route),
          walking: route.walking,
          driving: route.driving,
          cycling: route.cycling,
        })),
      },
    ),
  ].join("\n");
}
