import {
  type BudgetPreset,
  type ListingReaction,
  type NormalizedListing,
  type PreferenceInsight,
  type PreferenceWeights,
} from "@/lib/domain/listings";
import { getAreaBand, getDecorationTier } from "@/lib/domain/normalization";

export function createDefaultPreferenceWeights(): PreferenceWeights {
  return {
    budgetBand: { value: 0, balanced: 0, comfort: 0 },
    elevator: { has: 0, no: 0 },
    floorBand: {
      basement: 0,
      low: 0,
      mid: 0,
      high: 0,
      unknown: 0,
    },
    areaBand: {
      compact: 0,
      balanced: 0,
      spacious: 0,
    },
    decoration: {
      luxury: 0,
      refined: 0,
      simple: 0,
      unknown: 0,
    },
    riskTolerance: {
      low: 0,
      medium: 0,
      high: 0,
    },
    interactions: 0,
  };
}

function getBudgetBand(price: number): Exclude<BudgetPreset, null> {
  if (price <= 1200) return "value";
  if (price <= 2600) return "balanced";
  return "comfort";
}

function getReactionDelta(reaction: ListingReaction) {
  if (reaction === "like") return 1.2;
  if (reaction === "dislike") return -1.25;
  return 0.45;
}

export function updatePreferenceWeights(
  current: PreferenceWeights,
  listing: NormalizedListing,
  reaction: ListingReaction,
): PreferenceWeights {
  const delta = getReactionDelta(reaction);
  const next = structuredClone(current);

  next.interactions += 1;
  next.budgetBand[getBudgetBand(listing.price)] += delta;
  next.elevator[listing.isElevator ? "has" : "no"] += delta;
  next.floorBand[listing.floor.band] += delta;
  next.areaBand[getAreaBand(listing.area)] += delta;
  next.decoration[getDecorationTier(listing.decoration)] += delta;
  next.riskTolerance[listing.riskLevel] += delta;

  return next;
}

function normalizeBudgetBoost(preset: BudgetPreset, price: number) {
  if (!preset) return 0;

  if (preset === "value") {
    if (price <= 1200) return 8;
    if (price <= 1800) return 4;
    return -8;
  }

  if (preset === "balanced") {
    if (price >= 1100 && price <= 2600) return 6;
    if (price <= 3200) return 1;
    return -5;
  }

  if (price >= 1800 && price <= 4200) return 5;
  if (price > 4200) return 2;
  return -2;
}

export function calculatePersonalizedScore(
  listing: NormalizedListing,
  weights: PreferenceWeights,
  budgetPreset: BudgetPreset,
) {
  const floorBoost = weights.floorBand[listing.floor.band] * 2.2;
  const areaBoost = weights.areaBand[getAreaBand(listing.area)] * 2;
  const decorationBoost =
    weights.decoration[getDecorationTier(listing.decoration)] * 1.7;
  const elevatorBoost = listing.isElevator
    ? weights.elevator.has * 2.1
    : weights.elevator.no * 2.1;
  const riskBoost = weights.riskTolerance[listing.riskLevel] * 1.8;
  const budgetBoost =
    weights.budgetBand[getBudgetBand(listing.price)] * 1.8 +
    normalizeBudgetBoost(budgetPreset, listing.price);

  return Math.round(
    listing.score +
      floorBoost +
      areaBoost +
      decorationBoost +
      elevatorBoost +
      riskBoost +
      budgetBoost,
  );
}

export function rankListings(
  listings: NormalizedListing[],
  weights: PreferenceWeights,
  budgetPreset: BudgetPreset,
) {
  return listings
    .map((listing) => ({
      ...listing,
      personalizedScore: calculatePersonalizedScore(listing, weights, budgetPreset),
    }))
    .sort((a, b) => b.personalizedScore - a.personalizedScore);
}

export function derivePreferenceInsight(weights: PreferenceWeights): PreferenceInsight {
  const pairs: Array<[string, number]> = [
    ["电梯", weights.elevator.has - weights.elevator.no],
    ["中层", weights.floorBand.mid],
    ["低层", weights.floorBand.low],
    ["宽敞面积", weights.areaBand.spacious],
    ["紧凑小户型", weights.areaBand.compact],
    ["精装", weights.decoration.refined],
    ["豪装", weights.decoration.luxury],
    ["高风险房源", weights.riskTolerance.high],
    ["低风险房源", weights.riskTolerance.low],
    ["实惠预算", weights.budgetBand.value],
    ["均衡预算", weights.budgetBand.balanced],
  ];

  const sorted = [...pairs].sort((a, b) => b[1] - a[1]);
  const prefer = sorted
    .filter(([, value]) => value > 0.75)
    .slice(0, 3)
    .map(([label]) => label);
  const avoid = sorted
    .slice()
    .reverse()
    .filter(([, value]) => value < -0.75)
    .slice(0, 3)
    .map(([label]) => label);

  return {
    prefer,
    avoid,
    confidence: Math.min(1, weights.interactions / 8),
  };
}
