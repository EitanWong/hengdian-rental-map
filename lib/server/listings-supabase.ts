import { createClient } from "@supabase/supabase-js";

import type { NormalizedListing } from "@/lib/domain/listings";
import {
  getZoomBasedLimit,
  type ListingsQuery,
  type ListingsRepository,
} from "@/lib/server/listings-repository";

type ListingRecord = {
  id: string;
  title: string;
  price: number;
  area: number;
  region: string;
  address: string;
  lat: number;
  lng: number;
  floor_json: NormalizedListing["floor"];
  orientation: string;
  is_elevator: boolean;
  decoration: string;
  payment_terms: string;
  score: number;
  tags_json: string[];
  ai_summary: string;
  pros_json: string[];
  cons_json: string[];
  risk_level: NormalizedListing["riskLevel"];
  score_breakdown_json: NormalizedListing["scoreBreakdown"];
  room_type: string;
  community: string;
  source_url: string;
  price_per_sqm: number;
  contact_name: string | null;
  location_source: NormalizedListing["locationSource"];
  resolved_address: string | null;
  nearby_poi: string | null;
};

function mapRecord(record: ListingRecord): NormalizedListing {
  return {
    id: record.id,
    title: record.title,
    price: record.price,
    area: record.area,
    region: record.region,
    address: record.address,
    lat: record.lat,
    lng: record.lng,
    floor: record.floor_json,
    orientation: record.orientation,
    isElevator: record.is_elevator,
    decoration: record.decoration,
    paymentTerms: record.payment_terms,
    score: record.score,
    tags: record.tags_json,
    aiSummary: record.ai_summary,
    pros: record.pros_json,
    cons: record.cons_json,
    riskLevel: record.risk_level,
    scoreBreakdown: record.score_breakdown_json,
    roomType: record.room_type,
    community: record.community,
    sourceUrl: record.source_url,
    pricePerSqm: record.price_per_sqm,
    contactName: record.contact_name ?? undefined,
    locationSource: record.location_source,
    resolvedAddress: record.resolved_address ?? undefined,
    nearbyPoi: record.nearby_poi ?? undefined,
  };
}

export function hasSupabaseRepositoryConfig() {
  return Boolean(
    process.env.SUPABASE_URL &&
      process.env.SUPABASE_SERVICE_ROLE_KEY &&
      process.env.SUPABASE_LISTINGS_TABLE,
  );
}

export function createSupabaseListingsRepository(): ListingsRepository {
  const url = process.env.SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const table = process.env.SUPABASE_LISTINGS_TABLE ?? "listings";

  if (!url || !serviceRoleKey) {
    throw new Error("Supabase repository requires SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.");
  }

  const supabase = createClient(url, serviceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });

  return {
    async queryListings(query?: ListingsQuery) {
      let builder = supabase
        .from(table)
        .select(
          [
            "id",
            "title",
            "price",
            "area",
            "region",
            "address",
            "lat",
            "lng",
            "floor_json",
            "orientation",
            "is_elevator",
            "decoration",
            "payment_terms",
            "score",
            "tags_json",
            "ai_summary",
            "pros_json",
            "cons_json",
            "risk_level",
            "score_breakdown_json",
            "room_type",
            "community",
            "source_url",
            "price_per_sqm",
            "contact_name",
            "location_source",
            "resolved_address",
            "nearby_poi",
          ].join(","),
        )
        .order("score", { ascending: false })
        .order("price", { ascending: true });

      if (query?.ids?.length) {
        builder = builder.in("id", query.ids);
      }
      if (query?.q?.trim()) {
        const term = query.q.trim();
        builder = builder.or(
          [
            `title.ilike.%${term}%`,
            `address.ilike.%${term}%`,
            `community.ilike.%${term}%`,
            `room_type.ilike.%${term}%`,
          ].join(","),
        );
      }
      if (query?.region) {
        builder = builder.eq("region", query.region);
      }
      if (typeof query?.minPrice === "number") {
        builder = builder.gte("price", query.minPrice);
      }
      if (typeof query?.maxPrice === "number") {
        builder = builder.lte("price", query.maxPrice);
      }
      if (query?.bounds) {
        builder = builder
          .gte("lng", query.bounds.minLng)
          .lte("lng", query.bounds.maxLng)
          .gte("lat", query.bounds.minLat)
          .lte("lat", query.bounds.maxLat);
      }

      const limit = getZoomBasedLimit(query);
      if (typeof limit === "number") {
        builder = builder.limit(limit);
      }

      const { data, error } = await builder;

      if (error) {
        throw error;
      }

      const records = (data ?? []) as unknown as ListingRecord[];
      return records.map((record) => mapRecord(record));
    },
  };
}
