"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AMapMap } from "@amap/amap-jsapi-loader";

import { riskTone, spreadCoincidentListings } from "@/lib/domain/display";
import type { NormalizedListing } from "@/lib/domain/listings";

function getListingFitScore(listing: NormalizedListing) {
  return listing.aiFitScore ?? listing.score;
}

const AMAP_ZOOM_DEFAULT = 13.5;
const CLUSTER_ZOOM_THRESHOLD = 13.2;
const SELECTED_Z_INDEX = 40;
const DEFAULT_Z_INDEX = 10;
const AMAP_PLUGIN_LIST = [
  "AMap.Scale",
  "AMap.ToolBar",
  "AMap.HeatMap",
  "AMap.MarkerCluster",
] as const;
const DEFAULT_BOUNDS = {
  minLng: 120.28,
  minLat: 29.12,
  maxLng: 120.37,
  maxLat: 29.2,
};

let amapScriptPromise: Promise<AMapNamespaceLike> | null = null;
const CAMERA_TIMING = {
  durationMs: 1460,
  commitMs: 180,
} as const;

type ReadableListing = NormalizedListing & {
  personalizedScore?: number;
  displayLat: number;
  displayLng: number;
  markerOffsetX?: number;
  markerOffsetY?: number;
};

type HeatmapDataPoint = { lng: number; lat: number; count: number };
type CameraPhase = "idle" | "animating";
type AMapLngLatLike = { lng: number; lat: number };
type AMapBoundsLike = {
  getSouthWest?: () => AMapLngLatLike;
  getNorthEast?: () => AMapLngLatLike;
};
type AMapMarkerLike = {
  setMap?: (map: AMapMapLike | null) => void;
  on?: (eventName: string, handler: () => void) => void;
  off?: (eventName: string) => void;
  setExtData?: (data: { id: string }) => void;
  getExtData?: () => { id?: string };
  setContent?: (content: HTMLElement | string) => void;
  setOffset?: (offset: unknown) => void;
};
type AMapMarkerClusterLike = {
  setMap?: (map: AMapMapLike | null) => void;
};
type AMapHeatMapLike = {
  setMap?: (map: AMapMapLike | null) => void;
  setOptions?: (options: {
    radius: number;
    opacity: [number, number];
    blur: number;
    gradient: (typeof HEATMAP_METRICS)[number]["gradient"];
  }) => void;
  setDataSet?: (options: { data: HeatmapDataPoint[]; max: number }) => void;
  show?: () => void;
  hide?: () => void;
};
type AMapMapLike = AMapMap & {
  resize?: () => void;
  addControl?: (control: unknown) => void;
  on?: (eventName: string, handler: () => void) => void;
  off?: (eventName: string, handler: () => void) => void;
  destroy?: () => void;
  getBounds?: () => AMapBoundsLike;
  getCenter?: () => AMapLngLatLike;
  getZoom?: () => number;
  panTo?: (center: [number, number], duration?: number) => void;
  panBy?: (x: number, y: number, duration?: number) => void;
  setZoom?: (zoom: number) => void;
  setZoomAndCenter?: (
    zoom: number,
    center: [number, number],
    immediately?: boolean,
    duration?: number,
  ) => void;
  setStatus?: (
    status: Partial<
      Record<
        | "dragEnable"
        | "zoomEnable"
        | "jogEnable"
        | "animateEnable"
        | "scrollWheel"
        | "doubleClickZoom"
        | "touchZoom",
        boolean
      >
    >,
  ) => void;
};
type AMapClusterContext = {
  count: number;
  markers?: AMapMarkerLike[];
  marker: AMapMarkerLike;
};
type AMapNamespaceLike = {
  Map: new (
    container: HTMLDivElement,
    options: {
      viewMode: "2D";
      zoom: number;
      center: [number, number];
      zooms: [number, number];
      mapStyle: string;
      dragEnable?: boolean;
      zoomEnable?: boolean;
      jogEnable?: boolean;
      animateEnable?: boolean;
      scrollWheel?: boolean;
      doubleClickZoom?: boolean;
      touchZoom?: boolean;
    },
  ) => AMapMapLike;
  Scale: new () => unknown;
  ToolBar: new (options: { position: { top: string; right: string } }) => unknown;
  Marker: new (options: {
    position: [number, number];
    anchor: "bottom-center";
    content: string | HTMLDivElement;
    offset: unknown;
    zIndex: number;
  }) => AMapMarkerLike;
  Pixel: new (x: number, y: number) => unknown;
  MarkerCluster: new (
    map: AMapMapLike,
    markers: AMapMarkerLike[],
    options: {
      gridSize: number;
      averageCenter: boolean;
      renderClusterMarker: (context: AMapClusterContext) => void;
    },
  ) => AMapMarkerClusterLike;
  HeatMap?: new (
    map: AMapMapLike,
    options: {
      radius: number;
      opacity: [number, number];
      blur: number;
      gradient: (typeof HEATMAP_METRICS)[number]["gradient"];
    },
  ) => AMapHeatMapLike;
};

function safeCall<T>(callback: () => T) {
  try {
    return callback();
  } catch {
    return undefined;
  }
}

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max);
}

function lerp(start: number, end: number, progress: number) {
  return start + (end - start) * progress;
}

function easeInOutCubic(progress: number) {
  if (progress < 0.5) {
    return 4 * progress * progress * progress;
  }

  return 1 - Math.pow(-2 * progress + 2, 3) / 2;
}

function getLatOffsetForScreenPixels(lat: number, zoom: number, pixels: number) {
  const metersPerPixel =
    (156543.03392 * Math.cos((lat * Math.PI) / 180)) / Math.pow(2, zoom);
  const meters = pixels * metersPerPixel;
  return meters / 111320;
}

function getAmapScriptUrl(key: string) {
  const url = new URL("https://webapi.amap.com/maps");
  url.searchParams.set("v", "2.0");
  url.searchParams.set("key", key);
  url.searchParams.set("plugin", AMAP_PLUGIN_LIST.join(","));
  url.searchParams.set("callback", "__codexAmapOnLoad");
  return url.toString();
}

function loadAmapScript(key: string) {
  if (typeof window === "undefined") {
    return Promise.reject(new Error("AMap JSAPI can only be loaded in browser."));
  }

  const maybeAmap = (window as typeof window & { AMap?: AMapNamespaceLike }).AMap;
  if (maybeAmap) {
    return Promise.resolve(maybeAmap);
  }

  if (amapScriptPromise) {
    return amapScriptPromise;
  }

  amapScriptPromise = new Promise<AMapNamespaceLike>((resolve, reject) => {
    const callbackName = "__codexAmapOnLoad";
    const existing = document.querySelector<HTMLScriptElement>("script[data-amap-jsapi='true']");
    const cleanup = () => {
      delete (window as typeof window & Record<string, unknown>)[callbackName];
    };

    (window as typeof window & Record<string, unknown>)[callbackName] = (error?: unknown) => {
      cleanup();

      if (error) {
        amapScriptPromise = null;
        reject(error instanceof Error ? error : new Error(String(error)));
        return;
      }

      const amap = (window as typeof window & { AMap?: AMapNamespaceLike }).AMap;
      if (!amap) {
        amapScriptPromise = null;
        reject(new Error("AMap script loaded but window.AMap is missing."));
        return;
      }

      resolve(amap);
    };

    const handleError = () => {
      cleanup();
      amapScriptPromise = null;
      reject(new Error("AMap script request failed."));
    };

    if (existing) {
      existing.addEventListener("error", handleError, { once: true });
      return;
    }

    const script = document.createElement("script");
    script.src = getAmapScriptUrl(key);
    script.async = true;
    script.defer = true;
    script.dataset.amapJsapi = "true";
    script.onerror = handleError;
    (document.head || document.body).appendChild(script);
  });

  return amapScriptPromise;
}

