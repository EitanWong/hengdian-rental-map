import fs from "node:fs/promises";
import path from "node:path";

import type { NormalizedListing } from "@/lib/domain/listings";
import {
  createSqliteListingsRepository,
  hasListingsDatabase,
} from "@/lib/server/listings-db";
import {
  createSupabaseListingsRepository,
  hasSupabaseRepositoryConfig,
} from "@/lib/server/listings-supabase";
import {
  applyListingsQuery,
  type ListingsQuery,
  type ListingsRepository,
} from "@/lib/server/listings-repository";

const GENERATED_LISTINGS_PATH = path.join(
  process.cwd(),
  "data/generated/listings.json",
);
const QUERY_CACHE_TTL_MS = 60_000;
const DATASET_CACHE_TTL_MS = 5 * 60_000;
const queryCache = new Map<string, { expiresAt: number; payload: NormalizedListing[] }>();
const queryInflightCache = new Map<string, Promise<NormalizedListing[]>>();
let datasetCache:
  | { expiresAt: number; payload: NormalizedListing[] }
  | null = null;
let datasetInflightPromise: Promise<NormalizedListing[]> | null = null;

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(",")}]`;
  }

  if (value && typeof value === "object") {
    return `{${Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, nested]) => `${JSON.stringify(key)}:${stableStringify(nested)}`)
      .join(",")}}`;
  }

  return JSON.stringify(value);
}

function buildQueryCacheKey(options?: Parameters<typeof getListings>[0]) {
  return stableStringify(options ?? {});
}

function readQueryCache(key: string) {
  const cached = queryCache.get(key);

  if (!cached || cached.expiresAt < Date.now()) {
    if (cached) {
      queryCache.delete(key);
    }
    return null;
  }

  return cached.payload;
}

function writeQueryCache(key: string, payload: NormalizedListing[]) {
  queryCache.set(key, {
    expiresAt: Date.now() + QUERY_CACHE_TTL_MS,
    payload,
  });

  if (queryCache.size > 80) {
    const oldestKey = queryCache.keys().next().value;
    if (oldestKey) {
      queryCache.delete(oldestKey);
    }
  }
}

async function readJsonListings() {
  if (datasetCache && datasetCache.expiresAt >= Date.now()) {
    return datasetCache.payload;
  }

  if (datasetInflightPromise) {
    return datasetInflightPromise;
  }

  datasetInflightPromise = fs
    .readFile(GENERATED_LISTINGS_PATH, "utf8")
    .then((raw) => {
      const payload = JSON.parse(raw) as NormalizedListing[];
      datasetCache = {
        expiresAt: Date.now() + DATASET_CACHE_TTL_MS,
        payload,
      };

      return payload;
    })
    .finally(() => {
      datasetInflightPromise = null;
    });

  return datasetInflightPromise;
}

export async function getListings(options?: {
  ids?: string[];
  mode?: "all" | "best";
  q?: string;
  region?: string;
  minPrice?: number;
  maxPrice?: number;
  bounds?: {
    minLng: number;
    minLat: number;
    maxLng: number;
    maxLat: number;
  };
  zoom?: number;
  limit?: number;
}): Promise<NormalizedListing[]> {
  try {
    const queryKey = buildQueryCacheKey(options);
    const cachedPayload = readQueryCache(queryKey);
    if (cachedPayload) {
      return cachedPayload;
    }

    const inflightPayload = queryInflightCache.get(queryKey);
    if (inflightPayload) {
      return inflightPayload;
    }

    const requestPromise = (async () => {
      let payload: NormalizedListing[];

      if (hasSupabaseRepositoryConfig()) {
        const repository = createSupabaseListingsRepository();
        payload = await repository.queryListings(options);
        writeQueryCache(queryKey, payload);
        return payload;
      }

      if (hasListingsDatabase()) {
        const repository = createSqliteListingsRepository();
        payload = await repository.queryListings(options);
        writeQueryCache(queryKey, payload);
        return payload;
      }

      const listings = await readJsonListings();
      const fallbackRepository: ListingsRepository = {
        async queryListings(query?: ListingsQuery) {
          return applyListingsQuery(listings, query);
        },
      };

      payload = await fallbackRepository.queryListings(options);
      writeQueryCache(queryKey, payload);
      return payload;
    })();

    queryInflightCache.set(queryKey, requestPromise);
    return await requestPromise;
  } catch (error) {
    console.error("Generated listings dataset missing or unreadable", error);
    return [];
  } finally {
    queryInflightCache.delete(buildQueryCacheKey(options));
  }
}
