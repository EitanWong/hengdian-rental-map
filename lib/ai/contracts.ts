import type {
  NormalizedListing,
  PreferenceInsight,
  RiskLevel,
  ScoreBreakdown,
} from "@/lib/domain/listings";

export type AiTaskKind =
  | "interpret_listing"
  | "compare_listings"
  | "recommend_shortlist"
  | "generate_viewing_checklist";

export interface DecisionEvidenceItem {
  code:
    | "price"
    | "price_per_sqm"
    | "area"
    | "elevator"
    | "floor"
    | "decoration"
    | "payment_terms"
    | "risk"
    | "region"
    | "preference_fit";
  label: string;
  value: string;
  impact: "positive" | "neutral" | "negative";
}

export interface AiOutputMeta {
  task: AiTaskKind;
  model: string;
  promptVersion: string;
  generatedAt: string;
  source: "remote" | "fallback";
}

export interface ListingInterpretationResult {
  summary: string;
  pros: string[];
  cons: string[];
  reasons: string[];
  confidence: number;
  evidence: DecisionEvidenceItem[];
  meta: AiOutputMeta;
}

export interface ListingComparisonResult {
  recommendedListingId: string;
  summary: string;
  reasons: string[];
  tradeoffs: string[];
  confidence: number;
  comparedListingIds: string[];
  meta: AiOutputMeta;
}

export interface ShortlistRecommendationResult {
  shortlistIds: string[];
  watchlistIds: string[];
  summary: string;
  reasons: string[];
  confidence: number;
  meta: AiOutputMeta;
}

export interface ViewingChecklistResult {
  summary: string;
  mustVerify: string[];
  niceToVerify: string[];
  riskLevel: RiskLevel;
  meta: AiOutputMeta;
}

export interface DecisionContext {
  listings: NormalizedListing[];
  preferenceInsight?: PreferenceInsight;
  userIntent?: string;
}

export interface DecisionFeatureSnapshot {
  listingId: string;
  score: number;
  scoreBreakdown: ScoreBreakdown;
  pricePerSqm: number;
  riskLevel: RiskLevel;
  evidence: DecisionEvidenceItem[];
}
