import crypto from "node:crypto";

import type { GeocodeRecord } from "@/lib/domain/listings";

const REGION_CENTERS: Record<string, { lat: number; lng: number }> = {
  新时代: { lat: 29.1608, lng: 120.3253 },
  明清宫苑: { lat: 29.1641, lng: 120.3302 },
  横店镇: { lat: 29.1595, lng: 120.3216 },
  公寓住宅: { lat: 29.1586, lng: 120.3232 },
  位置待确认: { lat: 29.1595, lng: 120.3216 },
};

type AMapGeoResponse = {
  status?: string;
  geocodes?: Array<{
    location?: string;
    formatted_address?: string;
    adcode?: string;
    district?: string;
    township?: string;
  }>;
};

type AMapRegeoResponse = {
  status?: string;
  regeocode?: {
    formatted_address?: string;
    addressComponent?: {
      adcode?: string;
      district?: string;
      township?: string;
      streetNumber?: {
        street?: string;
      };
    };
    pois?: Array<{
      name?: string;
    }>;
  };
};

function hashToOffset(key: string) {
  const digest = crypto.createHash("md5").update(key).digest();
  const latOffset = ((digest[0] / 255) * 2 - 1) * 0.008;
  const lngOffset = ((digest[1] / 255) * 2 - 1) * 0.01;

  return { latOffset, lngOffset };
}

function getServerKey() {
  return process.env.AMAP_SERVER_KEY?.trim();
}

async function requestGeo(address: string, key: string) {
  const url = new URL("https://restapi.amap.com/v3/geocode/geo");
  url.searchParams.set("key", key);
  url.searchParams.set("address", address);
  url.searchParams.set("city", "东阳市");
  url.searchParams.set("output", "JSON");

  const response = await fetch(url, {
    headers: { Accept: "application/json" },
  });

  if (!response.ok) {
    throw new Error(`AMap geo failed: ${response.status}`);
  }

  return (await response.json()) as AMapGeoResponse;
}

async function requestRegeo(lat: number, lng: number, key: string) {
  const url = new URL("https://restapi.amap.com/v3/geocode/regeo");
  url.searchParams.set("key", key);
  url.searchParams.set("location", `${lng},${lat}`);
  url.searchParams.set("extensions", "all");
  url.searchParams.set("radius", "300");
  url.searchParams.set("roadlevel", "0");
  url.searchParams.set("output", "JSON");

  const response = await fetch(url, {
    headers: { Accept: "application/json" },
  });

  if (!response.ok) {
    throw new Error(`AMap regeo failed: ${response.status}`);
  }

  return (await response.json()) as AMapRegeoResponse;
}

function createSyntheticRecord(input: {
  cacheKey: string;
  query: string;
  region: string;
}): GeocodeRecord {
  const base = REGION_CENTERS[input.region] ?? REGION_CENTERS["位置待确认"];
  const { latOffset, lngOffset } = hashToOffset(input.cacheKey);

  return {
    lat: Number((base.lat + latOffset).toFixed(6)),
    lng: Number((base.lng + lngOffset).toFixed(6)),
    query: input.query,
    source: "synthetic",
    formattedAddress: `${input.query} (approximate)`,
  };
}

function shouldUseCachedRecord(cached: GeocodeRecord | undefined, serverKey: string | undefined) {
  if (!cached) {
    return false;
  }

  if (cached.source === "manual") {
    return true;
  }

  if (cached.source === "synthetic" && serverKey) {
    return false;
  }

  return true;
}

export async function geocodeAddress(input: {
  cacheKey: string;
  query: string;
  region: string;
  override?: GeocodeRecord;
  cached?: GeocodeRecord;
}): Promise<GeocodeRecord> {
  const serverKey = getServerKey();

  if (input.override) {
    return { ...input.override, source: "manual" };
  }

  if (shouldUseCachedRecord(input.cached, serverKey)) {
    return {
      ...input.cached!,
      source: input.cached!.source === "manual" ? "manual" : "cache",
    };
  }

  if (serverKey) {
    try {
      const geo = await requestGeo(input.query, serverKey);
      const firstHit = geo.geocodes?.[0];
      const location = firstHit?.location;

      if (location) {
        const [lng, lat] = location.split(",").map(Number);

        if (Number.isFinite(lat) && Number.isFinite(lng)) {
          let regeo: AMapRegeoResponse["regeocode"] | undefined;

          try {
            regeo = (await requestRegeo(lat, lng, serverKey)).regeocode;
          } catch {
            regeo = undefined;
          }

          return {
            lat,
            lng,
            query: input.query,
            source: "amap",
            formattedAddress:
              regeo?.formatted_address ?? firstHit.formatted_address ?? input.query,
            adcode:
              regeo?.addressComponent?.adcode ?? firstHit.adcode ?? undefined,
            district:
              regeo?.addressComponent?.district ?? firstHit.district ?? undefined,
            township:
              regeo?.addressComponent?.township ?? firstHit.township ?? undefined,
            street: regeo?.addressComponent?.streetNumber?.street ?? undefined,
            nearbyPoi: regeo?.pois?.[0]?.name ?? undefined,
          };
        }
      }
    } catch {
      // Fall through to deterministic synthetic coordinates for local development.
    }
  }

  return createSyntheticRecord(input);
}
