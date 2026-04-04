import type { NormalizedListing, RecommendationMode } from "@/lib/domain/listings";

export interface ListingBounds {
  minLng: number;
  minLat: number;
  maxLng: number;
  maxLat: number;
}

export interface ListingsQuery {
  ids?: string[];
  mode?: RecommendationMode;
  q?: string;
  region?: string;
  minPrice?: number;
  maxPrice?: number;
  bounds?: ListingBounds;
  zoom?: number;
  limit?: number;
}

export function getZoomBasedLimit(query?: ListingsQuery) {
  const explicitLimit = query?.limit;

  if (typeof explicitLimit === "number") {
    return explicitLimit;
  }

  if (query?.mode === "best") {
    return 5;
  }

  if (typeof query?.zoom !== "number" || !Number.isFinite(query.zoom)) {
    return undefined;
  }

  if (query.zoom < 13) return 60;
  if (query.zoom < 15.2) return 120;
  if (query.zoom < 16.5) return 180;
  return 260;
}

export interface ListingsRepository {
  queryListings(query?: ListingsQuery): Promise<NormalizedListing[]>;
}

export function applyListingsQuery(
  listings: NormalizedListing[],
  query?: ListingsQuery,
) {
  const ids = query?.ids?.filter(Boolean);
  const mode = query?.mode ?? "all";
  const q = query?.q?.trim().toLowerCase();
  const filtered = listings.filter((listing) => {
    if (ids?.length && !ids.includes(listing.id)) return false;
    if (
      q &&
      ![
        listing.title,
        listing.address,
        listing.community,
        listing.roomType,
      ]
        .join(" ")
        .toLowerCase()
        .includes(q)
    ) {
      return false;
    }
    if (query?.region && listing.region !== query.region) return false;
    if (
      typeof query?.minPrice === "number" &&
      Number.isFinite(query.minPrice) &&
      listing.price < query.minPrice
    ) {
      return false;
    }
    if (
      typeof query?.maxPrice === "number" &&
      Number.isFinite(query.maxPrice) &&
      listing.price > query.maxPrice
    ) {
      return false;
    }
    if (query?.bounds) {
      const { minLng, minLat, maxLng, maxLat } = query.bounds;

      if (
        listing.lng < minLng ||
        listing.lng > maxLng ||
        listing.lat < minLat ||
        listing.lat > maxLat
      ) {
        return false;
      }
    }

    return true;
  });

  const sorted = [...filtered].sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.price - b.price;
  });

  const limit = getZoomBasedLimit({ ...query, mode });
  return typeof limit === "number" ? sorted.slice(0, limit) : sorted;
}
