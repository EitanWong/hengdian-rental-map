import fs from "node:fs/promises";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

import { parse } from "csv-parse/sync";

import {
  type GeocodeRecord,
  type NormalizedListing,
  type RawCsvListing,
} from "@/lib/domain/listings";
import {
  buildGeocodeQuery,
  createListingId,
  createLocationKey,
  detectPricingRisk,
  normalizeAddress,
  normalizeBooleanElevator,
  normalizeDecoration,
  normalizeOrientation,
  normalizePaymentTerms,
  normalizeRegion,
  parseFloorInfo,
  parseNumber,
} from "@/lib/domain/normalization";
import { buildListingTags, scoreListing } from "@/lib/domain/scoring";
import { generateAiInterpretation } from "@/lib/services/ai";
import { geocodeAddress } from "@/lib/services/geocoding";

interface IngestPaths {
  sourceCsvPath: string;
  outputPath: string;
  dbPath: string;
  geocodeCachePath: string;
  overridePath: string;
}

interface IngestSummary {
  sourceCsvPath: string;
  listingCount: number;
  uniqueLocationCount: number;
  duplicateListingCount: number;
  generatedJsonPath: string;
  generatedDbPath: string;
  startedAt: string;
  completedAt: string;
}

async function readJsonFile<T>(filePath: string, fallback: T) {
  try {
    const raw = await fs.readFile(filePath, "utf8");
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function sortListings(listings: NormalizedListing[]) {
  return listings.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.price - b.price;
  });
}

function buildStableUniqueId(
  rawId: string,
  duplicateTracker: Map<string, number>,
) {
  const seen = duplicateTracker.get(rawId) ?? 0;
  duplicateTracker.set(rawId, seen + 1);

  if (seen === 0) {
    return rawId;
  }

  return `${rawId}-${seen + 1}`;
}

