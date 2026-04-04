import {
  type NormalizedListing,
  type RiskLevel,
  type ScoreBreakdown,
} from "@/lib/domain/listings";
import { detectPricingRisk } from "@/lib/domain/normalization";

function scorePrice(price: number) {
  if (price <= 900) return 10;
  if (price <= 1200) return 8;
  if (price <= 1800) return 5;
  if (price <= 2600) return 1;
  if (price <= 4000) return -4;
  if (price <= 6000) return -9;
  return -16;
}

function scorePricePerSqm(pricePerSqm: number) {
  if (pricePerSqm <= 22) return 5;
  if (pricePerSqm <= 35) return 2;
  if (pricePerSqm <= 55) return -1;
  if (pricePerSqm <= 80) return -6;
  return -12;
}

function scoreArea(area: number) {
  if (area < 25) return -16;
  if (area < 35) return -8;
  if (area < 50) return -2;
  if (area < 85) return 4;
  return 7;
}

function scoreDecoration(decoration: string) {
  if (decoration.includes("豪")) return 6;
  if (decoration.includes("精")) return 4;
  if (decoration.includes("简")) return -6;
  return -2;
}

function scoreOrientation(orientation: string) {
  if (orientation.includes("南北")) return 4;
  if (orientation.includes("南")) return 3;
  if (orientation.includes("东南")) return 2;
  if (orientation.includes("东")) return 1;
  if (orientation.includes("北") || orientation.includes("西")) return -2;
  return 0;
}

function scorePaymentTerms(paymentTerms: string) {
  if (paymentTerms === "月付") return 4;
  if (paymentTerms === "双月付") return 1;
  if (paymentTerms === "季付") return -1;
  if (paymentTerms === "半年付") return -6;
  return -3;
}

function clampScore(value: number) {
  return Math.max(0, Math.min(100, Math.round(value)));
}

export function scoreListing(
  listing: Omit<
    NormalizedListing,
    "score" | "scoreBreakdown" | "riskLevel" | "tags" | "aiSummary" | "pros" | "cons"
  >,
) {
  const base = 66;
  const priceSignals = detectPricingRisk(listing.price, listing.area);
  const notes: string[] = [];

  const price = scorePrice(listing.price);
  const pricePerSqm = scorePricePerSqm(priceSignals.pricePerSqm);
  const area = scoreArea(listing.area);
  const elevator = listing.isElevator
    ? 4
    : listing.floor.band === "high" || (listing.floor.totalFloors ?? 0) >= 7
      ? -12
      : -6;
  const floor =
    listing.floor.band === "basement"
      ? -18
      : listing.floor.band === "high"
        ? listing.isElevator
          ? -2
          : -8
        : listing.floor.band === "low"
          ? 2
          : listing.floor.band === "mid"
            ? 4
            : -1;
  const decoration = scoreDecoration(listing.decoration);
  const orientation = scoreOrientation(listing.orientation);
  const paymentTerms = scorePaymentTerms(listing.paymentTerms);

  let risk = 0;

  if (priceSignals.suspiciousHigh) {
    risk -= 16;
    notes.push("价格明显偏离常见区间");
  }

  if (priceSignals.suspiciousLow) {
    risk -= 10;
    notes.push("价格低得反常，建议现场确认");
  }

  if (listing.paymentTerms === "待确认") {
    notes.push("付款方式信息不完整");
  }

  if (!listing.isElevator && listing.floor.band === "high") {
    notes.push("高楼层无电梯，日常通勤会累");
  }

  if (listing.area < 30) {
    notes.push("面积偏紧凑");
  }

  const final = clampScore(
    base +
      price +
      pricePerSqm +
      area +
      elevator +
      floor +
      decoration +
      orientation +
      paymentTerms +
      risk,
  );

  const breakdown: ScoreBreakdown = {
    base,
    price,
    pricePerSqm,
    area,
    elevator,
    floor,
    decoration,
    orientation,
    paymentTerms,
    risk,
    notes,
    final,
  };

  const riskLevel: RiskLevel =
    final < 52 || priceSignals.suspiciousHigh || listing.floor.band === "basement"
      ? "high"
      : final < 72 || priceSignals.suspiciousLow
        ? "medium"
        : "low";

  return {
    breakdown,
    riskLevel,
  };
}

export function buildListingTags(
  listing: Pick<
    NormalizedListing,
    "area" | "isElevator" | "decoration" | "paymentTerms" | "score" | "riskLevel" | "floor"
  >,
) {
  const tags: string[] = [];

  if (listing.isElevator) tags.push("有电梯");
  if (listing.area >= 60) tags.push("空间够用");
  if (listing.area < 30) tags.push("空间偏小");
  if (listing.decoration.includes("豪")) tags.push("装修在线");
  if (listing.decoration.includes("精")) tags.push("拎包感强");
  if (listing.paymentTerms === "月付") tags.push("月付压力小");
  if (listing.floor.band === "mid") tags.push("楼层顺手");
  if (listing.riskLevel === "high") tags.push("需重点核验");
  if (listing.score >= 80) tags.push("值得优先看");

  return Array.from(new Set(tags)).slice(0, 4);
}
