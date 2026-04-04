import type { NormalizedListing, RiskLevel } from "@/lib/domain/listings";

const TONES: Record<RiskLevel, string> = {
  low: "var(--good)",
  medium: "var(--avg)",
  high: "var(--risk)",
};

export function riskTone(riskLevel: RiskLevel) {
  return TONES[riskLevel];
}

export function riskHex(riskLevel: RiskLevel) {
  switch (riskLevel) {
    case "low":
      return "0x2BAE66";
    case "medium":
      return "0xE4AE2B";
    case "high":
      return "0xD35C52";
    default:
      return "0x2BAE66";
  }
}

export function spreadCoincidentListings<T extends NormalizedListing>(
  listings: T[],
  zoomLevel: number,
): Array<T & { displayLat: number; displayLng: number }> {
  if (zoomLevel < 15) {
    return listings.map((listing) => ({
      ...listing,
      displayLat: listing.lat,
      displayLng: listing.lng,
    }));
  }

  const grouped = new Map<string, T[]>();

  for (const listing of listings) {
    const key = `${listing.lat.toFixed(5)}:${listing.lng.toFixed(5)}`;
    grouped.set(key, [...(grouped.get(key) ?? []), listing]);
  }

  return Array.from(grouped.values()).flatMap((items) => {
    if (items.length === 1) {
      return items.map((item) => ({
        ...item,
        displayLat: item.lat,
        displayLng: item.lng,
      }));
    }

    return items.map((item, index) => {
      const angle = (Math.PI * 2 * index) / items.length;
      const radius = 0.00006 + Math.min(index, 4) * 0.000012;

      return {
        ...item,
        displayLat: item.lat + Math.sin(angle) * radius,
        displayLng: item.lng + Math.cos(angle) * radius,
      };
    });
  });
}

export function buildFallbackMarkerPositions(listings: NormalizedListing[]) {
  if (!listings.length) {
    return [];
  }

  const latitudes = listings.map((listing) => listing.lat);
  const longitudes = listings.map((listing) => listing.lng);
  const minLat = Math.min(...latitudes);
  const maxLat = Math.max(...latitudes);
  const minLng = Math.min(...longitudes);
  const maxLng = Math.max(...longitudes);

  const occupied: Array<{ left: number; top: number }> = [];

  return listings.map((listing) => {
    let left =
      ((listing.lng - minLng) / Math.max(maxLng - minLng, 0.001)) * 78 + 10;
    let top =
      ((maxLat - listing.lat) / Math.max(maxLat - minLat, 0.001)) * 62 + 14;

    for (let step = 0; step < 8; step += 1) {
      const hasCollision = occupied.some(
        (item) => Math.abs(item.left - left) < 8 && Math.abs(item.top - top) < 6,
      );

      if (!hasCollision) {
        break;
      }

      const angle = (Math.PI / 4) * step;
      left += Math.cos(angle) * 3.4;
      top += Math.sin(angle) * 2.8;
    }

    left = Math.min(92, Math.max(8, left));
    top = Math.min(84, Math.max(12, top));
    occupied.push({ left, top });

    return {
      id: listing.id,
      left,
      top,
    };
  });
}

export function buildStaticMapPoints(
  listings: NormalizedListing[],
  selectedId: string | null,
) {
  const unique = new Map<string, NormalizedListing>();
  const selected = selectedId
    ? listings.find((listing) => listing.id === selectedId) ?? null
    : null;

  if (selected) {
    unique.set(selected.id, selected);
  }

  for (const listing of listings) {
    if (unique.size >= 10) {
      break;
    }

    unique.set(listing.id, listing);
  }

  return Array.from(unique.values()).map((listing) => ({
    lng: Number(listing.lng.toFixed(6)),
    lat: Number(listing.lat.toFixed(6)),
    riskLevel: listing.riskLevel,
    selected: listing.id === selectedId,
  }));
}
