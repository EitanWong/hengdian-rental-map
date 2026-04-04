"use client";

import {
  startTransition,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { animate, type AnimationPlaybackControls } from "framer-motion";
import type { PointerEvent as ReactPointerEvent, ReactNode } from "react";

import {
  getHeatmapLegendLabels,
  HEATMAP_METRICS,
  MapPanel,
  type HeatmapMetricValue,
} from "@/components/map-panel";
import type { NormalizedListing, SheetState } from "@/lib/domain/listings";

function computeBounds(listings: NormalizedListing[]) {
  if (!listings.length) {
    return {
      minLng: 120.28,
      minLat: 29.12,
      maxLng: 120.37,
      maxLat: 29.2,
    };
  }

  let minLng = Number.POSITIVE_INFINITY;
  let minLat = Number.POSITIVE_INFINITY;
  let maxLng = Number.NEGATIVE_INFINITY;
  let maxLat = Number.NEGATIVE_INFINITY;

  for (const listing of listings) {
    if (listing.lng < minLng) minLng = listing.lng;
    if (listing.lat < minLat) minLat = listing.lat;
    if (listing.lng > maxLng) maxLng = listing.lng;
    if (listing.lat > maxLat) maxLat = listing.lat;
  }

  const paddingLng = 0.01;
  const paddingLat = 0.008;

  return {
    minLng: minLng - paddingLng,
    minLat: minLat - paddingLat,
    maxLng: maxLng + paddingLng,
    maxLat: maxLat + paddingLat,
  };
}

function boundsEqual(
  left: ReturnType<typeof computeBounds>,
  right: ReturnType<typeof computeBounds>,
) {
  return (
    left.minLng === right.minLng &&
    left.minLat === right.minLat &&
    left.maxLng === right.maxLng &&
    left.maxLat === right.maxLat
  );
}

const VIRTUAL_ROW_HEIGHT = 92;
const VIRTUAL_OVERSCAN = 4;
const PRICE_PRESETS = [
  { value: "", label: "价格不限", min: "", max: "" },
  { value: "0-800", label: "800以下", min: "0", max: "800" },
  { value: "800-1200", label: "800-1200", min: "800", max: "1200" },
  { value: "1200-1800", label: "1200-1800", min: "1200", max: "1800" },
  { value: "1800-2600", label: "1800-2600", min: "1800", max: "2600" },
  { value: "2600-999999", label: "2600以上", min: "2600", max: "" },
] as const;
const SHEET_HEIGHT_RATIOS: Record<SheetState, number> = {
  collapsed: 150,
  mid: 0.54,
  expanded: 0.78,
};
const MOBILE_SHEET_HEADER_HEIGHT = 146;

function getSheetHeightPx(state: SheetState) {
  if (typeof window === "undefined") {
    return state === "collapsed" ? 150 : state === "mid" ? 520 : 760;
  }

  const value = SHEET_HEIGHT_RATIOS[state];
  return typeof value === "number" && value > 1 ? value : Math.round(window.innerHeight * value);
}

function FilterControls({
  query,
  setQuery,
  region,
  setRegion,
  regions,
  pricePreset,
  setPricePreset,
  elevatorFilter,
  setElevatorFilter,
  decorationFilter,
  setDecorationFilter,
  decorationOptions,
  floorBandFilter,
  setFloorBandFilter,
  riskFilter,
  setRiskFilter,
  orientationFilter,
  setOrientationFilter,
  orientationOptions,
  isLoading,
  filteredCount,
  serverCount,
  onClearSelection,
  onResetFilters,
  compact = false,
}: {
  query: string;
  setQuery: (value: string) => void;
  region: string;
  setRegion: (value: string) => void;
  regions: string[];
  pricePreset: (typeof PRICE_PRESETS)[number]["value"];
  setPricePreset: (value: (typeof PRICE_PRESETS)[number]["value"]) => void;
  elevatorFilter: "" | "has" | "no";
  setElevatorFilter: (value: "" | "has" | "no") => void;
  decorationFilter: string;
  setDecorationFilter: (value: string) => void;
  decorationOptions: string[];
  floorBandFilter: string;
  setFloorBandFilter: (value: string) => void;
  riskFilter: string;
  setRiskFilter: (value: string) => void;
  orientationFilter: string;
  setOrientationFilter: (value: string) => void;
  orientationOptions: string[];
  isLoading: boolean;
  filteredCount: number;
  serverCount: number;
  onClearSelection: () => void;
  onResetFilters: () => void;
  compact?: boolean;
}) {
  const fieldClass = compact
    ? "h-9 rounded-2xl border border-[#d8dfd5] bg-[#f8faf7] px-3 text-[13px] outline-none"
    : "h-10 rounded-2xl border border-[#d8dfd5] bg-[#f8faf7] px-3 text-sm outline-none";

  return (
    <div className={compact ? "space-y-2" : "space-y-2.5"}>
      <input
        className={`w-full rounded-2xl border border-[#d8dfd5] bg-[#f8faf7] outline-none ${
          compact ? "h-10 px-3.5 text-[13px]" : "h-11 px-4 text-sm"
        }`}
        onChange={(event) => setQuery(event.target.value)}
        placeholder="搜标题、小区、地址、户型"
        value={query}
      />

      <div className={`grid grid-cols-2 ${compact ? "gap-1.5" : "gap-2"}`}>
        <select className={fieldClass} onChange={(event) => setRegion(event.target.value)} value={region}>
          <option value="">全部区域</option>
          {regions.map((item) => (
            <option key={item} value={item}>
              {item}
            </option>
          ))}
        </select>
        <select
          className={fieldClass}
          onChange={(event) =>
            setPricePreset(event.target.value as (typeof PRICE_PRESETS)[number]["value"])
          }
          value={pricePreset}
        >
          {PRICE_PRESETS.map((item) => (
            <option key={item.value || "all"} value={item.value}>
              {item.label}
            </option>
          ))}
        </select>
      </div>

      <div className={`grid grid-cols-3 ${compact ? "gap-1.5" : "gap-2"}`}>
        <select
          className={fieldClass}
          onChange={(event) => setElevatorFilter(event.target.value as "" | "has" | "no")}
          value={elevatorFilter}
        >
          <option value="">电梯</option>
          <option value="has">有电梯</option>
          <option value="no">无电梯</option>
        </select>
        <select className={fieldClass} onChange={(event) => setDecorationFilter(event.target.value)} value={decorationFilter}>
          <option value="">装修</option>
          {decorationOptions.map((item) => (
            <option key={item} value={item}>
              {item}
            </option>
          ))}
        </select>
        <select className={fieldClass} onChange={(event) => setFloorBandFilter(event.target.value)} value={floorBandFilter}>
          <option value="">楼层</option>
          <option value="low">低层</option>
          <option value="mid">中层</option>
          <option value="high">高层</option>
          <option value="basement">地下</option>
        </select>
        <select className={fieldClass} onChange={(event) => setRiskFilter(event.target.value)} value={riskFilter}>
          <option value="">风险</option>
          <option value="low">低风险</option>
          <option value="medium">中风险</option>
          <option value="high">高风险</option>
        </select>
        <select
          className={`col-span-2 rounded-2xl border border-[#d8dfd5] bg-[#f8faf7] px-3 outline-none ${
            compact ? "h-9 text-[13px]" : "h-10 text-sm"
          }`}
          onChange={(event) => setOrientationFilter(event.target.value)}
          value={orientationFilter}
        >
          <option value="">朝向不限</option>
          {orientationOptions.map((item) => (
            <option key={item} value={item}>
              {item}
            </option>
          ))}
        </select>
      </div>

      <div className={`border-t border-[#edf1ea] ${compact ? "pt-2" : "pt-2"} space-y-2`}>
        <span className="block text-[11px] text-[#5c6a61]">
          {isLoading ? "正在查询…" : `筛后 ${filteredCount} 套 / 返回 ${serverCount} 套`}
        </span>
        <div className="flex items-center gap-2">
          <button
            className={`rounded-full border border-[#d6ddd3] font-medium text-[#274236] ${
              compact ? "px-3 py-1.5 text-[11px]" : "px-3 py-1.5 text-[12px]"
            }`}
            onClick={onClearSelection}
            type="button"
          >
            取消选中
          </button>
          <button
            className={`rounded-full bg-[#17362a] font-medium text-white ${
              compact ? "px-3 py-1.5 text-[11px]" : "px-3 py-1.5 text-[12px]"
            }`}
            onClick={onResetFilters}
            type="button"
          >
            清空
          </button>
        </div>
      </div>
    </div>
  );
}

function ListingVirtualList({
  listings,
  selectedId,
  onSelect,
  listHeight,
  viewportHeight,
  listScrollTop,
  setListScrollTop,
}: {
  listings: NormalizedListing[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  listHeight: number | string;
  viewportHeight?: number;
  listScrollTop: number;
  setListScrollTop: (value: number) => void;
}) {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const measuredHeight = typeof listHeight === "number" ? listHeight : (viewportHeight ?? 520);
  const totalHeight = listings.length * VIRTUAL_ROW_HEIGHT;
  const startIndex = Math.max(0, Math.floor(listScrollTop / VIRTUAL_ROW_HEIGHT) - VIRTUAL_OVERSCAN);
  const visibleCount = Math.ceil(measuredHeight / VIRTUAL_ROW_HEIGHT) + VIRTUAL_OVERSCAN * 2;
  const endIndex = Math.min(listings.length, startIndex + visibleCount);
  const virtualItems = listings.slice(startIndex, endIndex);

  useEffect(() => {
    const node = scrollContainerRef.current;

    if (!node) {
      return;
    }

    if (Math.abs(node.scrollTop - listScrollTop) < 2) {
      return;
    }

    node.scrollTop = listScrollTop;
  }, [listScrollTop]);

  return (
    <div
      className="min-h-0 overflow-y-auto"
      onScroll={(event) => setListScrollTop(event.currentTarget.scrollTop)}
      ref={scrollContainerRef}
      style={{ height: listHeight }}
    >
      <div className="relative p-3" style={{ height: totalHeight || "auto" }}>
        {virtualItems.map((listing, index) => (
          <div
            className="absolute inset-x-3"
            key={listing.id}
            style={{ top: (startIndex + index) * VIRTUAL_ROW_HEIGHT }}
          >
            <ListingRow
              listing={listing}
              onSelect={onSelect}
              selected={listing.id === selectedId}
            />
          </div>
        ))}
        {!listings.length && (
          <div className="rounded-[22px] border border-dashed border-[#d7ddd5] bg-white px-4 py-8 text-center text-sm text-[#5e6c63]">
            当前条件下没有结果，换个筛选条件试试。
          </div>
        )}
      </div>
    </div>
  );
}

function ListingRow({
  listing,
  selected,
  onSelect,
}: {
  listing: NormalizedListing;
  selected: boolean;
  onSelect: (id: string) => void;
}) {
  return (
    <article
      className={`group relative overflow-hidden rounded-[22px] border px-3 py-3 transition-[transform,box-shadow,border-color,background-color] duration-200 ${
        selected
          ? "border-[#b8d2c1] bg-[linear-gradient(180deg,rgba(247,251,247,0.98)_0%,rgba(238,246,239,0.98)_100%)] text-[#132018] shadow-[0_22px_40px_rgba(27,54,42,0.12)] ring-1 ring-[#d8e8dc]"
          : "border-[#e3e8df] bg-white/94 text-[#132018] shadow-[0_8px_18px_rgba(17,32,25,0.05)] hover:-translate-y-0.5 hover:border-[#d6e0d7] hover:shadow-[0_14px_28px_rgba(17,32,25,0.08)]"
      }`}
      onClick={() => onSelect(listing.id)}
      role="button"
      tabIndex={0}
    >
      <div
        className={`absolute inset-y-3 left-0 w-[4px] rounded-r-full transition-all ${
          selected ? "bg-[linear-gradient(180deg,#1d5a3f_0%,#69a37f_100%)] opacity-100" : "opacity-0"
        }`}
      />
      <div
        className={`pointer-events-none absolute inset-x-0 top-0 h-px transition-opacity ${
          selected ? "bg-[linear-gradient(90deg,transparent,#4e8a69,transparent)] opacity-100" : "opacity-0"
        }`}
      />
      <div className="flex items-center gap-3">
        <div className="shrink-0">
          <p className={`text-lg font-semibold leading-none ${selected ? "text-[#17362a]" : ""}`}>
            ¥{listing.price}
          </p>
          <p className={`mt-1 text-[11px] ${selected ? "text-[#547062]" : "text-[#58685f]"}`}>
            {listing.area}㎡
          </p>
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h2 className="truncate text-[13px] font-semibold leading-5">
              {listing.community || listing.title}
            </h2>
            <span
              className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                selected
                  ? "border border-[#cfe0d3] bg-white/78 text-[#204032]"
                  : "bg-[#eef3ed] text-[#244233]"
              }`}
            >
              {listing.score}分
            </span>
          </div>
          <p className={`mt-1 truncate text-[12px] ${selected ? "text-[#2e473a]" : "text-[#39483f]"}`}>
            {listing.roomType} · {listing.region} · {listing.floor.label} · {listing.orientation}
          </p>
          <p className={`mt-1 truncate text-[11px] ${selected ? "text-[#6a8174]" : "text-[#6a776f]"}`}>
            {listing.address}
          </p>
        </div>
        <div className="shrink-0">
          <a
            className={`inline-flex min-h-[40px] items-center justify-center rounded-full border px-4 text-[12px] font-semibold tracking-[0.01em] transition ${
              selected
                ? "border-[#c9dbce] bg-white/86 text-[#17362a] shadow-[0_10px_20px_rgba(36,74,56,0.10)] hover:bg-white"
                : "border-[#dbe4db] bg-[#f7f9f5] text-[#17362a] shadow-[0_8px_16px_rgba(15,27,21,0.06)] hover:border-[#cdd9cf] hover:bg-[#eef3ed]"
            }`}
            href={listing.sourceUrl}
            onClick={(event) => {
              event.stopPropagation();
            }}
            rel="noreferrer"
            target="_blank"
          >
            <span>查看</span>
            <span
              aria-hidden="true"
              className={`ml-1.5 text-[13px] transition-transform ${
                selected ? "translate-x-0.5" : "group-hover:translate-x-0.5"
              }`}
            >
              ↗
            </span>
          </a>
        </div>
        <div className="hidden shrink-0 md:flex md:flex-wrap md:justify-end md:gap-1">
          {listing.tags.slice(0, 2).map((tag) => (
            <span
              className={`rounded-full px-2 py-1 text-[10px] font-medium ${
                selected
                  ? "border border-[#d4e4d8] bg-white/68 text-[#365446]"
                  : "bg-[#eef3ed] text-[#375446]"
              }`}
              key={tag}
            >
              {tag}
            </span>
          ))}
        </div>
      </div>
    </article>
  );
}

function DrawerCard({
  title,
  subtitle,
  collapsed,
  onToggle,
  children,
  className = "",
  bodyClassName = "",
  collapsedBodyClassName = "",
}: {
  title: string;
  subtitle: string;
  collapsed: boolean;
  onToggle: () => void;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
  collapsedBodyClassName?: string;
}) {
  return (
    <div className={`glass-panel flex flex-col overflow-hidden rounded-[28px] ${className}`}>
      <div
        className="cursor-ns-resize px-4 py-3"
        onClick={onToggle}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            onToggle();
          }
        }}
        role="button"
        tabIndex={0}
      >
        <div className="mx-auto h-1.5 w-12 rounded-full bg-[#cfd8ce]" />
        <p className="mt-3 text-[11px] font-semibold tracking-[0.14em] text-[#66786e] uppercase">
          {subtitle}
        </p>
        <p className="mt-1 text-base font-semibold text-[#132018]">{title}</p>
      </div>
      <div
        className={`min-h-0 border-t border-[#e7ede6] transition-[max-height,opacity] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
          collapsed ? `max-h-[220px] opacity-95 ${collapsedBodyClassName}` : `max-h-[1200px] opacity-100 ${bodyClassName}`
        }`}
      >
        {children}
      </div>
    </div>
  );
}

function AnalysisControls({
  listings,
  mapZoom,
  heatmapMetric,
  setHeatmapMetric,
  showHeatmap,
  setShowHeatmap,
}: {
  listings: NormalizedListing[];
  mapZoom: number;
  heatmapMetric: HeatmapMetricValue;
  setHeatmapMetric: (value: HeatmapMetricValue) => void;
  showHeatmap: boolean;
  setShowHeatmap: (value: boolean | ((current: boolean) => boolean)) => void;
}) {
  const activeMetric =
    HEATMAP_METRICS.find((metric) => metric.value === heatmapMetric) ?? HEATMAP_METRICS[0];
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
      current.totalScore += listing.score;
      current.count += 1;
      grouped.set(listing.region, current);
    }

    return Array.from(grouped.entries())
      .map(([regionName, value]) => {
        const averagePrice = Math.round(value.totalPrice / Math.max(value.count, 1));
        const averageArea = Math.round(value.totalArea / Math.max(value.count, 1));
        const averageScore = Math.round(value.totalScore / Math.max(value.count, 1));
        let rawValue = averagePrice;
        let valueLabel = `¥${averagePrice}`;
        let meta = `${value.count} 套 · 均分 ${averageScore}`;

        if (heatmapMetric === "area") {
          rawValue = averageArea;
          valueLabel = `${averageArea}㎡`;
        } else if (heatmapMetric === "count") {
          rawValue = value.count;
          valueLabel = `${value.count}套`;
          meta = `均价 ¥${averagePrice} · 均分 ${averageScore}`;
        } else if (heatmapMetric === "score") {
          rawValue = averageScore;
          valueLabel = `${averageScore}分`;
          meta = `${value.count} 套 · 均价 ¥${averagePrice}`;
        }

        return { regionName, rawValue, valueLabel, meta };
      })
      .sort((a, b) => b.rawValue - a.rawValue);
  }, [heatmapMetric, listings]);
  const range = useMemo(() => {
    const values = regionStats.map((item) => item.rawValue);
    return {
      min: Math.min(...values, 0),
      max: Math.max(...values, 1),
    };
  }, [regionStats]);
  const legendLabels = useMemo(
    () =>
      getHeatmapLegendLabels({
        listings,
        zoom: mapZoom,
        metric: heatmapMetric,
      }),
    [heatmapMetric, listings, mapZoom],
  );
  const analysisMode = "热力";

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-3 rounded-[22px] bg-white/60 px-3.5 py-3">
        <div>
          <p className="text-[11px] font-semibold tracking-[0.14em] text-[#66786e] uppercase">
            数据分析
          </p>
          <p className="mt-1 text-sm font-semibold text-[#17362a]">
            {activeMetric.label}{analysisMode}图层
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            className={`rounded-full px-3 py-2 text-[11px] font-semibold ${
              showHeatmap
                ? "bg-[#17362a] text-white"
                : "border border-[#d6ddd3] bg-white text-[#274236]"
            }`}
            onClick={() => setShowHeatmap((current) => !current)}
            type="button"
          >
            {showHeatmap ? "关闭" : "打开"}
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-1.5">
        {HEATMAP_METRICS.map((metric) => (
          <button
            className={`rounded-full px-3 py-2 text-[12px] font-semibold transition ${
              heatmapMetric === metric.value
                ? "bg-[#17362a] text-white"
                : "border border-[#d6ddd3] bg-[#f8faf7] text-[#274236]"
            }`}
            key={metric.value}
            onClick={() => setHeatmapMetric(metric.value)}
            type="button"
          >
            {metric.label}
          </button>
        ))}
      </div>

      <div className="rounded-[22px] bg-white/60 px-3.5 py-3">
        <p className="text-[12px] font-semibold text-[#17362a]">
          当前图层：{activeMetric.label} · {analysisMode}
        </p>
        <p className="mt-1 text-[12px] leading-5 text-[#597064]">{activeMetric.colorHint}</p>
        <div
          className="mt-3 h-2.5 rounded-full"
          style={{
            background: `linear-gradient(90deg, ${Object.values(activeMetric.gradient).join(", ")})`,
          }}
        />
        <div className="mt-2 flex items-center justify-between text-[11px] font-medium text-[#5c6c62]">
          <span>{legendLabels[0]}</span>
          <span>{legendLabels[1]}</span>
          <span>{legendLabels[2]}</span>
        </div>
      </div>

      <div className="space-y-2">
        {regionStats.map((item) => {
          const intensity =
            range.max === range.min
              ? 0.48
              : Math.max(0, Math.min(1, (item.rawValue - range.min) / (range.max - range.min)));

          return (
            <div
              className="overflow-hidden rounded-[20px] border border-white/60 bg-white/68"
              key={item.regionName}
            >
              <div className="flex items-center justify-between gap-3 px-3 py-2.5">
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-[#17362a]">{item.regionName}</p>
                  <p className="mt-1 text-[11px] text-[#5c6c62]">{item.meta}</p>
                </div>
                <p className="text-sm font-bold text-[#17362a]">{item.valueLabel}</p>
              </div>
              <div className="h-1.5 w-full bg-black/4">
                <div
                  className="h-full rounded-r-full"
                  style={{
                    width: `${22 + intensity * 78}%`,
                    background: `linear-gradient(90deg, ${activeMetric.tint}, ${activeMetric.accent})`,
                  }}
                />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function HomeShell({
  initialListings,
}: {
  initialListings: NormalizedListing[];
}) {
  const initialListingMeta = useMemo(() => {
    const regionSet = new Set<string>();
    const decorationSet = new Set<string>();
    const orientationSet = new Set<string>();

    for (const listing of initialListings) {
      regionSet.add(listing.region);
      if (listing.decoration) {
        decorationSet.add(listing.decoration);
      }
      if (listing.orientation) {
        orientationSet.add(listing.orientation);
      }
    }

    return {
      bounds: computeBounds(initialListings),
      regions: Array.from(regionSet).sort(),
      decorationOptions: Array.from(decorationSet).sort(),
      orientationOptions: Array.from(orientationSet).sort(),
    };
  }, [initialListings]);
  const [hasMounted, setHasMounted] = useState(false);
  const [serverListings, setServerListings] = useState(initialListings);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [region, setRegion] = useState("");
  const [pricePreset, setPricePreset] = useState<(typeof PRICE_PRESETS)[number]["value"]>("");
  const [elevatorFilter, setElevatorFilter] = useState<"" | "has" | "no">("");
  const [decorationFilter, setDecorationFilter] = useState("");
  const [floorBandFilter, setFloorBandFilter] = useState("");
  const [riskFilter, setRiskFilter] = useState("");
  const [orientationFilter, setOrientationFilter] = useState("");
  const [bounds, setBounds] = useState(() => initialListingMeta.bounds);
  const [mapZoom, setMapZoom] = useState(13.5);
  const [isLoading, setIsLoading] = useState(false);
  const [sheetListScrollTop, setSheetListScrollTop] = useState(0);
  const [handoffListingId, setHandoffListingId] = useState<string | null>(null);
  const [sheetTab, setSheetTab] = useState<"list" | "filter" | "analysis">("list");
  const [sheetState, setSheetState] = useState<SheetState>("mid");
  const [sheetDragHeight, setSheetDragHeight] = useState<number>(() => getSheetHeightPx("mid"));
  const [showHeatmap, setShowHeatmap] = useState(true);
  const [heatmapMetric, setHeatmapMetric] = useState<HeatmapMetricValue>("price");
  const [desktopFilterCollapsed, setDesktopFilterCollapsed] = useState(false);
  const [desktopListCollapsed, setDesktopListCollapsed] = useState(false);
  const requestTimerRef = useRef<number | null>(null);
  const lastRequestKeyRef = useRef("");
  const sheetDragStartYRef = useRef(0);
  const sheetDragStartHeightRef = useRef(0);
  const sheetDragLastYRef = useRef(0);
  const sheetDragLastTimeRef = useRef(0);
  const sheetDragVelocityRef = useRef(0);
  const sheetHeightRef = useRef(getSheetHeightPx("mid"));
  const sheetAnimationRef = useRef<AnimationPlaybackControls | null>(null);
  const sheetIsDraggingRef = useRef(false);
  const sheetDragPendingHeightRef = useRef<number | null>(null);
  const sheetDragFrameRef = useRef<number | null>(null);
  const sheetDidDragRef = useRef(false);
  const activePricePreset = useMemo(
    () => PRICE_PRESETS.find((item) => item.value === pricePreset) ?? PRICE_PRESETS[0],
    [pricePreset],
  );
  const minPrice = activePricePreset.min;
  const maxPrice = activePricePreset.max;
  const filterKey = useMemo(
    () =>
      [query.trim(), region, pricePreset].join("|"),
    [pricePreset, query, region],
  );
  const regions = initialListingMeta.regions;
  const decorationOptions = initialListingMeta.decorationOptions;
  const orientationOptions = initialListingMeta.orientationOptions;
  const filteredListings = useMemo(
    () =>
      serverListings.filter((listing) => {
        if (elevatorFilter === "has" && !listing.isElevator) return false;
        if (elevatorFilter === "no" && listing.isElevator) return false;
        if (decorationFilter && listing.decoration !== decorationFilter) return false;
        if (floorBandFilter && listing.floor.band !== floorBandFilter) return false;
        if (riskFilter && listing.riskLevel !== riskFilter) return false;
        if (orientationFilter && listing.orientation !== orientationFilter) return false;
        return true;
      }),
    [
      decorationFilter,
      elevatorFilter,
      floorBandFilter,
      orientationFilter,
      riskFilter,
      serverListings,
    ],
  );
  const deferredFilteredListings = useDeferredValue(filteredListings);
  const selectedListing =
    selectedId
      ? filteredListings.find((listing) => listing.id === selectedId) ?? null
      : null;
  const handoffOpen = Boolean(
    selectedListing && handoffListingId && handoffListingId === selectedListing.id,
  );
  const activeSheetHeight = `${sheetDragHeight}px`;
  const activeSheetHeightValue = sheetDragHeight;
  const mobileViewportHeight = Math.max(
    180,
    activeSheetHeightValue - MOBILE_SHEET_HEADER_HEIGHT - 32,
  );

  const animateSheetTo = useCallback((nextHeight: number, velocity = 0) => {
    sheetAnimationRef.current?.stop();
    sheetAnimationRef.current = animate(sheetHeightRef.current, nextHeight, {
      type: "spring",
      stiffness: 320,
      damping: 32,
      mass: 0.92,
      velocity,
      onUpdate: (latest) => {
        sheetHeightRef.current = latest;
        setSheetDragHeight(latest);
      },
    });
  }, []);

  const alignSelectionInList = useCallback(
    (nextSelectedId: string | null, sourceListings: NormalizedListing[]) => {
      if (!nextSelectedId) {
        return;
      }

      const selectedIndex = sourceListings.findIndex((listing) => listing.id === nextSelectedId);

      if (selectedIndex < 0) {
        return;
      }

      const isDesktop = typeof window !== "undefined" && window.innerWidth >= 1024;
      const viewportForSelection = isDesktop
        ? desktopListCollapsed
          ? 220
          : 560
        : mobileViewportHeight;
      const targetTop = Math.max(
        0,
        selectedIndex * VIRTUAL_ROW_HEIGHT - Math.max(0, viewportForSelection * 0.32),
      );

      setSheetListScrollTop(targetTop);
    },
    [desktopListCollapsed, mobileViewportHeight],
  );

  const handleSelectListing = useCallback(
    (
      nextSelectedId: string | null,
      options?: {
        alignInList?: boolean;
      },
    ) => {
      setSelectedId(nextSelectedId);
      if (nextSelectedId) {
        setSheetTab("list");
        setSheetState((current) => (current === "collapsed" ? "mid" : current));
      }
      if (options?.alignInList ?? false) {
        alignSelectionInList(nextSelectedId, filteredListings);
      }
    },
    [alignSelectionInList, filteredListings],
  );

  const fetchListings = useCallback(
    (options?: { immediate?: boolean }) => {
      const params = new URLSearchParams();

      if (query.trim()) params.set("q", query.trim());
      if (region) params.set("region", region);
      if (minPrice.trim()) params.set("minPrice", minPrice.trim());
      if (maxPrice.trim()) params.set("maxPrice", maxPrice.trim());
      params.set("limit", "4000");
      const requestKey = params.toString();

      if (requestKey === lastRequestKeyRef.current) {
        return;
      }

      const run = () => {
        lastRequestKeyRef.current = requestKey;
        setIsLoading(true);
        void fetch(`/api/listings?${requestKey}`)
          .then(async (response) => {
            if (!response.ok) {
              throw new Error("Failed to fetch listings.");
            }

            return (await response.json()) as NormalizedListing[];
          })
          .then((payload) => {
            startTransition(() => {
              setServerListings(payload);
            });
          })
          .finally(() => {
            setIsLoading(false);
          });
      };

      if (requestTimerRef.current) {
        window.clearTimeout(requestTimerRef.current);
      }

      if (options?.immediate) {
        run();
        return;
      }

      requestTimerRef.current = window.setTimeout(run, 180);
    },
    [maxPrice, minPrice, query, region],
  );

  useEffect(() => {
    return () => {
      if (requestTimerRef.current) {
        window.clearTimeout(requestTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    fetchListings({ immediate: true });
  }, [fetchListings, filterKey]);

  const handleViewportChange = useCallback(
    (nextBounds: typeof bounds) => {
      setBounds((current) =>
        boundsEqual(current, nextBounds) ? current : nextBounds,
      );
    },
    [],
  );

  const resetFilters = useCallback(() => {
    setQuery("");
    setRegion("");
    setPricePreset("");
    setElevatorFilter("");
    setDecorationFilter("");
    setFloorBandFilter("");
    setRiskFilter("");
    setOrientationFilter("");
    setBounds(initialListingMeta.bounds);
  }, [initialListingMeta.bounds]);

  const handleSheetPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      sheetAnimationRef.current?.stop();
      sheetIsDraggingRef.current = true;
      sheetDragStartYRef.current = event.clientY;
      sheetDragStartHeightRef.current = sheetHeightRef.current;
      sheetDragLastYRef.current = event.clientY;
      sheetDragLastTimeRef.current = performance.now();
      sheetDragVelocityRef.current = 0;
      sheetDidDragRef.current = false;
      event.currentTarget.setPointerCapture(event.pointerId);
    },
    [],
  );

  const handleSheetPointerMove = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) {
      return;
    }

    const delta = sheetDragStartYRef.current - event.clientY;
    const minHeight = getSheetHeightPx("collapsed");
    const maxHeight = getSheetHeightPx("expanded");
    const rawHeight = sheetDragStartHeightRef.current + delta;
    const now = performance.now();
    const elapsed = Math.max(16, now - sheetDragLastTimeRef.current);
    sheetDragVelocityRef.current = (sheetDragLastYRef.current - event.clientY) / elapsed;
    sheetDragLastYRef.current = event.clientY;
    sheetDragLastTimeRef.current = now;
    if (Math.abs(delta) > 6) {
      sheetDidDragRef.current = true;
    }
    let nextHeight = rawHeight;

    if (rawHeight > maxHeight) {
      nextHeight = maxHeight + Math.min(110, (rawHeight - maxHeight) * 0.24);
    } else if (rawHeight < minHeight) {
      nextHeight = minHeight - Math.min(48, (minHeight - rawHeight) * 0.16);
    }

    sheetDragPendingHeightRef.current = nextHeight;
    if (!sheetDragFrameRef.current) {
      sheetDragFrameRef.current = window.requestAnimationFrame(() => {
        sheetDragFrameRef.current = null;
        const nextHeight = sheetDragPendingHeightRef.current ?? sheetHeightRef.current;
        sheetHeightRef.current = nextHeight;
        setSheetDragHeight(nextHeight);
      });
    }
  }, []);

  const handleSheetPointerEnd = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (!event.currentTarget.hasPointerCapture(event.pointerId)) {
        return;
      }

      event.currentTarget.releasePointerCapture(event.pointerId);
      sheetIsDraggingRef.current = false;
      const finalHeight = sheetHeightRef.current;
      const states: SheetState[] = ["collapsed", "mid", "expanded"];
      let nextState = states.reduce((closest, current) => {
        const currentDistance = Math.abs(getSheetHeightPx(current) - finalHeight);
        const closestDistance = Math.abs(getSheetHeightPx(closest) - finalHeight);
        return currentDistance < closestDistance ? current : closest;
      }, "mid" as SheetState);

      if (sheetDragVelocityRef.current > 0.55) {
        nextState =
          finalHeight >= getSheetHeightPx("mid") ? "expanded" : "mid";
      } else if (sheetDragVelocityRef.current < -0.55) {
        nextState =
          finalHeight <= getSheetHeightPx("mid") ? "collapsed" : "mid";
      }

      setSheetState(nextState);
      sheetDragPendingHeightRef.current = null;
      animateSheetTo(
        getSheetHeightPx(nextState),
        Math.max(-180, Math.min(180, sheetDragVelocityRef.current * 180)),
      );
    },
    [animateSheetTo],
  );

  const handleSheetHandleClick = useCallback(() => {
    if (sheetDidDragRef.current) {
      sheetDidDragRef.current = false;
      return;
    }

    setSheetState((current) =>
      current === "collapsed" ? "mid" : current === "mid" ? "expanded" : "collapsed",
    );
  }, []);

  useEffect(() => {
    if (sheetIsDraggingRef.current) {
      return;
    }

    animateSheetTo(getSheetHeightPx(sheetState));
  }, [animateSheetTo, sheetState]);

  const activeSheetPanel = (() => {
    if (sheetState === "collapsed") {
      return null;
    }

    if (sheetTab === "filter") {
      return (
        <div className="ios-panel-enter min-h-0 flex-1 overflow-y-auto overscroll-contain pr-1 scrollbar-none">
          <FilterControls
            compact
            decorationFilter={decorationFilter}
            decorationOptions={decorationOptions}
            elevatorFilter={elevatorFilter}
            filteredCount={filteredListings.length}
            floorBandFilter={floorBandFilter}
            isLoading={isLoading}
            onClearSelection={() => handleSelectListing(null)}
            onResetFilters={resetFilters}
            orientationFilter={orientationFilter}
            orientationOptions={orientationOptions}
            pricePreset={pricePreset}
            query={query}
            region={region}
            regions={regions}
            riskFilter={riskFilter}
            serverCount={serverListings.length}
            setDecorationFilter={setDecorationFilter}
            setElevatorFilter={setElevatorFilter}
            setFloorBandFilter={setFloorBandFilter}
            setOrientationFilter={setOrientationFilter}
            setPricePreset={setPricePreset}
            setQuery={setQuery}
            setRegion={setRegion}
            setRiskFilter={setRiskFilter}
          />
        </div>
      );
    }

    if (sheetTab === "analysis") {
      return (
        <div className="ios-panel-enter min-h-0 flex-1 overflow-y-auto overscroll-contain pr-1 scrollbar-none">
          <AnalysisControls
            heatmapMetric={heatmapMetric}
            listings={deferredFilteredListings}
            mapZoom={mapZoom}
            setHeatmapMetric={setHeatmapMetric}
            setShowHeatmap={setShowHeatmap}
            showHeatmap={showHeatmap}
          />
        </div>
      );
    }

    return (
      <div className="ios-panel-enter min-h-0 flex-1">
        <ListingVirtualList
          listHeight="100%"
          listScrollTop={sheetListScrollTop}
          listings={deferredFilteredListings}
          onSelect={(id) => handleSelectListing(id)}
          selectedId={selectedId}
          setListScrollTop={setSheetListScrollTop}
          viewportHeight={mobileViewportHeight}
        />
      </div>
    );
  })();

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      setHasMounted(true);
    });

    return () => {
      window.cancelAnimationFrame(frame);
      sheetAnimationRef.current?.stop();
      if (sheetDragFrameRef.current) {
        window.cancelAnimationFrame(sheetDragFrameRef.current);
      }
    };
  }, []);

  if (!hasMounted) {
    return (
      <main className="min-h-screen bg-[#f6f5ef] text-[#132018]">
        <div className="relative min-h-[100svh] overflow-hidden">
          <div className="absolute inset-0 bg-[radial-gradient(circle_at_top,_rgba(120,160,138,0.18),_transparent_55%),linear-gradient(180deg,#eff3e7_0%,#e6ede0_100%)]" />
          <div className="pointer-events-none absolute inset-x-3 top-3 z-20">
            <div className="glass-panel pointer-events-auto rounded-[28px] px-4 py-3">
              <p className="text-[11px] font-semibold tracking-[0.18em] text-[#6c7a71] uppercase">
                Hengdian Living Map
              </p>
              <h1 className="mt-1 text-xl font-semibold tracking-tight text-[#122019]">
                地图找房
              </h1>
              <p className="mt-1.5 text-sm leading-5 text-[#58685f]">
                正在加载地图与底部卡片…
              </p>
            </div>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-[#f6f5ef] text-[#132018]">
      <section className="relative min-h-[100svh] overflow-hidden lg:hidden">
        <div className="absolute inset-0">
          <MapPanel
            bottomInset={sheetDragHeight}
            heatmapMetric={heatmapMetric}
            initialBounds={bounds}
            listings={deferredFilteredListings}
            onSelect={(id) => handleSelectListing(id, { alignInList: true })}
            onHeatmapMetricChange={setHeatmapMetric}
            onShowHeatmapChange={setShowHeatmap}
            onViewportChange={handleViewportChange}
            onZoomChange={setMapZoom}
            selectedId={selectedId}
            showHeatmap={showHeatmap}
          />
        </div>

        <div className="pointer-events-none absolute inset-x-3 top-3 z-20 flex items-start justify-between gap-3 lg:left-4 lg:right-4">
          <div className="glass-panel pointer-events-auto rounded-[28px] px-4 py-3">
            <p className="text-[10px] font-semibold tracking-[0.18em] text-[#6c7a71] uppercase">
              Hengdian Living Map
            </p>
            <p className="mt-1 text-base font-semibold text-[#122019]">地图找房</p>
          </div>
          <div className="glass-panel pointer-events-auto rounded-full px-3 py-2 text-[12px] font-semibold text-[#284437]">
            {isLoading ? "查询中" : `${filteredListings.length} 套`}
          </div>
        </div>

        <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 flex justify-center px-3 pb-3">
          <div
            className="glass-panel pointer-events-auto flex w-full max-w-[680px] flex-col overflow-hidden rounded-[32px]"
            style={{ height: activeSheetHeight }}
          >
            <div className="px-4 pt-3">
              <div
                className="cursor-ns-resize touch-none"
                onClick={handleSheetHandleClick}
                onPointerCancel={handleSheetPointerEnd}
                onPointerDown={handleSheetPointerDown}
                onPointerMove={handleSheetPointerMove}
                onPointerUp={handleSheetPointerEnd}
              >
                <div
                  className="mx-auto flex w-24 justify-center py-1"
                  role="button"
                  tabIndex={0}
                >
                  <div className="h-1.5 w-12 rounded-full bg-[#cfd8ce]" />
                </div>
                <div className="mt-3 flex items-center justify-between gap-3">
                  <div>
                    <p className="text-[11px] font-semibold tracking-[0.14em] text-[#66786e] uppercase">
                      Bottom Sheet
                    </p>
                    <p className="mt-1 text-base font-semibold text-[#132018]">地图找房</p>
                  </div>
                  <div className="rounded-full bg-[#eef3ed] px-2.5 py-1 text-[11px] font-semibold text-[#284437]">
                    {`${filteredListings.length} 套`}
                  </div>
                </div>
              </div>

              <div className="mt-3 grid grid-cols-3 gap-2 rounded-[22px] bg-white/66 p-1">
                <button
                  className={`ios-tab-button rounded-[18px] px-3 py-2 text-sm font-semibold ${
                    sheetTab === "list"
                      ? "is-active bg-[#17362a] text-white"
                      : "text-[#486055]"
                  }`}
                  onClick={() => {
                    setSheetTab("list");
                    setSheetState((current) => (current === "collapsed" ? "mid" : current));
                  }}
                  type="button"
                >
                  房源列表
                </button>
                <button
                  className={`ios-tab-button rounded-[18px] px-3 py-2 text-sm font-semibold ${
                    sheetTab === "filter"
                      ? "is-active bg-[#17362a] text-white"
                      : "text-[#486055]"
                  }`}
                  onClick={() => {
                    setSheetTab("filter");
                    setSheetState((current) => (current === "collapsed" ? "mid" : current));
                  }}
                  type="button"
                >
                  筛选条件
                </button>
                <button
                  className={`ios-tab-button rounded-[18px] px-3 py-2 text-sm font-semibold ${
                    sheetTab === "analysis"
                      ? "is-active bg-[#17362a] text-white"
                      : "text-[#486055]"
                  }`}
                  onClick={() => {
                    setSheetTab("analysis");
                    setSheetState((current) => (current === "collapsed" ? "mid" : current));
                  }}
                  type="button"
                >
                  数据分析
                </button>
              </div>
            </div>

            <div className="flex min-h-0 flex-1 flex-col px-3 pb-3 pt-3">
              {activeSheetPanel}
            </div>
          </div>
        </div>

        {selectedListing && handoffOpen && (
            <div className="absolute inset-x-3 top-3 bottom-3 z-30 pointer-events-none flex justify-center">
              <div className="glass-panel pointer-events-auto flex w-full max-w-[560px] flex-col overflow-hidden rounded-[28px]">
                <div className="flex items-center justify-between gap-3 border-b border-[#e7ede6] px-4 py-3">
                  <div className="min-w-0">
                    <p className="text-[11px] font-semibold tracking-[0.14em] text-[#66786e] uppercase">
                      平台查看
                    </p>
                    <p className="truncate text-sm font-semibold text-[#17362a]">
                      {selectedListing.community || selectedListing.title}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <a
                      className="rounded-full border border-[#d6ddd3] px-3 py-1.5 text-[12px] font-medium text-[#274236]"
                      href={selectedListing.sourceUrl}
                      rel="noreferrer"
                      target="_blank"
                    >
                      打开平台页面
                    </a>
                    <button
                      className="rounded-full bg-[#17362a] px-3 py-1.5 text-[12px] font-medium text-white"
                      onClick={() => {
                        setHandoffListingId(null);
                      }}
                      type="button"
                    >
                      关闭
                    </button>
                  </div>
                </div>
                <div className="bg-[#f6f7f2] px-6 py-6">
                  <div className="rounded-[24px] border border-[#dce4da] bg-white/78 p-5">
                    <p className="text-lg font-semibold text-[#17362a]">
                      去原平台查看完整信息
                    </p>
                    <p className="mt-2 text-sm leading-6 text-[#5d6d64]">
                      目标平台通常会阻止站内嵌入预览，所以这里改成稳定的跳转引导。打开后可以继续查看图片、联系方式和最新状态。
                    </p>
                    <div className="mt-4 rounded-[18px] bg-[#eff4ef] px-4 py-3">
                      <p className="text-sm font-semibold text-[#17362a]">
                        {selectedListing.title}
                      </p>
                      <p className="mt-1 text-[13px] text-[#5c6b63]">
                        ¥{selectedListing.price} · {selectedListing.area}㎡ · {selectedListing.region}
                      </p>
                      <p className="mt-2 break-all text-[12px] text-[#708078]">
                        {selectedListing.sourceUrl}
                      </p>
                    </div>
                    <div className="mt-4 flex flex-wrap gap-2">
                      <a
                        className="rounded-full bg-[#17362a] px-4 py-2 text-sm font-semibold text-white"
                        href={selectedListing.sourceUrl}
                        rel="noreferrer"
                        target="_blank"
                      >
                        前往原平台
                      </a>
                      <button
                        className="rounded-full border border-[#d6ddd3] px-4 py-2 text-sm font-semibold text-[#274236]"
                        onClick={() => navigator.clipboard?.writeText(selectedListing.sourceUrl)}
                        type="button"
                      >
                        复制链接
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
        )}
      </section>

      <section className="hidden min-h-screen lg:grid lg:grid-cols-[420px_minmax(0,1fr)]">
        <aside className="flex h-screen min-h-0 flex-col border-r border-[#dde4d8] bg-white px-4 py-4">
          <div className="flex min-h-0 flex-1 flex-col gap-3">
            <div className="glass-panel rounded-[28px] px-4 py-4">
              <p className="text-[11px] font-semibold tracking-[0.18em] text-[#6c7a71] uppercase">
                Hengdian Living Map
              </p>
              <div className="mt-2 flex items-center justify-between gap-3">
                <div>
                  <h1 className="text-xl font-semibold tracking-tight text-[#122019]">
                    地图找房
                  </h1>
                  <p className="mt-1 text-[13px] leading-5 text-[#58685f]">
                    iPad 逻辑：左侧信息卡片，右侧地图画布。
                  </p>
                </div>
                <div className="rounded-full bg-[#eef3ed] px-2.5 py-1 text-[11px] font-semibold text-[#284437]">
                  {isLoading ? "查询中" : `${filteredListings.length} 套`}
                </div>
              </div>
            </div>

            <DrawerCard
              collapsed={desktopFilterCollapsed}
              collapsedBodyClassName="max-h-0 overflow-hidden opacity-0"
              onToggle={() => setDesktopFilterCollapsed((current) => !current)}
              subtitle="Filters"
              title="筛选条件"
            >
              <div className="px-4 pb-4 pt-3">
                <FilterControls
                  decorationFilter={decorationFilter}
                  decorationOptions={decorationOptions}
                  elevatorFilter={elevatorFilter}
                  filteredCount={filteredListings.length}
                  floorBandFilter={floorBandFilter}
                  isLoading={isLoading}
                  onClearSelection={() => handleSelectListing(null)}
                  onResetFilters={resetFilters}
                  orientationFilter={orientationFilter}
                  orientationOptions={orientationOptions}
                  pricePreset={pricePreset}
                  query={query}
                  region={region}
                  regions={regions}
                  riskFilter={riskFilter}
                  serverCount={serverListings.length}
                  setDecorationFilter={setDecorationFilter}
                  setElevatorFilter={setElevatorFilter}
                  setFloorBandFilter={setFloorBandFilter}
                  setOrientationFilter={setOrientationFilter}
                  setPricePreset={setPricePreset}
                  setQuery={setQuery}
                  setRegion={setRegion}
                  setRiskFilter={setRiskFilter}
                />
              </div>
            </DrawerCard>

            <DrawerCard
              collapsed={desktopListCollapsed}
              bodyClassName="min-h-0 flex-1"
              className="min-h-0 flex-1"
              collapsedBodyClassName="min-h-0 max-h-[220px] flex-none"
              onToggle={() => setDesktopListCollapsed((current) => !current)}
              subtitle="Results"
              title="房源列表"
            >
              <ListingVirtualList
                listHeight={desktopListCollapsed ? 220 : "100%"}
                viewportHeight={desktopListCollapsed ? 220 : 560}
                listScrollTop={sheetListScrollTop}
                listings={deferredFilteredListings}
                onSelect={(id) => handleSelectListing(id)}
                selectedId={selectedId}
                setListScrollTop={setSheetListScrollTop}
              />
            </DrawerCard>

          </div>
        </aside>

        <section className="relative min-h-screen overflow-hidden">
          <div className="absolute inset-0">
            <MapPanel
              bottomInset={0}
              heatmapMetric={heatmapMetric}
              initialBounds={bounds}
              listings={deferredFilteredListings}
              onSelect={(id) => handleSelectListing(id, { alignInList: true })}
              onHeatmapMetricChange={setHeatmapMetric}
              onShowHeatmapChange={setShowHeatmap}
              onViewportChange={handleViewportChange}
              onZoomChange={setMapZoom}
              selectedId={selectedId}
              showHeatmap={showHeatmap}
            />
          </div>

          {selectedListing && handoffOpen && (
            <div className="absolute inset-x-6 top-6 bottom-6 z-30 pointer-events-none flex justify-center">
              <div className="glass-panel pointer-events-auto flex w-full max-w-[560px] flex-col overflow-hidden rounded-[28px]">
                <div className="flex items-center justify-between gap-3 border-b border-[#e7ede6] px-4 py-3">
                  <div className="min-w-0">
                    <p className="text-[11px] font-semibold tracking-[0.14em] text-[#66786e] uppercase">
                      平台查看
                    </p>
                    <p className="truncate text-sm font-semibold text-[#17362a]">
                      {selectedListing.community || selectedListing.title}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <a
                      className="rounded-full border border-[#d6ddd3] px-3 py-1.5 text-[12px] font-medium text-[#274236]"
                      href={selectedListing.sourceUrl}
                      rel="noreferrer"
                      target="_blank"
                    >
                      打开平台页面
                    </a>
                    <button
                      className="rounded-full bg-[#17362a] px-3 py-1.5 text-[12px] font-medium text-white"
                      onClick={() => {
                        setHandoffListingId(null);
                      }}
                      type="button"
                    >
                      关闭
                    </button>
                  </div>
                </div>
                <div className="bg-[#f6f7f2] px-6 py-6">
                  <div className="rounded-[24px] border border-[#dce4da] bg-white/78 p-5">
                    <p className="text-lg font-semibold text-[#17362a]">
                      去原平台查看完整信息
                    </p>
                    <p className="mt-2 text-sm leading-6 text-[#5d6d64]">
                      原平台通常会阻止 iframe 预览，所以这里改成稳定的跳转引导。打开后可以查看图片、联系方式和最新状态。
                    </p>
                    <div className="mt-4 rounded-[18px] bg-[#eff4ef] px-4 py-3">
                      <p className="text-sm font-semibold text-[#17362a]">
                        {selectedListing.title}
                      </p>
                      <p className="mt-1 text-[13px] text-[#5c6b63]">
                        ¥{selectedListing.price} · {selectedListing.area}㎡ · {selectedListing.region}
                      </p>
                      <p className="mt-2 break-all text-[12px] text-[#708078]">
                        {selectedListing.sourceUrl}
                      </p>
                    </div>
                    <div className="mt-4 flex flex-wrap gap-2">
                      <a
                        className="rounded-full bg-[#17362a] px-4 py-2 text-sm font-semibold text-white"
                        href={selectedListing.sourceUrl}
                        rel="noreferrer"
                        target="_blank"
                      >
                        前往原平台
                      </a>
                      <button
                        className="rounded-full border border-[#d6ddd3] px-4 py-2 text-sm font-semibold text-[#274236]"
                        onClick={() => navigator.clipboard?.writeText(selectedListing.sourceUrl)}
                        type="button"
                      >
                        复制链接
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}
        </section>
      </section>
    </main>
  );
}