export const HEATMAP_METRICS = [
  {
    value: "price",
    label: "价格",
    unit: "元",
    colorHint: "高价房集中区会更热",
    gradient: {
      0.18: "#123f52",
      0.42: "#1f7a8c",
      0.65: "#f0b74a",
      0.86: "#e46a2f",
      1: "#b61f2d",
    },
    legend: ["低价", "均价", "高价"],
    accent: "#b61f2d",
    tint: "rgba(182,31,45,0.12)",
  },
  {
    value: "area",
    label: "面积",
    unit: "㎡",
    colorHint: "大面积房源更亮，适合看改善型分布",
    gradient: {
      0.18: "#17324d",
      0.4: "#245f90",
      0.64: "#3f91c9",
      0.84: "#8dd2ff",
      1: "#d8f0ff",
    },
    legend: ["紧凑", "主流", "宽敞"],
    accent: "#245f90",
    tint: "rgba(36,95,144,0.12)",
  },
  {
    value: "count",
    label: "数量",
    unit: "套",
    colorHint: "房源越密集，热度越高",
    gradient: {
      0.2: "#123629",
      0.42: "#1f6f55",
      0.66: "#44a57d",
      0.84: "#8ed39e",
      1: "#d9f1d6",
    },
    legend: ["稀疏", "一般", "密集"],
    accent: "#1f6f55",
    tint: "rgba(31,111,85,0.12)",
  },
  {
    value: "score",
    label: "评分",
    unit: "分",
    colorHint: "高评分区域更亮，便于找稳妥房源",
    gradient: {
      0.18: "#2a1f52",
      0.42: "#5d3d91",
      0.65: "#8962c8",
      0.84: "#b79cf2",
      1: "#ece4ff",
    },
    legend: ["偏低", "中等", "优秀"],
    accent: "#5d3d91",
    tint: "rgba(93,61,145,0.12)",
  },
] as const;

export type HeatmapMetricValue = (typeof HEATMAP_METRICS)[number]["value"];

