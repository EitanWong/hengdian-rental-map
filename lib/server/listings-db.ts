import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

import type { NormalizedListing } from "@/lib/domain/listings";
import {
  getZoomBasedLimit,
  type ListingsQuery,
  type ListingsRepository,
} from "@/lib/server/listings-repository";

export const GENERATED_LISTINGS_DB_PATH = path.join(
  process.cwd(),
  "data/generated/listings.db",
);

type ListingRow = {
  id: string;
  title: string;
  price: number;
  area: number;
  region: string;
  address: string;
  lat: number;
  lng: number;
  floor_json: string;
  orientation: string;
  is_elevator: number;
  decoration: string;
  payment_terms: string;
  score: number;
  tags_json: string;
  ai_summary: string;
  pros_json: string;
  cons_json: string;
  risk_level: NormalizedListing["riskLevel"];
  score_breakdown_json: string;
  room_type: string;
  community: string;
  source_url: string;
  price_per_sqm: number;
  contact_name: string | null;
  location_source: NormalizedListing["locationSource"];
  resolved_address: string | null;
  nearby_poi: string | null;
};

function parseRow(row: ListingRow): NormalizedListing {
  return {
    id: row.id,
    title: row.title,
    price: row.price,
    area: row.area,
    region: row.region,
    address: row.address,
    lat: row.lat,
    lng: row.lng,
    floor: JSON.parse(row.floor_json),
    orientation: row.orientation,
    isElevator: Boolean(row.is_elevator),
    decoration: row.decoration,
    paymentTerms: row.payment_terms,
    score: row.score,
    tags: JSON.parse(row.tags_json),
    aiSummary: row.ai_summary,
    pros: JSON.parse(row.pros_json),
    cons: JSON.parse(row.cons_json),
    riskLevel: row.risk_level,
    scoreBreakdown: JSON.parse(row.score_breakdown_json),
    roomType: row.room_type,
    community: row.community,
    sourceUrl: row.source_url,
    pricePerSqm: row.price_per_sqm,
    contactName: row.contact_name ?? undefined,
    locationSource: row.location_source,
    resolvedAddress: row.resolved_address ?? undefined,
    nearbyPoi: row.nearby_poi ?? undefined,
  };
}

export function hasListingsDatabase() {
  return fs.existsSync(GENERATED_LISTINGS_DB_PATH);
}

export function createSqliteListingsRepository(
  dbPath = GENERATED_LISTINGS_DB_PATH,
): ListingsRepository {
  return {
    async queryListings(query?: ListingsQuery) {
      const db = new DatabaseSync(dbPath, {
        readOnly: true,
      });

      try {
        const ids = query?.ids?.filter(Boolean);
        const clauses: string[] = [];
        const params: Array<number | string> = [];

        if (ids?.length) {
          clauses.push(`id IN (${ids.map(() => "?").join(", ")})`);
          params.push(...ids);
        }

        if (query?.q?.trim()) {
          clauses.push("(title LIKE ? OR address LIKE ? OR community LIKE ? OR room_type LIKE ?)");
          const term = `%${query.q.trim()}%`;
          params.push(term, term, term, term);
        }

        if (query?.region) {
          clauses.push("region = ?");
          params.push(query.region);
        }

        if (
          typeof query?.minPrice === "number" &&
          Number.isFinite(query.minPrice)
        ) {
          clauses.push("price >= ?");
          params.push(query.minPrice);
        }

        if (
          typeof query?.maxPrice === "number" &&
          Number.isFinite(query.maxPrice)
        ) {
          clauses.push("price <= ?");
          params.push(query.maxPrice);
        }

        if (query?.bounds) {
          clauses.push("lng BETWEEN ? AND ?");
          clauses.push("lat BETWEEN ? AND ?");
          params.push(
            query.bounds.minLng,
            query.bounds.maxLng,
            query.bounds.minLat,
            query.bounds.maxLat,
          );
        }

        const whereClause = clauses.length
          ? `WHERE ${clauses.join(" AND ")}`
          : "";
        const limit = getZoomBasedLimit(query);
        const limitClause =
          typeof limit === "number" ? `LIMIT ${Math.max(1, Math.floor(limit))}` : "";
        const statement = db.prepare(
          `
            SELECT
              id,
              title,
              price,
              area,
              region,
              address,
              lat,
              lng,
              floor_json,
              orientation,
              is_elevator,
              decoration,
              payment_terms,
              score,
              tags_json,
              ai_summary,
              pros_json,
              cons_json,
              risk_level,
              score_breakdown_json,
              room_type,
              community,
              source_url,
              price_per_sqm,
              contact_name,
              location_source,
              resolved_address,
              nearby_poi
            FROM listings
            ${whereClause}
            ORDER BY score DESC, price ASC
            ${limitClause}
          `,
        );

        const rows = statement.all(...params) as ListingRow[];
        return rows.map(parseRow);
      } finally {
        db.close();
      }
    },
  };
}