function writeListingsDatabase(
  dbPath: string,
  listings: NormalizedListing[],
  geocodeCache: Record<string, GeocodeRecord>,
  summary: IngestSummary,
) {
  const db = new DatabaseSync(dbPath);

  try {
    db.exec(`
      DROP TABLE IF EXISTS ingest_runs;
      DROP TABLE IF EXISTS geocode_cache;
      DROP TABLE IF EXISTS listings;
      CREATE TABLE listings (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        price REAL NOT NULL,
        area REAL NOT NULL,
        region TEXT NOT NULL,
        address TEXT NOT NULL,
        lat REAL NOT NULL,
        lng REAL NOT NULL,
        floor_json TEXT NOT NULL,
        orientation TEXT NOT NULL,
        is_elevator INTEGER NOT NULL,
        decoration TEXT NOT NULL,
        payment_terms TEXT NOT NULL,
        score INTEGER NOT NULL,
        tags_json TEXT NOT NULL,
        ai_summary TEXT NOT NULL,
        pros_json TEXT NOT NULL,
        cons_json TEXT NOT NULL,
        risk_level TEXT NOT NULL,
        score_breakdown_json TEXT NOT NULL,
        room_type TEXT NOT NULL,
        community TEXT NOT NULL,
        source_url TEXT NOT NULL,
        price_per_sqm REAL NOT NULL,
        contact_name TEXT,
        location_source TEXT NOT NULL,
        resolved_address TEXT,
        nearby_poi TEXT
      );
      CREATE TABLE geocode_cache (
        cache_key TEXT PRIMARY KEY,
        lat REAL NOT NULL,
        lng REAL NOT NULL,
        source TEXT NOT NULL,
        query TEXT NOT NULL,
        formatted_address TEXT NOT NULL,
        adcode TEXT,
        district TEXT,
        township TEXT,
        street TEXT,
        nearby_poi TEXT,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE ingest_runs (
        run_id TEXT PRIMARY KEY,
        source_csv_path TEXT NOT NULL,
        listing_count INTEGER NOT NULL,
        unique_location_count INTEGER NOT NULL,
        duplicate_listing_count INTEGER NOT NULL,
        generated_json_path TEXT NOT NULL,
        generated_db_path TEXT NOT NULL,
        started_at TEXT NOT NULL,
        completed_at TEXT NOT NULL
      );
      CREATE INDEX idx_listings_score ON listings(score DESC);
      CREATE INDEX idx_listings_region ON listings(region);
      CREATE INDEX idx_listings_price ON listings(price);
      CREATE INDEX idx_listings_lat_lng ON listings(lat, lng);
    `);

    const insert = db.prepare(`
      INSERT INTO listings (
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
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const insertGeocode = db.prepare(`
      INSERT INTO geocode_cache (
        cache_key,
        lat,
        lng,
        source,
        query,
        formatted_address,
        adcode,
        district,
        township,
        street,
        nearby_poi,
        updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const insertRun = db.prepare(`
      INSERT INTO ingest_runs (
        run_id,
        source_csv_path,
        listing_count,
        unique_location_count,
        duplicate_listing_count,
        generated_json_path,
        generated_db_path,
        started_at,
        completed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const listing of listings) {
      insert.run(
        listing.id,
        listing.title,
        listing.price,
        listing.area,
        listing.region,
        listing.address,
        listing.lat,
        listing.lng,
        JSON.stringify(listing.floor),
        listing.orientation,
        listing.isElevator ? 1 : 0,
        listing.decoration,
        listing.paymentTerms,
        listing.score,
        JSON.stringify(listing.tags),
        listing.aiSummary,
        JSON.stringify(listing.pros),
        JSON.stringify(listing.cons),
        listing.riskLevel,
        JSON.stringify(listing.scoreBreakdown),
        listing.roomType,
        listing.community,
        listing.sourceUrl,
        listing.pricePerSqm,
        listing.contactName ?? null,
        listing.locationSource,
        listing.resolvedAddress ?? null,
        listing.nearbyPoi ?? null,
      );
    }

    const updatedAt = summary.completedAt;
    for (const [cacheKey, record] of Object.entries(geocodeCache)) {
      insertGeocode.run(
        cacheKey,
        record.lat,
        record.lng,
        record.source,
        record.query,
        record.formattedAddress,
        record.adcode ?? null,
        record.district ?? null,
        record.township ?? null,
        record.street ?? null,
        record.nearbyPoi ?? null,
        updatedAt,
      );
    }

    insertRun.run(
      `${summary.completedAt}:${summary.listingCount}`,
      summary.sourceCsvPath,
      summary.listingCount,
      summary.uniqueLocationCount,
      summary.duplicateListingCount,
      summary.generatedJsonPath,
      summary.generatedDbPath,
      summary.startedAt,
      summary.completedAt,
    );
  } finally {
    db.close();
  }
}

export async function runIngest(paths: IngestPaths) {
  const startedAt = new Date().toISOString();
  const rawCsv = await fs.readFile(paths.sourceCsvPath, "utf8");
  const rows = parse(rawCsv, {
    bom: true,
    columns: true,
    relax_column_count: true,
    skip_empty_lines: true,
  }) as RawCsvListing[];

  const geocodeCache = await readJsonFile<Record<string, GeocodeRecord>>(
    paths.geocodeCachePath,
    {},
  );
  const geocodeOverrides = await readJsonFile<Record<string, GeocodeRecord>>(
    paths.overridePath,
    {},
  );

  const coordinates = new Map<string, GeocodeRecord>();

  for (const row of rows) {
    const region = normalizeRegion(row.region);
    const locationKey = createLocationKey({
      community: row.community.trim(),
      address: normalizeAddress(row.address),
      region,
    });

    if (!coordinates.has(locationKey)) {
      const query = buildGeocodeQuery({
        community: row.community,
        address: row.address,
        region,
      });
      const geocode = await geocodeAddress({
        cacheKey: locationKey,
        query,
        region,
        override: geocodeOverrides[locationKey],
        cached: geocodeCache[locationKey],
      });

      coordinates.set(locationKey, geocode);
      geocodeCache[locationKey] = geocode;
    }
  }

  const listings: NormalizedListing[] = [];
  const duplicateTracker = new Map<string, number>();
  let duplicateListingCount = 0;

  for (const row of rows) {
    const rawId = createListingId(row);
    const seen = duplicateTracker.get(rawId) ?? 0;
    if (seen > 0) {
      duplicateListingCount += 1;
    }
    const id = buildStableUniqueId(rawId, duplicateTracker);
    const price = parseNumber(row.price_monthly);
    const area = parseNumber(row.area_sqm);
    const region = normalizeRegion(row.region);
    const address = normalizeAddress(row.address);
    const floor = parseFloorInfo(row.floor_info);
    const decoration = normalizeDecoration(row.decoration);
    const paymentTerms = normalizePaymentTerms(row.payment_terms);
    const orientation = normalizeOrientation(row.orientation);
    const locationKey = createLocationKey({
      community: row.community,
      address,
      region,
    });
    const geocode = coordinates.get(locationKey);

    if (!geocode) {
      continue;
    }

    const baseListing = {
      id,
      title: row.title.trim(),
      price,
      area,
      region,
      address,
      lat: geocode.lat,
      lng: geocode.lng,
      floor,
      orientation,
      isElevator: normalizeBooleanElevator(row.is_elevator),
      decoration,
      paymentTerms,
      roomType: row.room_type.trim() || "户型待确认",
      community: row.community.trim() || "小区待确认",
      sourceUrl: row.url.trim(),
      pricePerSqm: Number((price / Math.max(area, 1)).toFixed(1)),
      contactName: row.contact_name?.trim() || undefined,
      locationSource: geocode.source,
      resolvedAddress: geocode.formattedAddress || undefined,
      nearbyPoi: geocode.nearbyPoi || undefined,
    };
    const { breakdown, riskLevel } = scoreListing(baseListing);
    const score = breakdown.final;
    const listingWithScore: NormalizedListing = {
      ...baseListing,
      score,
      riskLevel,
      scoreBreakdown: breakdown,
      tags: [],
      aiSummary: "",
      pros: [],
      cons: [],
    };

    listingWithScore.tags = buildListingTags(listingWithScore);

    if (detectPricingRisk(price, area).suspiciousHigh) {
      listingWithScore.tags = Array.from(
        new Set([...listingWithScore.tags, "价格离谱"]),
      ).slice(0, 4);
    }

    const interpretation = await generateAiInterpretation(listingWithScore);
    listingWithScore.aiSummary = interpretation.summary;
    listingWithScore.pros = interpretation.pros;
    listingWithScore.cons = interpretation.cons;

    listings.push(listingWithScore);
  }

  await fs.mkdir(path.dirname(paths.outputPath), { recursive: true });
  const sortedListings = sortListings(listings);
  await fs.writeFile(
    paths.outputPath,
    `${JSON.stringify(sortedListings, null, 2)}\n`,
    "utf8",
  );
  await fs.writeFile(
    paths.geocodeCachePath,
    `${JSON.stringify(geocodeCache, null, 2)}\n`,
    "utf8",
  );
  const completedAt = new Date().toISOString();
  writeListingsDatabase(paths.dbPath, sortedListings, geocodeCache, {
    sourceCsvPath: paths.sourceCsvPath,
    listingCount: sortedListings.length,
    uniqueLocationCount: Object.keys(geocodeCache).length,
    duplicateListingCount,
    generatedJsonPath: paths.outputPath,
    generatedDbPath: paths.dbPath,
    startedAt,
    completedAt,
  });

  return sortedListings;
}
