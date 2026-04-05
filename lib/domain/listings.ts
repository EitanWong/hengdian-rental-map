export type RiskLevel = "low" | "medium" | "high";
export type RecommendationMode = "all" | "best";
export type SheetState = "collapsed" | "mid" | "expanded";
export type BudgetPreset = "value" | "balanced" | "comfort" | null;
export type ListingReaction = "like" | "dislike" | "maybe";
export type FloorBand = "basement" | "low" | "mid" | "high" | "unknown";
export type AreaBand = "compact" | "balanced" | "spacious";
export type DecorationTier = "luxury" | "refined" | "simple" | "unknown";
export type GeoSource = "manual" | "cache" | "amap" | "synthetic";

export interface FloorInfo {
  raw: string;
  label: string;
  band: FloorBand;
  level: number | null;
  totalFloors: number | null;
}

export interface ScoreBreakdown {
  base: number;
  price: number;
  pricePerSqm: number;
  area: number;
  elevator: number;
  floor: number;
  decoration: number;
  orientation: number;
  paymentTerms: number;
  risk: number;
  notes: string[];
  final: number;
}

export interface NormalizedListing {
  id: string;
  title: string;
  price: number;
  area: number;
  region: string;
  address: string;
  lat: number;
  lng: number;
  floor: FloorInfo;
  orientation: string;
  isElevator: boolean;
  decoration: string;
  paymentTerms: string;
  score: number;
  tags: string[];
  aiSummary: string;
  pros: string[];
  cons: string[];
  riskLevel: RiskLevel;
  scoreBreakdown: ScoreBreakdown;
  roomType: string;
  community: string;
  sourceUrl: string;
  pricePerSqm: number;
  aiFitScore?: number;
  contactName?: string;
  locationSource: GeoSource;
  resolvedAddress?: string;
  nearbyPoi?: string;
}

export interface PreferenceWeights {
  budgetBand: Record<Exclude<BudgetPreset, null>, number>;
  elevator: { has: number; no: number };
  floorBand: Record<FloorBand, number>;
  areaBand: Record<AreaBand, number>;
  decoration: Record<DecorationTier, number>;
  riskTolerance: Record<RiskLevel, number>;
  interactions: number;
}

export interface PreferenceInsight {
  prefer: string[];
  avoid: string[];
  confidence: number;
}

export interface GeocodeRecord {
  lat: number;
  lng: number;
  source: GeoSource;
  query: string;
  formattedAddress: string;
  adcode?: string;
  district?: string;
  township?: string;
  street?: string;
  nearbyPoi?: string;
}

export interface RawCsvListing {
  title: string;
  url: string;
  price_monthly: string;
  community: string;
  region: string;
  address: string;
  room_type: string;
  area_sqm: string;
  floor_info: string;
  rent_type: string;
  orientation: string;
  is_elevator: string;
  decoration: string;
  payment_terms: string;
  contact_name?: string;
  contact_role?: string;
}
