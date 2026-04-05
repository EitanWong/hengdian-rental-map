import type {
  NormalizedListing,
  PreferenceInsight,
  RiskLevel,
  ScoreBreakdown,
} from "@/lib/domain/listings";

export type AiTaskKind =
  | "interpret_listing"
  | "analyze_selected_listing"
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

export interface PortfolioShortlistItem {
  listingId: string;
  fitScore: number;
  verdict: "strong_match" | "good_option" | "watchlist";
  reason: string;
  cautions: string[];
}

export interface PortfolioListingScore {
  listingId: string;
  fitScore: number;
  verdict: "strong_match" | "good_option" | "watchlist";
  reason: string;
  pageSignals: string[];
}

export interface PortfolioRegionInsight {
  region: string;
  summary: string;
  opportunity: string;
  caution: string;
}

export interface PortfolioAnalysisResult {
  summary: string;
  marketSignals: string[];
  selectionStrategy: string[];
  budgetAdvice: string;
  listingScores: PortfolioListingScore[];
  shortlist: PortfolioShortlistItem[];
  regionInsights: PortfolioRegionInsight[];
  riskChecks: string[];
  meta: AiOutputMeta;
}

export interface ListingRoutePlan {
  mode: "walking" | "driving" | "cycling";
  distanceMeters: number;
  durationSeconds: number;
  distanceText: string;
  durationText: string;
}

export interface ListingRouteInsight {
  targetId: string;
  targetName: string;
  targetAddress: string;
  rationale: string;
  walking: ListingRoutePlan | null;
  driving: ListingRoutePlan | null;
  cycling: ListingRoutePlan | null;
}

export interface SelectedListingAnalysisResult {
  title: string;
  summary: string;
  sourceInsight: string;
  locationInsight: string;
  thinkingSteps: string[];
  routeHighlights: string[];
  strengths: string[];
  risks: string[];
  recommendation: string;
  routeContext: ListingRouteInsight[];
  meta: AiOutputMeta;
}

export type SelectedListingAnalysisStage =
  | "page"
  | "geo"
  | "route"
  | "model"
  | "finalize";

export interface SelectedListingAnalysisProgress {
  stage: SelectedListingAnalysisStage;
  progress: number;
  label: string;
  detail: string;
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