function createMarkerContent({
  listingId,
  price,
  score,
  title,
  area,
  roomType,
  aiSummary,
  region,
  address,
  sourceUrl,
  riskLevel,
  selected,
  compact,
  dense,
  detailLevel,
  onOpenAnalysis,
  onToggleSelected,
}: {
  listingId: string;
  price: number;
  score: number;
  title: string;
  area: number;
  roomType: string;
  aiSummary: string;
  region: string;
  address: string;
  sourceUrl: string;
  riskLevel: NormalizedListing["riskLevel"];
  selected: boolean;
  compact: boolean;
  dense: boolean;
  detailLevel: "micro" | "price" | "priceArea" | "compact" | "rich";
  onOpenAnalysis?: (id: string) => void;
  onToggleSelected?: (id: string) => void;
}) {
  if (selected) {
    const node = document.createElement("div");
    node.innerHTML = `
        <div data-marker-selected-root="${listingId}" class="map-marker-chip is-selected is-expanded marker-detail-full" style="
        display:flex;
        flex-direction:column;
        gap:10px;
        min-width:${compact ? "212px" : "244px"};
        max-width:${compact ? "228px" : "272px"};
        padding:${compact ? "12px" : "14px"};
        border-radius:28px;
        border:1px solid rgba(255,255,255,0.88);
        background:linear-gradient(180deg, rgba(255,255,255,0.92), rgba(246,248,244,0.84));
        box-shadow:0 28px 70px rgba(15,27,21,0.18), 0 10px 28px rgba(15,27,21,0.1), inset 0 1px 0 rgba(255,255,255,0.94);
        color:#142119;
        backdrop-filter:blur(28px);
        -webkit-backdrop-filter:blur(28px);
      ">
        <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:12px;">
          <div style="min-width:0;">
            <div style="display:flex;align-items:center;gap:7px;">
              <span style="display:inline-block;width:8px;height:8px;border-radius:999px;background:${riskTone(riskLevel)};"></span>
              <span style="font-size:11px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#6a776f;">Selected</span>
            </div>
            <div style="margin-top:8px;font-size:15px;font-weight:700;line-height:1.25;color:#132018;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${title}</div>
            <div style="margin-top:4px;font-size:12px;line-height:1.35;color:#607067;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${region} · ${address}</div>
          </div>
          <div style="flex-shrink:0;padding:6px 10px;border-radius:999px;background:#17362a;color:#fff;font-size:13px;font-weight:800;line-height:1;box-shadow:inset 0 1px 0 rgba(255,255,255,0.14);">¥${price}</div>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:6px;">
          ${[roomType, `${area}㎡`, `AI ${score}`]
            .map(
              (item) => `<span style="padding:4px 9px;border-radius:999px;background:rgba(238,243,237,0.84);font-size:11px;font-weight:700;color:#284236;">${item}</span>`,
            )
            .join("")}
        </div>
        <div style="font-size:12px;line-height:1.45;color:#314138;">${aiSummary}</div>
        <div style="display:flex;flex-wrap:wrap;gap:8px;">
          <a href="${sourceUrl}" target="_blank" rel="noreferrer" style="
            display:inline-flex;
            align-items:center;
            justify-content:center;
            min-height:40px;
            padding:0 14px;
            border-radius:999px;
            background:#17362a;
            color:#fff;
            font-size:12px;
            font-weight:700;
            text-decoration:none;
            box-shadow:0 10px 20px rgba(15,27,21,0.12), inset 0 1px 0 rgba(255,255,255,0.14);
          ">查看平台</a>
          <button type="button" data-marker-ai="${listingId}" style="
            display:inline-flex;
            align-items:center;
            justify-content:center;
            min-height:40px;
            padding:0 14px;
            border-radius:999px;
            border:1px solid rgba(204,216,208,0.9);
            background:rgba(255,255,255,0.88);
            color:#17362a;
            font-size:12px;
            font-weight:700;
            box-shadow:0 10px 20px rgba(15,27,21,0.08);
            cursor:pointer;
          ">AI分析</button>
        </div>
      </div>
    `;

    const button = node.querySelector(`[data-marker-ai="${listingId}"]`);
    if (button && onOpenAnalysis) {
      button.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        onOpenAnalysis(listingId);
      });
    }

    const link = node.querySelector(`a[href="${sourceUrl}"]`);
    if (link) {
      link.addEventListener("click", (event) => {
        event.stopPropagation();
      });
    }

    const root = node.querySelector(`[data-marker-selected-root="${listingId}"]`);
    if (root && onToggleSelected) {
      root.addEventListener("click", (event) => {
        const target = event.target;
        if (target instanceof Element && target.closest("a,button")) {
          return;
        }

        event.preventDefault();
        event.stopPropagation();
        onToggleSelected(listingId);
      });
    }

    return node;
  }

  const showOnlyPrice = detailLevel === "micro" || detailLevel === "price";
  const ultraCompact = showOnlyPrice || (!selected && (compact || dense));
  const background = "linear-gradient(180deg, rgba(255,255,255,0.94), rgba(247,249,246,0.9))";
  const shadow = "0 12px 24px rgba(15,27,21,0.12), 0 2px 8px rgba(15,27,21,0.06)";
  const border = "1px solid rgba(210,220,214,0.9)";
  const showTitle = detailLevel === "compact" || detailLevel === "rich";
  const showArea = detailLevel === "priceArea" || detailLevel === "rich";
  const showSummary = detailLevel === "rich";
  const showMeta = detailLevel === "compact" || detailLevel === "rich";
  const titleLimit = ultraCompact ? 6 : 13;
  const markerTitle = title.length > titleLimit ? `${title.slice(0, titleLimit)}…` : title;
  const safeSummary = aiSummary.length > 18 ? `${aiSummary.slice(0, 18)}…` : aiSummary;
  const metaLine = `${roomType} · ${area}㎡ · AI ${score}`;
  const secondaryLine = `${region} · ${area}㎡`;
  const markerSize =
    detailLevel === "micro"
      ? compact
        ? 44
        : 48
      : detailLevel === "price"
        ? compact
          ? 52
          : 58
        : 0;

  return `
    <div class="map-marker-chip ${ultraCompact ? "is-compact" : ""} marker-detail-${detailLevel}" style="
      align-items:center;
      background:${background};
      border:${border};
      border-radius:${showOnlyPrice ? "999px" : "18px"};
      box-shadow:${shadow};
      color:#142119;
      display:flex;
      flex-direction:${showTitle ? (ultraCompact ? "row" : "column") : "row"};
      gap:${showTitle ? (ultraCompact ? "4px" : "2px") : "0"};
      justify-content:center;
      min-width:${showOnlyPrice ? `${markerSize}px` : ultraCompact ? "unset" : "102px"};
      width:${showOnlyPrice ? `${markerSize}px` : "auto"};
      height:${showOnlyPrice ? `${markerSize}px` : "auto"};
      max-width:${detailLevel === "rich" ? (compact ? "164px" : "184px") : showTitle ? (ultraCompact ? "112px" : "144px") : showArea ? (ultraCompact ? "92px" : "106px") : ultraCompact ? "70px" : "86px"};
      padding:${showOnlyPrice ? "0" : detailLevel === "rich" ? (compact ? "7px 10px" : "8px 11px") : showTitle ? (ultraCompact ? "6px 8px" : "7px 10px") : showArea ? (ultraCompact ? "5px 8px" : "6px 10px") : ultraCompact ? "4px 8px" : "5px 9px"};
      backdrop-filter:blur(14px);
      -webkit-backdrop-filter:blur(14px);
    ">
      ${showTitle ? `<div style="font-size:${ultraCompact ? "10px" : "11px"};font-weight:700;line-height:1.2;max-width:${ultraCompact ? "52px" : "116px"};overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#203129;opacity:0.92;">${markerTitle}</div>` : ""}
      <div style="font-size:${showOnlyPrice ? (detailLevel === "micro" ? "10px" : "11px") : showTitle ? (ultraCompact ? "12px" : "15px") : showArea ? (ultraCompact ? "11px" : "12px") : ultraCompact ? "11px" : "12px"};font-weight:800;line-height:1.1;color:#122019;text-align:center;">¥${price}</div>
      ${showArea ? `<div style="font-size:${detailLevel === "rich" ? "10px" : "9px"};line-height:1.15;font-weight:700;color:#607067;">${area}㎡</div>` : ""}
      ${showMeta ? `<div style="max-width:${compact ? "126px" : "152px"};font-size:10px;line-height:1.2;font-weight:600;color:#607067;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${detailLevel === "compact" ? secondaryLine : metaLine}</div>` : ""}
      ${showSummary ? `<div style="max-width:${compact ? "126px" : "152px"};font-size:10px;line-height:1.25;font-weight:600;color:#48574f;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${safeSummary}</div>` : ""}
    </div>
  `;
}

function projectPointToViewport({
  lng,
  lat,
  bounds,
  width,
  height,
}: {
  lng: number;
  lat: number;
  bounds: {
    minLng: number;
    minLat: number;
    maxLng: number;
    maxLat: number;
  };
  width: number;
  height: number;
}) {
  const lngSpan = Math.max(0.000001, bounds.maxLng - bounds.minLng);
  const latSpan = Math.max(0.000001, bounds.maxLat - bounds.minLat);

  return {
    x: ((lng - bounds.minLng) / lngSpan) * width,
    y: ((bounds.maxLat - lat) / latSpan) * height,
  };
}

function getDetailLevel(zoom: number): "micro" | "price" | "priceArea" | "compact" | "rich" {
  if (zoom >= 18.2) return "rich";
  if (zoom >= 17) return "compact";
  if (zoom >= 15.9) return "priceArea";
  if (zoom >= 14.1) return "price";
  return "micro";
}

function roundViewportBounds(bounds: {
  minLng: number;
  minLat: number;
  maxLng: number;
  maxLat: number;
}) {
  return {
    minLng: Number(bounds.minLng.toFixed(4)),
    minLat: Number(bounds.minLat.toFixed(4)),
    maxLng: Number(bounds.maxLng.toFixed(4)),
    maxLat: Number(bounds.maxLat.toFixed(4)),
  };
}

function getMarkerDensityConfig({
  compact,
  zoom,
}: {
  compact: boolean;
  zoom: number;
}) {
  if (zoom >= 18) {
    return compact
      ? { maxVisibleMarkers: 280, minHorizontalGap: 30, minVerticalGap: 16 }
      : { maxVisibleMarkers: 420, minHorizontalGap: 34, minVerticalGap: 18 };
  }
  if (zoom >= 17.2) {
    return compact
      ? { maxVisibleMarkers: 240, minHorizontalGap: 34, minVerticalGap: 18 }
      : { maxVisibleMarkers: 380, minHorizontalGap: 38, minVerticalGap: 20 };
  }
  if (zoom >= 16.2) {
    return compact
      ? { maxVisibleMarkers: 220, minHorizontalGap: 36, minVerticalGap: 20 }
      : { maxVisibleMarkers: 340, minHorizontalGap: 42, minVerticalGap: 22 };
  }
  if (zoom >= 15.2) {
    return compact
      ? { maxVisibleMarkers: 200, minHorizontalGap: 34, minVerticalGap: 18 }
      : { maxVisibleMarkers: 320, minHorizontalGap: 38, minVerticalGap: 20 };
  }
  if (zoom >= 14.4) {
    return compact
      ? { maxVisibleMarkers: 160, minHorizontalGap: 32, minVerticalGap: 17 }
      : { maxVisibleMarkers: 260, minHorizontalGap: 36, minVerticalGap: 18 };
  }
  return compact
    ? { maxVisibleMarkers: 120, minHorizontalGap: 30, minVerticalGap: 16 }
    : { maxVisibleMarkers: 200, minHorizontalGap: 34, minVerticalGap: 18 };
}

function clamp01(value: number) {
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

type HeatmapAggregateRow = {
  lng: number;
  lat: number;
  count: number;
  totalPrice: number;
  totalArea: number;
  totalScore: number;
};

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
    current.totalScore += getListingFitScore(listing);
    aggregated.set(key, current);
  }

  return Array.from(aggregated.values());
}

function getHeatmapMetricValue(metric: HeatmapMetricValue, item: HeatmapAggregateRow) {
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

function getQuantileValues(values: number[]) {
  if (!values.length) {
    return { low: 0, mid: 0, high: 0, min: 0, max: 1 };
  }

  const sorted = [...values].sort((left, right) => left - right);
  const pick = (ratio: number) =>
    sorted[Math.max(0, Math.floor(sorted.length * ratio) - 1)] ?? sorted[sorted.length - 1] ?? 0;

  return {
    low: pick(0.18),
    mid: pick(0.5),
    high: pick(0.88),
    min: Math.min(sorted[0] ?? 0, 0),
    max: Math.max(pick(0.92), 1),
  };
}

export function getHeatmapConfig({
  zoom,
  metric,
}: {
  zoom: number;
  metric: HeatmapMetricValue;
}) {
  const bucketPrecision = zoom >= 17.5 ? 4 : zoom >= 14.8 ? 3 : 2;
  const radius =
    zoom >= 17.5
      ? metric === "count"
        ? 18
        : 20
      : zoom >= 16.2
        ? metric === "count"
          ? 24
          : 26
        : zoom >= 14.8
          ? metric === "count"
            ? 32
            : 34
          : metric === "count"
            ? 42
            : 44;
  const blur = zoom >= 17.5 ? 0.72 : zoom >= 16.2 ? 0.8 : zoom >= 14.8 ? 0.88 : 0.96;
  const opacity: [number, number] =
    zoom >= 17.5
      ? [0.04, 0.72]
      : zoom >= 16.2
        ? [0.05, 0.78]
        : zoom >= 14.8
          ? [0.06, 0.84]
          : [0.08, 0.92];

  return {
    bucketPrecision,
    radius,
    blur,
    opacity,
    showUntilZoom: 17.9,
  };
}

function formatMetricValue(metric: HeatmapMetricValue, value: number) {
  const rounded = Math.round(value);
  switch (metric) {
    case "area":
      return `${rounded}㎡`;
    case "count":
      return `${rounded}套`;
    case "score":
      return `${rounded}分`;
    case "price":
    default:
      return `¥${rounded}`;
  }
}

export function getHeatmapLegendLabels({
  listings,
  zoom,
  metric,
}: {
  listings: NormalizedListing[];
  zoom: number;
  metric: HeatmapMetricValue;
}) {
  if (!listings.length) {
    return ["低", "中", "高"];
  }

  const config = getHeatmapConfig({ zoom, metric });
  const aggregatedRows = aggregateHeatmapRows(listings, config.bucketPrecision);
  const { low, mid, high } = getQuantileValues(
    aggregatedRows.map((item) => getHeatmapMetricValue(metric, item)),
  );

  return [
    formatMetricValue(metric, low),
    formatMetricValue(metric, mid),
    formatMetricValue(metric, high),
  ];
}

function layoutMarkersForViewport({
  listings,
  selectedId,
  compact,
  zoom,
  viewportBounds,
  containerWidth,
  containerHeight,
}: {
  listings: ReadableListing[];
  selectedId: string | null;
  compact: boolean;
  zoom: number;
  viewportBounds: {
    minLng: number;
    minLat: number;
    maxLng: number;
    maxLat: number;
  };
  containerWidth: number;
  containerHeight: number;
}) {
  if (!containerWidth || !containerHeight) {
    return listings;
  }

  const { minHorizontalGap, minVerticalGap, maxVisibleMarkers } =
    getMarkerDensityConfig({ compact, zoom });
  const accepted: ReadableListing[] = [];
  const occupied: Array<{ x: number; y: number }> = [];
  const slotOffsets =
    zoom >= 17
      ? [
          { x: 0, y: 0 },
          { x: -10, y: -4 },
          { x: 10, y: -4 },
          { x: -14, y: 8 },
          { x: 14, y: 8 },
          { x: 0, y: 14 },
        ]
      : [
          { x: 0, y: 0 },
          { x: -8, y: -3 },
          { x: 8, y: -3 },
          { x: -10, y: 7 },
          { x: 10, y: 7 },
        ];
  const ordered = selectedId
    ? [
        ...listings.filter((listing) => listing.id === selectedId),
        ...listings.filter((listing) => listing.id !== selectedId),
      ]
    : listings;

  for (const listing of ordered) {
    const { x, y } = projectPointToViewport({
      lng: listing.displayLng,
      lat: listing.displayLat,
      bounds: viewportBounds,
      width: containerWidth,
      height: containerHeight,
    });

    let placedOffset = slotOffsets[0];
    let placed = false;

    for (const offset of slotOffsets) {
      const candidateX = x + offset.x;
      const candidateY = y + offset.y;
      const allowed = occupied.every(
        (item) =>
          Math.abs(item.x - candidateX) >= minHorizontalGap ||
          Math.abs(item.y - candidateY) >= minVerticalGap,
      );

      if (allowed || listing.id === selectedId) {
        placedOffset = offset;
        occupied.push({ x: candidateX, y: candidateY });
        placed = true;
        break;
      }
    }

    if (!placed && listing.id !== selectedId) {
      continue;
    }

    accepted.push({
      ...listing,
      markerOffsetX: placedOffset.x,
      markerOffsetY: placedOffset.y,
    });

    if (accepted.length >= maxVisibleMarkers) {
      break;
    }
  }

  return accepted;
}

export function MapPanel({
  listings,
  selectedId,
  onSelect,
  onOpenAnalysis,
  onViewportChange,
  onZoomChange,
  initialBounds,
  bottomInset = 0,
  showHeatmap,
  onShowHeatmapChange,
  heatmapMetric,
  onHeatmapMetricChange,
}: {
  listings: Array<NormalizedListing & { personalizedScore?: number }>;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onOpenAnalysis?: (id: string) => void;
  onViewportChange: (bounds: {
    minLng: number;
    minLat: number;
    maxLng: number;
    maxLat: number;
  }) => void;
  onZoomChange: (zoom: number) => void;
  initialBounds: {
    minLng: number;
    minLat: number;
    maxLng: number;
    maxLat: number;
  };
  bottomInset?: number;
  showHeatmap: boolean;
  onShowHeatmapChange: (next: boolean | ((current: boolean) => boolean)) => void;
  heatmapMetric: HeatmapMetricValue;
  onHeatmapMetricChange: (next: HeatmapMetricValue) => void;
}) {
  void bottomInset;
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<AMapMapLike | null>(null);
  const amapNamespaceRef = useRef<AMapNamespaceLike | null>(null);
  const markerInstancesRef = useRef<Map<string, AMapMarkerLike>>(new Map());
  const clusterRef = useRef<AMapMarkerClusterLike | null>(null);
  const heatmapRef = useRef<AMapHeatMapLike | null>(null);
  const viewportTimerRef = useRef<number | null>(null);
  const markerFocusFrameRef = useRef<number | null>(null);
  const heatmapWorkerRef = useRef<Worker | null>(null);
  const heatmapWorkerRequestIdRef = useRef(0);
  const lastViewportKeyRef = useRef("");
  const selectedIdRef = useRef<string | null>(selectedId);
  const lastZoomRef = useRef(AMAP_ZOOM_DEFAULT);
  const initialBoundsRef = useRef(initialBounds ?? DEFAULT_BOUNDS);
  const lastFocusedSelectionRef = useRef<string | null>(null);
  const cameraAnimationRef = useRef<{
    token: number;
    phase: CameraPhase;
    commitTimer: number | null;
  }>({
    token: 0,
    phase: "idle",
    commitTimer: null,
  });
  const isCameraAnimatingRef = useRef(false);

  const apiKey = process.env.NEXT_PUBLIC_AMAP_KEY;
  const securityJsCode = process.env.NEXT_PUBLIC_AMAP_SECURITY_JS_CODE || undefined;
  const [status, setStatus] = useState<"loading" | "ready" | "error">(
    apiKey ? "loading" : "error",
  );
  const [mapHint, setMapHint] = useState(
    apiKey
      ? "正在连接高德地图 JSAPI…"
      : "未配置 NEXT_PUBLIC_AMAP_KEY，无法加载交互地图。",
  );
  const [viewportBounds, setViewportBounds] = useState(initialBounds ?? DEFAULT_BOUNDS);
  const [containerSize, setContainerSize] = useState({ width: 0, height: 0 });
  const [zoom, setZoom] = useState(AMAP_ZOOM_DEFAULT);
  const [analysisCollapsed, setAnalysisCollapsed] = useState(false);
  const [heatmapDataset, setHeatmapDataset] = useState<HeatmapDataPoint[]>([]);
  const [currentHost] = useState(() =>
    typeof window === "undefined" ? "" : window.location.host,
  );
  const [cameraSettledVersion, setCameraSettledVersion] = useState(0);
  const [selectedMarkerId, setSelectedMarkerId] = useState<string | null>(selectedId);

  const compactMarkerUi = containerSize.width > 0 && containerSize.width < 820;
  const activeHeatmapMetric = useMemo(
    () => HEATMAP_METRICS.find((item) => item.value === heatmapMetric) ?? HEATMAP_METRICS[0],
    [heatmapMetric],
  );
  const heatmapConfig = useMemo(
    () => getHeatmapConfig({ zoom, metric: heatmapMetric }),
    [heatmapMetric, zoom],
  );
  const heatmapLegendLabels = useMemo(
    () => getHeatmapLegendLabels({ listings, zoom, metric: heatmapMetric }),
    [heatmapMetric, listings, zoom],
  );
  const displayListings = useMemo(
    () => spreadCoincidentListings(listings, zoom),
    [listings, zoom],
  );

  const markerListings = useMemo(() => {
    const { maxVisibleMarkers } = getMarkerDensityConfig({
      compact: compactMarkerUi,
      zoom,
    });
    const inViewport =
      zoom >= CLUSTER_ZOOM_THRESHOLD
        ? displayListings.filter(
            (listing) =>
              listing.lng >= viewportBounds.minLng &&
              listing.lng <= viewportBounds.maxLng &&
              listing.lat >= viewportBounds.minLat &&
              listing.lat <= viewportBounds.maxLat,
          )
        : displayListings;
    const selected = selectedId
      ? displayListings.find((listing) => listing.id === selectedId) ?? null
      : null;
    const ordered = selected
      ? [selected, ...inViewport.filter((listing) => listing.id !== selected.id)]
      : inViewport;

    return ordered.slice(0, maxVisibleMarkers);
  }, [compactMarkerUi, displayListings, selectedId, viewportBounds, zoom]);

  const visibleListings = useMemo(
    () =>
      layoutMarkersForViewport({
        listings: markerListings,
        selectedId,
        compact: compactMarkerUi,
        zoom,
        viewportBounds,
        containerWidth: containerSize.width,
        containerHeight: containerSize.height,
      }),
    [
      compactMarkerUi,
      containerSize.height,
      containerSize.width,
      markerListings,
      selectedId,
      viewportBounds,
      zoom,
    ],
  );

  const regionStats = useMemo(() => {
    const grouped = new Map<
      string,
      { totalPrice: number; totalArea: number; count: number; totalScore: number }
    >();

    for (const listing of listings) {
      const current = grouped.get(listing.region) ?? {
        totalPrice: 0,
        totalArea: 0,
        count: 0,
        totalScore: 0,
      };
      current.totalPrice += listing.price;
      current.totalArea += listing.area;
      current.totalScore += getListingFitScore(listing);
      current.count += 1;
      grouped.set(listing.region, current);
    }

    return Array.from(grouped.entries())
      .map(([regionName, value]) => ({
        regionName,
        count: value.count,
        averagePrice: Math.round(value.totalPrice / Math.max(value.count, 1)),
        averageArea: Math.round(value.totalArea / Math.max(value.count, 1)),
        averageScore: Math.round(value.totalScore / Math.max(value.count, 1)),
      }))
      .sort((left, right) => right.count - left.count);
  }, [listings]);

  const regionInsightRows = useMemo(
    () =>
      regionStats.map((item) => {
        let rawValue = item.averagePrice;
        let value = `¥${item.averagePrice}`;
        let meta = `${item.count} 套 · 均分 ${item.averageScore}`;

        switch (heatmapMetric) {
          case "area":
            rawValue = item.averageArea;
            value = `${item.averageArea}㎡`;
            break;
          case "count":
            rawValue = item.count;
            value = `${item.count}套`;
            meta = `均价 ¥${item.averagePrice} · 均分 ${item.averageScore}`;
            break;
          case "score":
            rawValue = item.averageScore;
            value = `${item.averageScore}分`;
            meta = `${item.count} 套 · 均价 ¥${item.averagePrice}`;
            break;
          default:
            break;
        }

        return {
          regionName: item.regionName,
          meta,
          value,
          rawValue,
        };
      }),
    [heatmapMetric, regionStats],
  );

  const regionRange = useMemo(() => {
    const values = regionInsightRows.map((item) => item.rawValue);
    return {
      min: Math.min(...values, 0),
      max: Math.max(...values, 1),
    };
  }, [regionInsightRows]);

  const updateMapStatus = useCallback(
    (nextStatus: "loading" | "ready" | "error", nextHint: string) => {
      setStatus(nextStatus);
      setMapHint(nextHint);
    },
    [],
  );

  const syncViewportBounds = useCallback((nextBounds: {
    minLng: number;
    minLat: number;
    maxLng: number;
    maxLat: number;
  }) => {
    setViewportBounds(nextBounds);
    const nextKey = Object.values(nextBounds).join(",");
    if (nextKey === lastViewportKeyRef.current) {
      return;
    }

    lastViewportKeyRef.current = nextKey;
    if (viewportTimerRef.current) {
      window.clearTimeout(viewportTimerRef.current);
    }

    viewportTimerRef.current = window.setTimeout(() => {
      onViewportChange(nextBounds);
    }, 180);
  }, [onViewportChange]);

  const syncViewportFromMap = useCallback((map: AMapMapLike) => {
    const bounds = safeCall(() => map.getBounds?.());
    const southWest = bounds?.getSouthWest?.();
    const northEast = bounds?.getNorthEast?.();

    if (!southWest || !northEast) {
      return;
    }

    syncViewportBounds(
      roundViewportBounds({
        minLng: southWest.lng,
        minLat: southWest.lat,
        maxLng: northEast.lng,
        maxLat: northEast.lat,
      }),
    );
  }, [syncViewportBounds]);

  const syncViewportAndZoomFromMap = useCallback((map: AMapMapLike) => {
    const nextZoom = safeCall(() => map.getZoom?.()) ?? lastZoomRef.current;
    lastZoomRef.current = nextZoom;
    setZoom(nextZoom);
    onZoomChange(nextZoom);
    syncViewportFromMap(map);
  }, [onZoomChange, syncViewportFromMap]);

  const clearMarkerLayers = useCallback(() => {
    const cluster = clusterRef.current;
    if (cluster) {
      safeCall(() => cluster.setMap?.(null));
      clusterRef.current = null;
    }

    markerInstancesRef.current.forEach((marker) => {
      safeCall(() => marker.off?.("click"));
      safeCall(() => marker.setMap?.(null));
    });
    markerInstancesRef.current.clear();
  }, []);

  useEffect(() => {
    selectedIdRef.current = selectedId;
    if (!selectedId) {
      lastFocusedSelectionRef.current = null;
      window.setTimeout(() => {
        setSelectedMarkerId(null);
      }, 0);
    }
  }, [selectedId]);

  const clearCameraTimers = useCallback(() => {
    if (cameraAnimationRef.current.commitTimer) {
      window.clearTimeout(cameraAnimationRef.current.commitTimer);
      cameraAnimationRef.current.commitTimer = null;
    }
  }, []);

  const finishCameraAnimation = useCallback((token: number) => {
    if (cameraAnimationRef.current.token !== token) {
      return;
    }

    isCameraAnimatingRef.current = false;
    cameraAnimationRef.current.phase = "idle";
    clearCameraTimers();

    setSelectedMarkerId(selectedIdRef.current);
    setCameraSettledVersion((value) => value + 1);
  }, [clearCameraTimers]);

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }

    const worker = new Worker(new URL("../workers/heatmap.worker.ts", import.meta.url), {
      type: "module",
    });
    worker.onmessage = (
      event: MessageEvent<{ requestId: number; dataset: HeatmapDataPoint[] }>,
    ) => {
      if (event.data.requestId === heatmapWorkerRequestIdRef.current) {
        setHeatmapDataset(event.data.dataset);
      }
    };
    heatmapWorkerRef.current = worker;

    return () => {
      worker.terminate();
      heatmapWorkerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const worker = heatmapWorkerRef.current;
    if (!worker) {
      return;
    }

    const requestId = heatmapWorkerRequestIdRef.current + 1;
    heatmapWorkerRequestIdRef.current = requestId;
    worker.postMessage({
      requestId,
      listings,
      bucketPrecision: heatmapConfig.bucketPrecision,
      metric: heatmapMetric,
    });
  }, [heatmapConfig.bucketPrecision, heatmapMetric, listings]);

  useEffect(() => {
    if (!containerRef.current || typeof ResizeObserver === "undefined") {
      return;
    }

    const node = containerRef.current;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      const width = Math.round(entry?.contentRect.width ?? node.clientWidth);
      const height = Math.round(entry?.contentRect.height ?? node.clientHeight);
      setContainerSize((current) =>
        current.width === width && current.height === height
          ? current
          : { width, height },
      );
      safeCall(() => mapInstanceRef.current?.resize?.());
    });

    observer.observe(node);
    setContainerSize({
      width: Math.round(node.clientWidth),
      height: Math.round(node.clientHeight),
    });

    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!containerRef.current) {
      return;
    }

    if (!apiKey) {
      return;
    }

    let cancelled = false;
    if (securityJsCode && typeof window !== "undefined") {
      window._AMapSecurityConfig = { securityJsCode };
    }

    void loadAmapScript(apiKey)
      .then((AMap) => {
        if (cancelled || !containerRef.current) {
          return;
        }

        const namespace = AMap as unknown as AMapNamespaceLike;
        amapNamespaceRef.current = namespace;
        const map = new namespace.Map(containerRef.current, {
          viewMode: "2D",
          zoom: AMAP_ZOOM_DEFAULT,
          center: [
            (initialBoundsRef.current.minLng + initialBoundsRef.current.maxLng) / 2,
            (initialBoundsRef.current.minLat + initialBoundsRef.current.maxLat) / 2,
          ],
          zooms: [10, 19],
          mapStyle: "amap://styles/fresh",
          dragEnable: true,
          zoomEnable: true,
          jogEnable: true,
          animateEnable: true,
          scrollWheel: true,
          doubleClickZoom: true,
          touchZoom: true,
        });

        safeCall(() =>
          map.setStatus?.({
            dragEnable: true,
            zoomEnable: true,
            jogEnable: true,
            animateEnable: true,
            scrollWheel: true,
            doubleClickZoom: true,
            touchZoom: true,
          }),
        );

        safeCall(() => map.addControl?.(new namespace.Scale()));
        safeCall(() =>
          map.addControl?.(
            new namespace.ToolBar({
              position: { top: "12px", right: "12px" },
            }),
          ),
        );

        safeCall(() => map.on?.("zoomend", () => syncViewportAndZoomFromMap(map)));
        safeCall(() => map.on?.("moveend", () => syncViewportFromMap(map)));
        mapInstanceRef.current = map;

        window.requestAnimationFrame(() => {
          safeCall(() => map.resize?.());
          syncViewportAndZoomFromMap(map);
          updateMapStatus("ready", "高德地图已连接。");
        });
      })
      .catch((error) => {
        const reason =
          error instanceof Error && error.message.trim()
            ? error.message.trim()
            : "unknown error";
        updateMapStatus("error", `高德地图初始化失败：${reason}`);
      });

    return () => {
      cancelled = true;
      if (viewportTimerRef.current) {
        window.clearTimeout(viewportTimerRef.current);
      }
      if (markerFocusFrameRef.current) {
        window.cancelAnimationFrame(markerFocusFrameRef.current);
      }
      clearMarkerLayers();
      if (heatmapRef.current) {
        safeCall(() => heatmapRef.current?.setMap?.(null));
        heatmapRef.current = null;
      }
      safeCall(() => mapInstanceRef.current?.destroy?.());
      mapInstanceRef.current = null;
      amapNamespaceRef.current = null;
    };
  }, [
    apiKey,
    clearMarkerLayers,
    securityJsCode,
    syncViewportAndZoomFromMap,
    syncViewportFromMap,
    updateMapStatus,
  ]);

  useEffect(() => {
    if (status !== "ready" || !mapInstanceRef.current || !amapNamespaceRef.current) {
      return;
    }

    if (isCameraAnimatingRef.current) {
      return;
    }

    const map = mapInstanceRef.current;
    const AMap = amapNamespaceRef.current;
    const useCluster = zoom < CLUSTER_ZOOM_THRESHOLD;
    const sourceListings: ReadableListing[] = useCluster
      ? markerListings.map((listing) => ({
          ...listing,
          markerOffsetX: 0,
          markerOffsetY: 0,
        }))
      : visibleListings;

    clearMarkerLayers();

    const markers = sourceListings.map((listing) => {
      const marker = new AMap.Marker({
        position: [listing.displayLng, listing.displayLat],
        anchor: "bottom-center",
        content: createMarkerContent({
          listingId: listing.id,
          price: listing.price,
          score: listing.aiFitScore ?? listing.score,
          title: listing.community || listing.title,
          area: listing.area,
          roomType: listing.roomType,
          aiSummary: listing.aiSummary,
          region: listing.region,
          address: listing.address,
          sourceUrl: listing.sourceUrl,
          riskLevel: listing.riskLevel,
          selected: listing.id === selectedMarkerId,
          compact: compactMarkerUi,
          dense: zoom < 16.2,
          detailLevel: getDetailLevel(zoom),
          onOpenAnalysis,
          onToggleSelected: () => onSelect(null),
        }),
        offset: new AMap.Pixel(
          listing.markerOffsetX ?? 0,
          (listing.id === selectedMarkerId
            ? compactMarkerUi
              ? -28
              : -34
            : compactMarkerUi
              ? -2
              : -4) +
            (listing.markerOffsetY ?? 0),
        ),
        zIndex: listing.id === selectedMarkerId ? SELECTED_Z_INDEX : DEFAULT_Z_INDEX,
      });

      safeCall(() => marker.setExtData?.({ id: listing.id }));
      if (listing.id !== selectedMarkerId) {
        safeCall(() => marker.on?.("click", () => onSelect(listing.id)));
      }
      markerInstancesRef.current.set(listing.id, marker);
      return marker;
    });

    if (useCluster) {
      const cluster = new AMap.MarkerCluster(map, markers, {
        gridSize: compactMarkerUi ? 56 : 64,
        averageCenter: true,
        renderClusterMarker(context) {
          const extItems = (context.markers ?? [])
            .map((marker) => safeCall(() => marker.getExtData?.()) as { id?: string } | undefined)
            .filter(Boolean);
          const clusterListings = extItems
            .map((item) => listings.find((listing) => listing.id === item?.id))
            .filter(Boolean) as NormalizedListing[];
          const avgPrice = clusterListings.length
            ? Math.round(
                clusterListings.reduce((total, item) => total + item.price, 0) /
                  clusterListings.length,
              )
            : 0;

          const node = document.createElement("div");
          node.innerHTML = `
            <div style="
              min-width:${compactMarkerUi ? "76px" : "88px"};
              padding:${compactMarkerUi ? "8px 10px" : "9px 12px"};
              border-radius:999px;
              border:1px solid rgba(210,220,214,0.92);
              background:linear-gradient(180deg, rgba(255,255,255,0.95), rgba(243,247,243,0.9));
              box-shadow:0 14px 32px rgba(15,27,21,0.12), 0 4px 10px rgba(15,27,21,0.06);
              text-align:center;
              color:#17362a;
            ">
              <div style="font-size:${compactMarkerUi ? "14px" : "15px"};font-weight:800;line-height:1.1;">¥${avgPrice || context.count}</div>
              <div style="margin-top:2px;font-size:10px;font-weight:700;line-height:1.1;color:#5d6f63;">${context.count}套</div>
            </div>
          `;
          safeCall(() => context.marker.setContent?.(node));
          safeCall(() =>
            context.marker.setOffset?.(
              new AMap.Pixel(compactMarkerUi ? -38 : -44, compactMarkerUi ? -20 : -22),
            ),
          );
        },
      });
      clusterRef.current = cluster;
    } else {
      markers.forEach((marker) => safeCall(() => marker.setMap?.(map)));
    }

    return () => {
      if (isCameraAnimatingRef.current) {
        return;
      }

      clearMarkerLayers();
    };
  }, [
    clearMarkerLayers,
    compactMarkerUi,
    listings,
    markerListings,
    onOpenAnalysis,
    onSelect,
    selectedMarkerId,
    status,
    visibleListings,
    zoom,
    cameraSettledVersion,
  ]);

  useEffect(() => {
    if (status !== "ready" || !mapInstanceRef.current || !amapNamespaceRef.current?.HeatMap) {
      return;
    }

    const map = mapInstanceRef.current;
    const HeatMapCtor = amapNamespaceRef.current.HeatMap;

    if (!showHeatmap || !heatmapDataset.length || zoom > heatmapConfig.showUntilZoom) {
      safeCall(() => heatmapRef.current?.hide?.());
      return;
    }

    if (!heatmapRef.current && HeatMapCtor) {
      heatmapRef.current = new HeatMapCtor(map, {
        radius: heatmapConfig.radius,
        opacity: heatmapConfig.opacity,
        blur: heatmapConfig.blur,
        gradient: activeHeatmapMetric.gradient,
      });
    }

    safeCall(() =>
      heatmapRef.current?.setOptions?.({
        radius: heatmapConfig.radius,
        opacity: heatmapConfig.opacity,
        blur: heatmapConfig.blur,
        gradient: activeHeatmapMetric.gradient,
      }),
    );
    safeCall(() => heatmapRef.current?.setDataSet?.({ data: heatmapDataset, max: 100 }));
    safeCall(() => heatmapRef.current?.show?.());
  }, [
    activeHeatmapMetric.gradient,
    heatmapConfig.blur,
    heatmapConfig.opacity,
    heatmapConfig.radius,
    heatmapConfig.showUntilZoom,
    heatmapDataset,
    showHeatmap,
    status,
    zoom,
  ]);

  useEffect(() => {
    if (status !== "ready" || !mapInstanceRef.current || !selectedId) {
      return;
    }

    if (lastFocusedSelectionRef.current === selectedId) {
      return;
    }

    const active = listings.find((listing) => listing.id === selectedId);
    if (!active) {
      return;
    }

    const map = mapInstanceRef.current;
    const currentCenter = safeCall(() => map.getCenter?.());
    const startZoom = safeCall(() => map.getZoom?.()) ?? lastZoomRef.current;
    const targetZoom = Math.max(startZoom, compactMarkerUi ? 16.2 : 16.6);
    const focusLiftPixels = compactMarkerUi ? 80 : 64;
    const focusLatOffset = getLatOffsetForScreenPixels(active.lat, targetZoom, focusLiftPixels);
    const targetCenter: [number, number] = [active.lng, active.lat - focusLatOffset];
    const animationToken = cameraAnimationRef.current.token + 1;
    const startCenter: [number, number] = currentCenter
      ? [currentCenter.lng, currentCenter.lat]
      : targetCenter;
    const zoomArcDepth =
      targetZoom > startZoom
        ? clamp((targetZoom - startZoom) * 0.28 + 0.12, 0.12, 0.42)
        : 0;

    if (markerFocusFrameRef.current) {
      window.cancelAnimationFrame(markerFocusFrameRef.current);
      markerFocusFrameRef.current = null;
    }
    clearCameraTimers();

    lastFocusedSelectionRef.current = selectedId;
    isCameraAnimatingRef.current = true;
    cameraAnimationRef.current.token = animationToken;
    cameraAnimationRef.current.phase = "animating";

    const startedAt = performance.now();

    const animateCamera = (now: number) => {
      if (cameraAnimationRef.current.token !== animationToken) {
        return;
      }

      const elapsed = now - startedAt;
      const progress = clamp(elapsed / CAMERA_TIMING.durationMs, 0, 1);
      const easedCenter = easeInOutCubic(progress);
      const easedZoom = easeInOutCubic(progress);
      const zoomArc = Math.sin(Math.PI * progress) * zoomArcDepth;
      const nextCenter: [number, number] = [
        lerp(startCenter[0], targetCenter[0], easedCenter),
        lerp(startCenter[1], targetCenter[1], easedCenter),
      ];
      const nextZoom = lerp(startZoom, targetZoom, easedZoom) - zoomArc;

      if (typeof map.setZoomAndCenter === "function") {
        safeCall(() => map.setZoomAndCenter?.(nextZoom, nextCenter, true));
      } else if (typeof map.setZoom === "function") {
        safeCall(() => map.setZoom?.(nextZoom));
      }

      if (progress < 1) {
        markerFocusFrameRef.current = window.requestAnimationFrame(animateCamera);
        return;
      }

      markerFocusFrameRef.current = null;
      if (typeof map.setZoomAndCenter === "function") {
        safeCall(() => map.setZoomAndCenter?.(targetZoom, targetCenter, true));
      } else if (typeof map.setZoom === "function") {
        safeCall(() => map.setZoom?.(targetZoom));
      }

      cameraAnimationRef.current.commitTimer = window.setTimeout(() => {
        if (cameraAnimationRef.current.token !== animationToken) {
          return;
        }

        finishCameraAnimation(animationToken);
      }, CAMERA_TIMING.commitMs);
    };

    markerFocusFrameRef.current = window.requestAnimationFrame(animateCamera);

    return () => {
      if (markerFocusFrameRef.current) {
        window.cancelAnimationFrame(markerFocusFrameRef.current);
        markerFocusFrameRef.current = null;
      }
      finishCameraAnimation(animationToken);
    };
  }, [clearCameraTimers, compactMarkerUi, finishCameraAnimation, listings, selectedId, status]);

  return (
    <section className="absolute inset-0 h-full">
      <div
        className="absolute inset-0"
        ref={containerRef}
        style={{ height: "100%", width: "100%", touchAction: "none" }}
      />

      {status !== "ready" && (
        <div className="map-fallback absolute inset-0 overflow-hidden">
          <div className="absolute inset-0 bg-[radial-gradient(circle_at_top,_rgba(120,160,138,0.18),_transparent_55%),linear-gradient(180deg,#eff3e7_0%,#e6ede0_100%)]" />
          <div className="pointer-events-none absolute inset-x-4 top-28 z-20 rounded-[24px] glass-panel px-4 py-3 text-sm text-[#264133]">
            <p className="font-semibold text-[#17362a]">地图状态</p>
            <p className="mt-1 leading-6">{mapHint}</p>
            {status === "error" && (
              <p className="mt-2 text-xs leading-5 text-[#5c6f62]">
                当前只使用交互地图，不再降级为静态图。
              </p>
            )}
            <p className="mt-3 text-xs font-semibold tracking-[0.12em] text-[#5c6f62] uppercase">
              排查建议
            </p>
            <div className="mt-2 space-y-1 text-sm leading-6 text-[#355144]">
              <p>1. 高德控制台里的 Key 类型必须是 `Web端(JSAPI)`</p>
              <p>2. 当前访问域名需要加入白名单：`{currentHost || "localhost:3000"}`</p>
              <p>3. `jscode` 必须和这个 JSAPI key 属于同一条记录</p>
            </div>
          </div>
        </div>
      )}

      {!compactMarkerUi && status === "ready" && (
        <div className="absolute right-4 top-24 z-20 flex flex-col items-end gap-3">
          <button
            className="glass-panel flex items-center gap-2 rounded-full px-4 py-3 text-sm font-semibold text-[#17362a] shadow-[0_16px_34px_rgba(14,27,21,0.14)]"
            onClick={() => setAnalysisCollapsed((current) => !current)}
            type="button"
          >
            <span className="inline-flex h-2.5 w-2.5 rounded-full bg-[#17362a]" />
            <span>数据分析</span>
          </button>

          {!analysisCollapsed && (
            <div className="glass-panel w-[320px] overflow-hidden rounded-[24px]">
              <div className="border-b border-white/40 px-4 py-3">
                <p className="text-[11px] font-semibold tracking-[0.16em] text-[#5d6f63] uppercase">
                  数据可视化
                </p>
                <p className="mt-1 text-sm font-medium text-[#17362a]">
                  {activeHeatmapMetric.label}热力图与区域对比
                </p>
              </div>

              <div className="px-4 pb-4 pt-3">
                <div className="flex items-center justify-between gap-3">
                  <p className="text-xs leading-5 text-[#597064]">
                    {activeHeatmapMetric.colorHint}
                  </p>
                  <button
                    className={`rounded-full px-3 py-2 text-xs font-semibold ${
                      showHeatmap
                        ? "bg-[#17362a] text-white"
                        : "border border-[#d6ddd3] bg-white text-[#274236]"
                    }`}
                    onClick={() => onShowHeatmapChange((current) => !current)}
                    type="button"
                  >
                    {showHeatmap ? "关闭" : "打开"}
                  </button>
                </div>

                <div className="mt-3 grid grid-cols-2 gap-2">
                  {HEATMAP_METRICS.map((metric) => (
                    <button
                      className={`rounded-full px-3 py-2 text-xs font-semibold transition ${
                        heatmapMetric === metric.value
                          ? "bg-[#17362a] text-white"
                          : "border border-[#d6ddd3] bg-white/78 text-[#274236]"
                      }`}
                      key={metric.value}
                      onClick={() => onHeatmapMetricChange(metric.value)}
                      type="button"
                    >
                      {metric.label}
                    </button>
                  ))}
                </div>

                <div className="mt-3 rounded-2xl bg-white/58 px-3 py-3">
                  <p className="text-xs font-semibold text-[#17362a]">
                    当前图层：{activeHeatmapMetric.label} · 热力
                  </p>
                  <div
                    className="mt-3 h-2.5 rounded-full"
                    style={{
                      background: `linear-gradient(90deg, ${Object.values(activeHeatmapMetric.gradient).join(", ")})`,
                    }}
                  />
                  <div className="mt-2 flex items-center justify-between text-[11px] font-medium text-[#5c6c62]">
                    <span>{heatmapLegendLabels[0]}</span>
                    <span>{heatmapLegendLabels[1]}</span>
                    <span>{heatmapLegendLabels[2]}</span>
                  </div>
                </div>

                <div className="mt-3 max-h-[42vh] space-y-2 overflow-y-auto pr-1 scrollbar-none">
                  {regionInsightRows.map((item) => {
                    const intensity =
                      regionRange.max === regionRange.min
                        ? 0.48
                        : clamp01(
                            (item.rawValue - regionRange.min) /
                              (regionRange.max - regionRange.min),
                          );

                    return (
                      <div
                        className="overflow-hidden rounded-2xl border border-white/55 bg-white/66"
                        key={item.regionName}
                      >
                        <div className="flex items-center justify-between gap-3 px-3 py-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span
                                className="h-2.5 w-2.5 rounded-full"
                                style={{ backgroundColor: activeHeatmapMetric.accent }}
                              />
                              <p className="truncate text-sm font-semibold text-[#17362a]">
                                {item.regionName}
                              </p>
                            </div>
                            <p className="mt-1 text-xs text-[#5c6c62]">{item.meta}</p>
                          </div>
                          <p className="text-sm font-bold text-[#17362a]">{item.value}</p>
                        </div>
                        <div className="h-1.5 w-full bg-black/4">
                          <div
                            className="h-full rounded-r-full"
                            style={{
                              width: `${22 + intensity * 78}%`,
                              background: `linear-gradient(90deg, ${activeHeatmapMetric.tint}, ${activeHeatmapMetric.accent})`,
                            }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-64 bg-gradient-to-t from-[#edf1e6] via-[#edf1e680] to-transparent" />
    </section>
  );
}
