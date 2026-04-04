import type { NormalizedListing } from "@/lib/domain/listings";
import type { HeatmapMetricValue } from "@/components/map-panel";

type HeatmapAggregateRow = {
  lng: number;
  lat: number;
  count: number;
  totalPrice: number;
  totalArea: number;
  totalScore: number;
};

type HeatmapRequest = {
  requestId: number;
  listings: NormalizedListing[];
  bucketPrecision: number;
  metric: HeatmapMetricValue;
};

type HeatmapResponse = {
  requestId: number;
  dataset: Array<{ lng: number; lat: number; count: number }>;
};

function clamp01(value: number) {
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

function aggregateHeatmapRows(listings: NormalizedListing[], bucketPrecision: number) {
  const aggregated = new Map<string, HeatmapAggregateRow>();

  for (const listing of listings) {
    const key = `${listing.lng.toFixed(bucketPrecision)}:${listing.lat.toFixed(bucketPrecision)}`;
    const current = aggregated.get(key) ?? {
      lng: listing.lng,
      lat: listing.lat,
      count: 0,
      totalPrice: 0,
      totalArea: 0,
      totalScore: 0,
    };
    current.count += 1;
    current.totalPrice += listing.price;
    current.totalArea += listing.area;
    current.totalScore += listing.score;
    aggregated.set(key, current);
  }

  return Array.from(aggregated.values());
}

function getMetricValue(metric: HeatmapMetricValue, item: HeatmapAggregateRow) {
  switch (metric) {
    case "area":
      return item.totalArea / Math.max(item.count, 1);
    case "count":
      return item.count;
    case "score":
      return item.totalScore / Math.max(item.count, 1);
    case "price":
    default:
      return item.totalPrice / Math.max(item.count, 1);
  }
}

function getMinMax(values: number[]) {
  if (!values.length) {
    return { min: 0, max: 1 };
  }

  const sorted = [...values].sort((left, right) => left - right);
  const percentileIndex = Math.max(0, Math.floor(sorted.length * 0.92) - 1);
  return {
    min: Math.min(sorted[0] ?? 0, 0),
    max: Math.max(sorted[percentileIndex] ?? 1, 1),
  };
}

self.onmessage = (event: MessageEvent<HeatmapRequest>) => {
  const { requestId, listings, bucketPrecision, metric } = event.data;
  const rows = aggregateHeatmapRows(listings, bucketPrecision);

  if (!rows.length) {
    const payload: HeatmapResponse = { requestId, dataset: [] };
    self.postMessage(payload);
    return;
  }

  const values = rows.map((item) => getMetricValue(metric, item));
  const { min, max } = getMinMax(values);
  const dataset = rows.map((item) => {
    const rawValue = getMetricValue(metric, item);
    const normalized = max <= min ? 0.36 : clamp01((rawValue - min) / Math.max(max - min, 1));

    return {
      lng: item.lng,
      lat: item.lat,
      count: Math.round(14 + normalized * normalized * 86),
    };
  });

  const payload: HeatmapResponse = { requestId, dataset };
  self.postMessage(payload);
};

export {};
