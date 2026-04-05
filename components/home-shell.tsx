"use client";

import dynamic from "next/dynamic";
import {
  type DragEvent as ReactDragEvent,
  startTransition,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  AnimatePresence,
  animate,
  motion,
  type AnimationPlaybackControls,
  useDragControls,
} from "framer-motion";
import type { PointerEvent as ReactPointerEvent, ReactNode } from "react";

import type {
  PortfolioAnalysisResult,
  SelectedListingAnalysisProgress,
  SelectedListingAnalysisResult,
} from "@/lib/ai/contracts";
import {
  getHeatmapLegendLabels,
  HEATMAP_METRICS,
  type HeatmapMetricValue,
} from "@/components/map-panel";
import { riskTone } from "@/lib/domain/display";
import type { NormalizedListing, SheetState } from "@/lib/domain/listings";

const MapPanel = dynamic(
  () => import("@/components/map-panel").then((mod) => mod.MapPanel),
  { ssr: false },
);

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

function isIosSafariBrowser() {
  if (typeof window === "undefined") {
    return false;
  }

  const { userAgent, vendor, platform, maxTouchPoints } = window.navigator;
  const isIOSDevice =
    /iPad|iPhone|iPod/.test(userAgent) ||
    (platform === "MacIntel" && typeof maxTouchPoints === "number" && maxTouchPoints > 1);
  const isWebKitSafari = /Safari/i.test(userAgent) && /Apple/i.test(vendor);
  const isOtherIosBrowser =
    /CriOS|FxiOS|EdgiOS|OPiOS|DuckDuckGo|YaBrowser|UCBrowser|MiuiBrowser|GSA/i.test(userAgent);

  return isIOSDevice && isWebKitSafari && !isOtherIosBrowser;
}

const VIRTUAL_OVERSCAN = 4;
const DEFAULT_LIST_DENSITY = "comfortable" as const;
const DEFAULT_DESKTOP_LIST_DENSITY = "compact" as const;
const DESKTOP_DOCK_ORDER = ["filter", "analysis", "list"] as const;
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
const LIST_ROW_GAP = 10;

type ListDensity = "compact" | "comfortable";
type DesktopDockCardKey = (typeof DESKTOP_DOCK_ORDER)[number];

function getListRowHeight(density: ListDensity) {
  return density === "compact" ? 142 : 164;
}

function getListCardMinHeight(density: ListDensity) {
  return getListRowHeight(density) - LIST_ROW_GAP;
}

function getListingCardSummary(
  listing: NormalizedListing,
  cachedAnalysis?: SelectedListingAnalysisResult | null,
) {
  const title = cachedAnalysis?.title?.trim();
  if (title) {
    return title;
  }

  const summary = cachedAnalysis?.summary?.trim();
  if (summary) {
    const firstSentence = summary.split(/[。！？]/)[0]?.trim();
    if (firstSentence) {
      return firstSentence;
    }
    return summary;
  }

  return listing.aiSummary;
}

function reorderDockCards(
  order: DesktopDockCardKey[],
  source: DesktopDockCardKey,
  target: DesktopDockCardKey,
) {
  if (source === target) {
    return order;
  }

  const next = [...order];
  const sourceIndex = next.indexOf(source);
  const targetIndex = next.indexOf(target);

  if (sourceIndex < 0 || targetIndex < 0) {
    return order;
  }

  const [moved] = next.splice(sourceIndex, 1);
  next.splice(targetIndex, 0, moved);
  return next;
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function formatPercent(value: number) {
  return `${Math.round(value)}%`;
}

function formatBandShare(count: number, total: number) {
  if (!total) {
    return "0%";
  }

  return formatPercent((count / total) * 100);
}

function buildListingsRequestKey(input: {
  query: string;
  region: string;
  minPrice: string;
  maxPrice: string;
}) {
  const params = new URLSearchParams();

  if (input.query.trim()) params.set("q", input.query.trim());
  if (input.region) params.set("region", input.region);
  if (input.minPrice.trim()) params.set("minPrice", input.minPrice.trim());
  if (input.maxPrice.trim()) params.set("maxPrice", input.maxPrice.trim());
  params.set("limit", "4000");

  return params.toString();
}

function median(values: number[]) {
  if (!values.length) {
    return 0;
  }

  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);

  if (sorted.length % 2 === 1) {
    return sorted[middle];
  }

  return (sorted[middle - 1] + sorted[middle]) / 2;
}

function SelectedListingAnalysisPanel({
  analysis,
  error,
  isLoading,
  progress,
}: {
  analysis: SelectedListingAnalysisResult | null;
  error: string | null;
  isLoading: boolean;
  progress: SelectedListingAnalysisProgress | null;
}) {
  const loadingSteps = [
    {
      stage: "page",
      label: "房源信息基础分析",
      status: "整理结构化字段并建立基础判断",
      start: 0,
      end: 24,
    },
    {
      stage: "geo",
      label: "校验坐标与片区位置",
      status: "定位房源落点与周边区域",
      start: 24,
      end: 42,
    },
    {
      stage: "route",
      label: "拉取高德路径规划结果",
      status: "计算步行、骑行和驾车的出行成本",
      start: 42,
      end: 78,
    },
    {
      stage: "model",
      label: "生成优先级判断",
      status: "汇总条件并生成结论",
      start: 78,
      end: 96,
    },
    {
      stage: "finalize",
      label: "整理分析结果",
      status: "整理字段并渲染最终卡片",
      start: 96,
      end: 100,
    },
  ] as const;

  if (isLoading) {
    const loadingProgress = progress?.progress ?? 8;
    const activeStepIndex = loadingSteps.findIndex(
      (step) =>
        step.stage === (progress?.stage ?? "page") &&
        loadingProgress >= step.start &&
        loadingProgress < step.end,
    );
    const resolvedStepIndex =
      activeStepIndex >= 0 ? activeStepIndex : loadingSteps.length - 1;
    const currentStep = progress
      ? {
          label: progress.label,
          status: progress.detail,
        }
      : loadingSteps[resolvedStepIndex];

    return (
      <motion.div
        animate={{ opacity: 1, y: 0 }}
        className="relative overflow-hidden rounded-[24px] border border-[#d7e1d7] bg-[linear-gradient(180deg,#fcfdf9_0%,#f2f6f0_100%)] p-4 text-[#17362a] shadow-[0_20px_45px_rgba(24,44,34,0.08)] sm:p-5"
        initial={{ opacity: 0, y: 8 }}
      >
        <motion.div
          animate={{ x: ["-120%", "120%"] }}
          className="pointer-events-none absolute inset-y-0 left-0 w-24 bg-[linear-gradient(90deg,transparent,rgba(104,136,116,0.10),transparent)]"
          transition={{ duration: 1.8, ease: "easeInOut", repeat: Number.POSITIVE_INFINITY }}
        />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[11px] font-semibold tracking-[0.16em] text-[#6c7d72] uppercase">
            AI 情报面板
          </p>
          <div className="rounded-full border border-[#d2ddd3] bg-white px-2.5 py-1 text-[10px] font-semibold text-[#486055]">
            {`${Math.round(loadingProgress)}%`}
          </div>
        </div>
        <p className="mt-3 text-[22px] font-semibold tracking-tight text-[#17362a] sm:text-[24px]">
          正在生成 AI 分析
        </p>
        <p className="mt-2 text-[14px] leading-6 text-[#54675d] sm:text-[15px]">
          正在结合结构化字段、地理位置和高德路径规划生成判断…
        </p>
        <div className="mt-4 rounded-[18px] border border-[#dbe4dc] bg-white px-4 py-3">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <p className="text-[11px] font-semibold tracking-[0.14em] text-[#73847a] uppercase">
                当前阶段
              </p>
              <p className="mt-1 text-[16px] font-semibold text-[#17362a]">{currentStep.label}</p>
              <p className="mt-1 text-[13px] leading-5 text-[#5f7067]">{currentStep.status}</p>
            </div>
            <div className="text-left sm:text-right">
              <p className="text-[10px] font-semibold tracking-[0.14em] text-[#7a8a81] uppercase">
                Progress
              </p>
              <p className="mt-1 text-[20px] font-semibold text-[#17362a]">{Math.round(loadingProgress)}%</p>
            </div>
          </div>
          <div className="mt-3 h-2 overflow-hidden rounded-full bg-[#e6ece6]">
            <motion.div
              animate={{ width: `${loadingProgress}%` }}
              className="relative h-full rounded-full bg-[linear-gradient(90deg,#6e9380,#d7e7dc)]"
              transition={{ ease: "easeOut", duration: 0.35 }}
            >
              <motion.span
                animate={{ x: ["-100%", "220%"] }}
                className="absolute inset-y-0 left-0 w-10 bg-[linear-gradient(90deg,transparent,rgba(255,255,255,0.8),transparent)]"
                transition={{ duration: 1.2, ease: "easeInOut", repeat: Number.POSITIVE_INFINITY }}
              />
            </motion.div>
          </div>
        </div>
        <div className="mt-4 h-px bg-[linear-gradient(90deg,rgba(139,158,146,0.28),rgba(139,158,146,0.06))]" />
        <div className="mt-4 space-y-2">
          {loadingSteps.map((step, index) => {
            const isDone = loadingProgress >= step.end;
            const isActive =
              !isDone &&
              (progress?.stage ? progress.stage === step.stage : resolvedStepIndex === index) &&
              (progress?.label ? progress.label === step.label : true);

            return (
            <div
              className={`rounded-[16px] border px-3 py-3 transition-colors ${
                isActive
                  ? "border-[#cad7cc] bg-white"
                  : isDone
                    ? "border-[#d3ddd5] bg-[#f4f8f3]"
                    : "border-[#e2e8e2] bg-[#f8faf7]"
              }`}
              key={step.label}
            >
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[14px] leading-5 text-[#17362a]">{step.label}</p>
                  <p className="mt-1 text-[12px] leading-5 text-[#66786e]">{step.status}</p>
                </div>
                <span className="shrink-0 rounded-full bg-white px-2 py-1 text-[11px] font-medium text-[#607066]">
                  {isDone ? "已完成" : isActive ? "进行中" : `0${index + 1}`}
                </span>
              </div>
              <div className="mt-2 h-1 overflow-hidden rounded-full bg-[#e5ece5]">
                <motion.div
                  animate={
                    isDone
                      ? { width: "100%", opacity: 1 }
                      : isActive
                        ? { x: ["-110%", "0%", "110%"], opacity: [0.35, 0.9, 0.35] }
                        : { width: "0%" }
                  }
                  className={`h-full rounded-full ${
                    isDone
                      ? "bg-[linear-gradient(90deg,#84a895,#d9ebe0)]"
                      : "w-1/2 bg-[linear-gradient(90deg,#658a77,#d9ebe0,#658a77)]"
                  }`}
                  transition={{
                    duration: isDone ? 0.25 : 1.6,
                    ease: "easeInOut",
                    repeat: isActive ? Number.POSITIVE_INFINITY : 0,
                    delay: index * 0.12,
                  }}
                />
              </div>
            </div>
          );
          })}
        </div>
      </motion.div>
    );
  }

  if (error) {
    return (
      <motion.div
        animate={{ opacity: 1, y: 0 }}
        className="rounded-[24px] border border-[#ead7d3] bg-[#fff7f5] p-5"
        initial={{ opacity: 0, y: 8 }}
      >
        <p className="text-[11px] font-semibold tracking-[0.14em] text-[#9a5d4d] uppercase">
          AI 分析
        </p>
        <p className="mt-2 text-sm text-[#7b5145]">{error}</p>
      </motion.div>
    );
  }

  if (!analysis) {
    return null;
  }

  const completedSteps = [
    {
      key: "page",
      label: "房源信息基础分析",
      status: "已完成基础字段判断",
      content: (
        <div className="rounded-[14px] bg-[#f6f8f5] px-3 py-3">
          <p className="text-[12px] font-semibold text-[#274739]">基础分析</p>
          <p className="mt-1 text-[14px] leading-6 text-[#53665c]">{analysis.sourceInsight}</p>
        </div>
      ),
    },
    {
      key: "geo",
      label: "校验坐标与片区位置",
      status: "已完成位置判断",
      content: (
        <div className="rounded-[14px] bg-[#f6f8f5] px-3 py-3">
          <p className="text-[12px] font-semibold text-[#274739]">位置判断</p>
          <p className="mt-1 text-[14px] leading-6 text-[#53665c]">{analysis.locationInsight}</p>
        </div>
      ),
    },
    {
      key: "route",
      label: "拉取高德路径规划结果",
      status: "已整理路线结论",
      content: (
        <div className="space-y-2">
          {analysis.routeHighlights.map((item, index) => (
            <div className="flex items-start gap-3 rounded-[14px] bg-[#f6f8f5] px-3 py-3" key={item}>
              <span className="inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-white text-[10px] font-semibold text-[#355846]">
                {index + 1}
              </span>
              <p className="text-[14px] leading-6 text-[#53665c]">{item}</p>
            </div>
          ))}
          {!!analysis.routeContext.length && (
            <div className="grid gap-2">
              {analysis.routeContext.map((item) => (
                <div className="rounded-[14px] border border-[#e2e9e2] bg-white px-3 py-3" key={item.targetId}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-[13px] font-semibold text-[#17362a]">{item.targetName}</p>
                    <div className="flex flex-wrap gap-2 text-[11px] text-[#496454]">
                      {item.walking ? <span>步行 {item.walking.durationText}</span> : null}
                      {item.cycling ? <span>骑行 {item.cycling.durationText}</span> : null}
                      {item.driving ? <span>驾车 {item.driving.durationText}</span> : null}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ),
    },
    {
      key: "model",
      label: "生成优先级判断",
      status: "已得出推荐与风险判断",
      content: (
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="rounded-[14px] bg-[linear-gradient(180deg,#f7fbf7_0%,#f1f7f1_100%)] px-3 py-3">
            <p className="text-[12px] font-semibold text-[#567362]">优势</p>
            <div className="mt-2 space-y-2">
              {analysis.strengths.map((item) => (
                <p className="text-[14px] leading-6 text-[#456754]" key={item}>
                  {item}
                </p>
              ))}
            </div>
          </div>
          <div className="rounded-[14px] bg-[linear-gradient(180deg,#fff9f7_0%,#faf3f0_100%)] px-3 py-3">
            <p className="text-[12px] font-semibold text-[#836559]">风险</p>
            <div className="mt-2 space-y-2">
              {analysis.risks.map((item) => (
                <p className="text-[14px] leading-6 text-[#7b5d51]" key={item}>
                  {item}
                </p>
              ))}
            </div>
          </div>
        </div>
      ),
    },
    {
      key: "finalize",
      label: "整理分析结果",
      status: "已完成最终建议",
      content: (
        <div className="space-y-3">
          <div className="rounded-[14px] border border-[#d8e3d9] bg-white px-3 py-3">
            <p className="text-[12px] font-semibold text-[#274739]">AI 分析结论</p>
            <p className="mt-1 text-[18px] font-semibold leading-tight text-[#17362a]">{analysis.title}</p>
            <p className="mt-2 text-[14px] leading-6 text-[#53665c]">{analysis.summary}</p>
          </div>
          {!!analysis.thinkingSteps.length && (
            <div className="rounded-[14px] bg-[#f6f8f5] px-3 py-3">
              <p className="text-[12px] font-semibold text-[#274739]">判断路径</p>
              <div className="mt-2 space-y-2">
                {analysis.thinkingSteps.map((item, index) => (
                  <div className="flex items-start gap-3" key={item}>
                    <span className="inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-white text-[10px] font-semibold text-[#355846]">
                      {String(index + 1).padStart(2, "0")}
                    </span>
                    <p className="text-[14px] leading-6 text-[#53665c]">{item}</p>
                  </div>
                ))}
              </div>
            </div>
          )}
          <div className="rounded-[14px] bg-[linear-gradient(180deg,#ffffff_0%,#f5faf4_100%)] px-3 py-3">
            <p className="text-[12px] font-semibold text-[#274739]">建议动作</p>
            <p className="mt-1 text-[14px] leading-6 text-[#53665c]">{analysis.recommendation}</p>
          </div>
        </div>
      ),
    },
  ] as const;

  return (
    <div className="overflow-hidden rounded-[32px] border border-[#d7e1d7] bg-[linear-gradient(180deg,#fdfefb_0%,#f2f6f1_100%)] p-4 text-[#17362a] shadow-[0_22px_44px_rgba(24,44,34,0.08)] sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[11px] font-semibold tracking-[0.16em] text-[#6c7d72] uppercase">
          AI 情报面板
        </p>
        <div className="rounded-full border border-[#d2ddd3] bg-white px-2.5 py-1 text-[10px] font-semibold text-[#486055]">
          100%
        </div>
      </div>
      <p className="mt-3 text-[22px] font-semibold tracking-tight text-[#17362a] sm:text-[24px]">
        AI 分析已完成
      </p>
      <p className="mt-2 text-[14px] leading-6 text-[#54675d] sm:text-[15px]">
        已结合结构化字段、公开线索、地理位置和高德路径规划整理出最终判断。
      </p>
      <div className="mt-4 rounded-[18px] border border-[#dbe4dc] bg-white px-4 py-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <p className="text-[11px] font-semibold tracking-[0.14em] text-[#73847a] uppercase">
              当前阶段
            </p>
            <p className="mt-1 text-[16px] font-semibold text-[#17362a]">整理分析结果</p>
            <p className="mt-1 text-[13px] leading-5 text-[#5f7067]">结果已生成，可直接查看结论与判断路径。</p>
          </div>
          <div className="text-left sm:text-right">
            <p className="text-[10px] font-semibold tracking-[0.14em] text-[#7a8a81] uppercase">
              Progress
            </p>
            <p className="mt-1 text-[20px] font-semibold text-[#17362a]">100%</p>
          </div>
        </div>
        <div className="mt-3 h-2 overflow-hidden rounded-full bg-[#e6ece6]">
          <div className="h-full w-full rounded-full bg-[linear-gradient(90deg,#84a895,#d9ebe0)]" />
        </div>
      </div>
      <div className="mt-4 h-px bg-[linear-gradient(90deg,rgba(139,158,146,0.28),rgba(139,158,146,0.06))]" />

      <div className="mt-4 space-y-2">
        {completedSteps.map((step) => (
          <div className="rounded-[16px] border border-[#d3ddd5] bg-[#f4f8f3]" key={step.key}>
            <div className="px-3 py-3">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[14px] leading-5 text-[#17362a]">{step.label}</p>
                  <p className="mt-1 text-[12px] leading-5 text-[#66786e]">{step.status}</p>
                </div>
                <span className="shrink-0 rounded-full bg-white px-2 py-1 text-[11px] font-medium text-[#607066]">
                  已完成
                </span>
              </div>
              <div className="mt-2 h-1 overflow-hidden rounded-full bg-[#e5ece5]">
                <div className="h-full w-full rounded-full bg-[linear-gradient(90deg,#84a895,#d9ebe0)]" />
              </div>
              <div className="mt-3">{step.content}</div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function getBandLabel(price: number) {
  if (price <= 800) return "800以下";
  if (price <= 1200) return "800-1200";
  if (price <= 1800) return "1200-1800";
  if (price <= 2600) return "1800-2600";
  return "2600以上";
}

function getAreaLabel(area: number) {
  if (area < 30) return "30㎡以下";
  if (area < 50) return "30-50㎡";
  if (area < 70) return "50-70㎡";
  return "70㎡以上";
}

function getShortReason(listing: NormalizedListing, medianUnitPrice: number, medianArea: number) {
  const reasons: string[] = [];

  if (listing.riskLevel === "low") reasons.push("低风险");
  if (listing.pricePerSqm <= medianUnitPrice) reasons.push("单价低于中位数");
  if (listing.area >= medianArea) reasons.push("面积高于中位数");
  if (getListingFitScore(listing) >= 80) reasons.push("AI 评分高");
  if (listing.isElevator) reasons.push("有电梯");

  return reasons.slice(0, 2).join(" · ") || "建议进入实勘";
}

function buildVerdict(score: number): "strong_match" | "good_option" | "watchlist" {
  if (score >= 86) return "strong_match";
  if (score >= 74) return "good_option";
  return "watchlist";
}

function getListingFitScore(listing: NormalizedListing) {
  return listing.aiFitScore ?? listing.score;
}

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
  onOpenAnalysis,
  listHeight,
  viewportHeight,
  listScrollTop,
  setListScrollTop,
  density = DEFAULT_LIST_DENSITY,
}: {
  listings: NormalizedListing[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onOpenAnalysis: (id: string) => void;
  listHeight: number | string;
  viewportHeight?: number;
  listScrollTop: number;
  setListScrollTop: (value: number) => void;
  density?: ListDensity;
}) {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const rowHeight = getListRowHeight(density);
  const measuredHeight = typeof listHeight === "number" ? listHeight : (viewportHeight ?? 520);
  const totalHeight = listings.length * rowHeight;
  const startIndex = Math.max(0, Math.floor(listScrollTop / rowHeight) - VIRTUAL_OVERSCAN);
  const visibleCount = Math.ceil(measuredHeight / rowHeight) + VIRTUAL_OVERSCAN * 2;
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
            style={{
              top: (startIndex + index) * rowHeight,
              minHeight: getListCardMinHeight(density),
            }}
          >
            <ListingRow
              density={density}
              listing={listing}
              onOpenAnalysis={onOpenAnalysis}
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
  onOpenAnalysis,
  density = DEFAULT_LIST_DENSITY,
}: {
  listing: NormalizedListing;
  selected: boolean;
  onSelect: (id: string) => void;
  onOpenAnalysis: (id: string) => void;
  density?: ListDensity;
}) {
  const compact = density === "compact";

  return (
    <article
      className={`group relative overflow-hidden border transition-[transform,box-shadow,border-color,background-color] duration-200 ${
        compact ? "rounded-[20px] px-3 py-2.5" : "rounded-[22px] px-3 py-3"
      } ${
        selected
          ? "border-[#b8d2c1] bg-[linear-gradient(180deg,rgba(247,251,247,0.98)_0%,rgba(238,246,239,0.98)_100%)] text-[#132018] shadow-[0_22px_40px_rgba(27,54,42,0.12)] ring-1 ring-[#d8e8dc]"
          : "border-[#e3e8df] bg-white/94 text-[#132018] shadow-[0_8px_18px_rgba(17,32,25,0.05)] hover:-translate-y-0.5 hover:border-[#d6e0d7] hover:shadow-[0_14px_28px_rgba(17,32,25,0.08)]"
      }`}
      onClick={() => onSelect(listing.id)}
      role="button"
      style={{ minHeight: getListCardMinHeight(density) }}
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
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className={`${compact ? "text-[17px]" : "text-lg"} font-semibold leading-none ${selected ? "text-[#17362a]" : ""}`}>
                ¥{listing.price}
              </p>
              <p className={`mt-1 text-[11px] ${selected ? "text-[#547062]" : "text-[#58685f]"}`}>
                {listing.area}㎡
              </p>
            </div>
            <div className="shrink-0 flex items-center gap-2">
              <a
                className={`inline-flex items-center justify-center rounded-full border ${
                  compact ? "min-h-[32px] px-2.5 text-[11px]" : "min-h-[36px] px-3 text-[12px]"
                } font-semibold tracking-[0.01em] transition ${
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
                <span>查看平台</span>
              </a>
              <button
                className={`inline-flex items-center justify-center rounded-full border ${
                  compact ? "min-h-[32px] px-2.5 text-[11px]" : "min-h-[36px] px-3 text-[12px]"
                } font-semibold tracking-[0.01em] transition ${
                  selected
                    ? "border-[#c9dbce] bg-white/86 text-[#17362a] shadow-[0_10px_20px_rgba(36,74,56,0.10)] hover:bg-white"
                    : "border-[#dbe4db] bg-[#f7f9f5] text-[#17362a] shadow-[0_8px_16px_rgba(15,27,21,0.06)] hover:border-[#cdd9cf] hover:bg-[#eef3ed]"
                }`}
                onClick={(event) => {
                  event.stopPropagation();
                  onSelect(listing.id);
                  onOpenAnalysis(listing.id);
                }}
                type="button"
              >
                <span>AI分析</span>
              </button>
            </div>
          </div>

          <div className={`${compact ? "mt-1.5" : "mt-2"} min-w-0`}>
            <div className="flex items-center gap-2">
              <h2 className={`truncate font-semibold ${compact ? "text-[12px] leading-[1.15rem]" : "text-[13px] leading-5"}`}>
                {listing.community || listing.title}
              </h2>
              <span
                className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                  selected
                    ? "border border-[#cfe0d3] bg-white/78 text-[#204032]"
                    : "bg-[#eef3ed] text-[#244233]"
                }`}
              >
                AI {getListingFitScore(listing)}
              </span>
            </div>
            <p className={`mt-1 truncate ${compact ? "text-[11px]" : "text-[12px]"} ${selected ? "text-[#2e473a]" : "text-[#39483f]"}`}>
              {listing.roomType} · {listing.region} · {listing.floor.label} · {listing.orientation}
            </p>
            <p className={`mt-1 truncate ${compact ? "text-[10px]" : "text-[11px]"} ${selected ? "text-[#6a8174]" : "text-[#6a776f]"}`}>
              {listing.address}
            </p>
          </div>

          {listing.tags.length > 0 && (
            <div className={`${compact ? "mt-1.5" : "mt-2"} flex flex-wrap gap-1`}>
              {listing.tags.slice(0, 2).map((tag) => (
                <span
                  className={`rounded-full ${compact ? "px-1.5 py-0.5 text-[9px]" : "px-2 py-1 text-[10px]"} font-medium ${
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
          )}
        </div>
      </div>
    </article>
  );
}

function DockCard({
  cardKey,
  title,
  subtitle,
  collapsed,
  onToggle,
  children,
  summary,
  trailing,
  dragging = false,
  dropTarget = false,
  onDragStart,
  onDragEnd,
  onDragOver,
  onDrop,
  className = "",
  bodyClassName = "",
  collapsedBodyClassName = "",
}: {
  cardKey: DesktopDockCardKey;
  title: string;
  subtitle: string;
  collapsed: boolean;
  onToggle: () => void;
  children: ReactNode;
  summary?: string;
  trailing?: ReactNode;
  dragging?: boolean;
  dropTarget?: boolean;
  onDragStart: (event: ReactDragEvent<HTMLDivElement>, key: DesktopDockCardKey) => void;
  onDragEnd: () => void;
  onDragOver: (event: ReactDragEvent<HTMLDivElement>, key: DesktopDockCardKey) => void;
  onDrop: (event: ReactDragEvent<HTMLDivElement>, key: DesktopDockCardKey) => void;
  className?: string;
  bodyClassName?: string;
  collapsedBodyClassName?: string;
}) {
  return (
    <div
      className={`relative transition-all duration-200 ${dragging ? "scale-[0.985] opacity-70" : ""} ${className}`}
      onDragOver={(event) => onDragOver(event, cardKey)}
      onDrop={(event) => onDrop(event, cardKey)}
    >
      <div
        className={`absolute -top-1.5 left-6 right-6 h-1 rounded-full bg-[linear-gradient(90deg,#1d5a3f,#86b091)] transition-opacity ${
          dropTarget ? "opacity-100" : "opacity-0"
        }`}
      />
      <div className="glass-panel flex flex-col overflow-hidden rounded-[30px] border border-white/75">
        <div className="flex items-start justify-between gap-3 px-4 py-4">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-3">
              <div
                className="group/handle inline-flex h-10 w-10 shrink-0 cursor-grab items-center justify-center rounded-[14px] border border-[#d7e1d8] bg-white/72 text-[#506256] shadow-[inset_0_1px_0_rgba(255,255,255,0.7)] active:cursor-grabbing"
                draggable
                onDragEnd={onDragEnd}
                onDragStart={(event) => onDragStart(event, cardKey)}
                title="拖拽调整顺序"
              >
                <span className="grid grid-cols-2 gap-0.5">
                  {Array.from({ length: 6 }).map((_, index) => (
                    <span className="h-1 w-1 rounded-full bg-current/70" key={index} />
                  ))}
                </span>
              </div>
              <div className="min-w-0">
                <p className="text-[11px] font-semibold tracking-[0.14em] text-[#66786e] uppercase">
                  {subtitle}
                </p>
                <p className="mt-1 text-base font-semibold text-[#132018]">{title}</p>
                {summary && (
                  <p className="mt-1 truncate text-[12px] text-[#5f7067]">{summary}</p>
                )}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {trailing}
            <button
              className="inline-flex h-10 w-10 items-center justify-center rounded-[14px] border border-[#d7e1d8] bg-white/72 text-[#274236] transition hover:bg-white"
              onClick={onToggle}
              type="button"
            >
              <span className={`text-lg leading-none transition-transform ${collapsed ? "" : "rotate-180"}`}>
                ⌃
              </span>
            </button>
          </div>
        </div>
        <div className="px-4 pb-3">
          <div className="h-px bg-[linear-gradient(90deg,rgba(199,211,203,0),rgba(199,211,203,0.95),rgba(199,211,203,0))]" />
        </div>
        <div
          className={`min-h-0 transition-[max-height,opacity,padding] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
            collapsed ? `max-h-0 opacity-0 ${collapsedBodyClassName}` : `max-h-[1400px] opacity-100 ${bodyClassName}`
          }`}
        >
          {children}
        </div>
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
  onSelectListing,
  selectedId,
  analysisPayload,
  analysisLoading,
  analysisError,
}: {
  listings: NormalizedListing[];
  mapZoom: number;
  heatmapMetric: HeatmapMetricValue;
  setHeatmapMetric: (value: HeatmapMetricValue) => void;
  showHeatmap: boolean;
  setShowHeatmap: (value: boolean | ((current: boolean) => boolean)) => void;
  onSelectListing?: (id: string) => void;
  selectedId?: string | null;
  analysisPayload?: PortfolioAnalysisResult | null;
  analysisLoading?: boolean;
  analysisError?: string | null;
}) {
  const listingMap = useMemo(
    () => new Map(listings.map((listing) => [listing.id, listing])),
    [listings],
  );
  const activeMetric =
    HEATMAP_METRICS.find((metric) => metric.value === heatmapMetric) ?? HEATMAP_METRICS[0];
  const totalCount = listings.length;
  const resolvedAiAnalysis = totalCount ? (analysisPayload ?? null) : null;
  const resolvedAnalysisError = totalCount ? (analysisError ?? null) : null;
  const marketStats = useMemo(() => {
    const medianPrice = Math.round(median(listings.map((listing) => listing.price)));
    const medianArea = Math.round(median(listings.map((listing) => listing.area)));
    const medianScore = Math.round(median(listings.map((listing) => getListingFitScore(listing))));
    const medianUnitPrice = Math.round(median(listings.map((listing) => listing.pricePerSqm)));
    const lowRiskCount = listings.filter((listing) => listing.riskLevel === "low").length;
    const highRiskCount = listings.filter((listing) => listing.riskLevel === "high").length;

    return {
      medianPrice,
      medianArea,
      medianScore,
      medianUnitPrice,
      lowRiskRate: totalCount ? (lowRiskCount / totalCount) * 100 : 0,
      highRiskRate: totalCount ? (highRiskCount / totalCount) * 100 : 0,
    };
  }, [listings, totalCount]);
  const budgetStats = useMemo(() => {
    const grouped = new Map<
      string,
      { count: number; totalScore: number; totalUnitPrice: number; lowRiskCount: number }
    >();

    for (const listing of listings) {
      const band = getBandLabel(listing.price);
      const current = grouped.get(band) ?? {
        count: 0,
        totalScore: 0,
        totalUnitPrice: 0,
        lowRiskCount: 0,
      };

      current.count += 1;
      current.totalScore += getListingFitScore(listing);
      current.totalUnitPrice += listing.pricePerSqm;
      if (listing.riskLevel === "low") current.lowRiskCount += 1;
      grouped.set(band, current);
    }

    return ["800以下", "800-1200", "1200-1800", "1800-2600", "2600以上"]
      .map((band) => {
        const current = grouped.get(band) ?? {
          count: 0,
          totalScore: 0,
          totalUnitPrice: 0,
          lowRiskCount: 0,
        };
        const avgScore = current.count ? Math.round(current.totalScore / current.count) : 0;
        const avgUnitPrice = current.count
          ? Math.round(current.totalUnitPrice / current.count)
          : 0;
        const lowRiskRate = current.count ? (current.lowRiskCount / current.count) * 100 : 0;

        return {
          band,
          count: current.count,
          share: totalCount ? (current.count / totalCount) * 100 : 0,
          avgScore,
          avgUnitPrice,
          lowRiskRate,
          efficiency: avgScore - avgUnitPrice * 0.45 + lowRiskRate * 0.16,
        };
      })
      .filter((item) => item.count > 0);
  }, [listings, totalCount]);
  const bestBudgetBand = useMemo(
    () =>
      budgetStats.reduce<(typeof budgetStats)[number] | null>((best, current) => {
        if (!best || current.efficiency > best.efficiency) {
          return current;
        }

        return best;
      }, null),
    [budgetStats],
  );
  const regionStats = useMemo(() => {
    const grouped = new Map<
      string,
      {
        totalPrice: number;
        totalArea: number;
        count: number;
        totalScore: number;
        totalUnitPrice: number;
        lowRiskCount: number;
        highRiskCount: number;
      }
    >();

    for (const listing of listings) {
      const current = grouped.get(listing.region) ?? {
        totalPrice: 0,
        totalArea: 0,
        count: 0,
        totalScore: 0,
        totalUnitPrice: 0,
        lowRiskCount: 0,
        highRiskCount: 0,
      };
      current.totalPrice += listing.price;
      current.totalArea += listing.area;
      current.totalScore += getListingFitScore(listing);
      current.totalUnitPrice += listing.pricePerSqm;
      current.count += 1;
      if (listing.riskLevel === "low") current.lowRiskCount += 1;
      if (listing.riskLevel === "high") current.highRiskCount += 1;
      grouped.set(listing.region, current);
    }

    return Array.from(grouped.entries())
      .map(([regionName, value]) => {
        const averagePrice = Math.round(value.totalPrice / Math.max(value.count, 1));
        const averageArea = Math.round(value.totalArea / Math.max(value.count, 1));
        const averageScore = Math.round(value.totalScore / Math.max(value.count, 1));
        const averageUnitPrice = Math.round(value.totalUnitPrice / Math.max(value.count, 1));
        const lowRiskRate = (value.lowRiskCount / Math.max(value.count, 1)) * 100;
        const highRiskRate = (value.highRiskCount / Math.max(value.count, 1)) * 100;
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

        return {
          regionName,
          rawValue,
          valueLabel,
          meta,
          count: value.count,
          averageScore,
          averagePrice,
          averageArea,
          averageUnitPrice,
          lowRiskRate,
          highRiskRate,
          valueIndex:
            averageScore +
            lowRiskRate * 0.18 -
            Math.max(0, averageUnitPrice - marketStats.medianUnitPrice) * 0.5,
        };
      })
      .sort((a, b) => b.rawValue - a.rawValue);
  }, [heatmapMetric, listings, marketStats.medianUnitPrice]);
  const opportunityRegions = useMemo(
    () =>
      [...regionStats]
        .filter((item) => item.count >= 2)
        .sort((left, right) => right.valueIndex - left.valueIndex)
        .slice(0, 4),
    [regionStats],
  );
  const roomTypeStats = useMemo(() => {
    const grouped = new Map<
      string,
      { count: number; totalScore: number; totalUnitPrice: number; lowRiskCount: number }
    >();

    for (const listing of listings) {
      const current = grouped.get(listing.roomType || "户型待确认") ?? {
        count: 0,
        totalScore: 0,
        totalUnitPrice: 0,
        lowRiskCount: 0,
      };

      current.count += 1;
      current.totalScore += getListingFitScore(listing);
      current.totalUnitPrice += listing.pricePerSqm;
      if (listing.riskLevel === "low") current.lowRiskCount += 1;
      grouped.set(listing.roomType || "户型待确认", current);
    }

    return Array.from(grouped.entries())
      .map(([roomType, value]) => ({
        roomType,
        count: value.count,
        avgScore: Math.round(value.totalScore / Math.max(value.count, 1)),
        avgUnitPrice: Math.round(value.totalUnitPrice / Math.max(value.count, 1)),
        lowRiskRate: (value.lowRiskCount / Math.max(value.count, 1)) * 100,
      }))
      .sort((left, right) => right.count - left.count)
      .slice(0, 4);
  }, [listings]);
  const areaBandStats = useMemo(() => {
    const grouped = new Map<string, number>();

    for (const listing of listings) {
      const label = getAreaLabel(listing.area);
      grouped.set(label, (grouped.get(label) ?? 0) + 1);
    }

    return ["30㎡以下", "30-50㎡", "50-70㎡", "70㎡以上"]
      .map((label) => ({ label, count: grouped.get(label) ?? 0 }))
      .filter((item) => item.count > 0);
  }, [listings]);
  const shortlist = useMemo(
    () =>
      [...listings]
        .map((listing) => {
          const valueDelta = marketStats.medianUnitPrice - listing.pricePerSqm;
          const areaBonus = listing.area >= marketStats.medianArea ? 3 : 0;
          const riskPenalty =
            listing.riskLevel === "high" ? 12 : listing.riskLevel === "medium" ? 4 : 0;

          return {
            ...listing,
            decisionScore:
              getListingFitScore(listing) + clamp(valueDelta * 0.7, -12, 12) + areaBonus - riskPenalty,
            analysisReason: getShortReason(
              listing,
              marketStats.medianUnitPrice,
              marketStats.medianArea,
            ),
          };
        })
        .sort((left, right) => right.decisionScore - left.decisionScore)
        .slice(0, 5),
    [listings, marketStats.medianArea, marketStats.medianUnitPrice],
  );
  const riskStats = useMemo(
    () =>
      [
        {
          label: "高楼层无电梯",
          count: listings.filter((listing) => !listing.isElevator && listing.floor.band === "high")
            .length,
          tone: "var(--risk)",
          detail: "后续通勤和搬运成本高",
        },
        {
          label: "超小面积",
          count: listings.filter((listing) => listing.area < 30).length,
          tone: "var(--avg)",
          detail: "30㎡以下，更适合短期过渡",
        },
        {
          label: "疑似价格异常",
          count: listings.filter((listing) =>
            listing.scoreBreakdown.notes.some(
              (note) => note.includes("价格明显偏离") || note.includes("价格低得反常"),
            ),
          ).length,
          tone: "var(--risk)",
          detail: "需要现场核验真实状态",
        },
        {
          label: "付款方式待确认",
          count: listings.filter((listing) => listing.paymentTerms === "待确认").length,
          tone: "var(--avg)",
          detail: "签约前确认付款周期",
        },
        {
          label: "地下/半地下",
          count: listings.filter((listing) => listing.floor.band === "basement").length,
          tone: "var(--risk)",
          detail: "优先确认采光和通风",
        },
      ].filter((item) => item.count > 0),
    [listings],
  );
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

  const displayedShortlist = useMemo(() => {
    if (!resolvedAiAnalysis?.shortlist?.length) {
      return shortlist.map((item) => ({
        listing: item,
        fitScore: item.decisionScore,
        verdict: buildVerdict(item.decisionScore),
        reason: item.analysisReason,
        cautions: item.cons.slice(0, 2),
      }));
    }

    return resolvedAiAnalysis.shortlist
      .map((item) => {
        const listing = listingMap.get(item.listingId);
        if (!listing) {
          return null;
        }

        return {
          listing,
          fitScore: item.fitScore,
          verdict: item.verdict,
          reason: item.reason,
          cautions: item.cautions,
        };
      })
      .filter(Boolean) as Array<{
      listing: NormalizedListing;
      fitScore: number;
      verdict: "strong_match" | "good_option" | "watchlist";
      reason: string;
      cautions: string[];
    }>;
  }, [listingMap, resolvedAiAnalysis, shortlist]);

  const displayedRegionInsights = resolvedAiAnalysis?.regionInsights?.length
    ? resolvedAiAnalysis.regionInsights
    : opportunityRegions.map((item) => ({
        region: item.regionName,
        summary: `${item.count} 套，均分 ${item.averageScore}，均单价 ¥${item.averageUnitPrice}/㎡。`,
        opportunity: `低风险占比 ${formatPercent(item.lowRiskRate)}，可先看这一区域的稳定盘。`,
        caution: `高风险占比 ${formatPercent(item.highRiskRate)}，看房时要补核验。`,
      }));
  const displayedRiskChecks =
    resolvedAiAnalysis?.riskChecks?.length
      ? resolvedAiAnalysis.riskChecks
      : riskStats.map((item) => `${item.label}：${item.detail}`);

  return (
    <div className="space-y-3">
      <div className="overflow-hidden rounded-[24px] border border-white/70 bg-[linear-gradient(135deg,rgba(20,54,42,0.96),rgba(52,92,72,0.92))] px-4 py-4 text-white shadow-[0_18px_42px_rgba(18,42,30,0.18)]">
        <p className="text-[11px] font-semibold tracking-[0.16em] text-white/60 uppercase">
          选房驾驶舱
        </p>
        <p className="mt-2 text-lg font-semibold">
          {analysisLoading
            ? "正在根据当前筛选结果重新分析…"
            : resolvedAiAnalysis?.summary ?? "先看市场基线，再缩小到值得实勘的房源。"}
        </p>
        <div className="mt-3 flex flex-wrap gap-2 text-[11px] text-white/70">
          <span className="rounded-full bg-white/10 px-2.5 py-1">
            {analysisLoading
              ? "AI 正在重算当前筛选结果"
              : resolvedAiAnalysis?.meta.source === "remote"
                ? `AI 在线分析 · ${resolvedAiAnalysis.meta.model}`
                : resolvedAiAnalysis?.meta.source === "fallback"
                  ? "本地兜底分析"
                  : "等待 AI 分析"}
          </span>
          {!!resolvedAnalysisError && (
            <span className="rounded-full bg-[rgba(209,74,58,0.18)] px-2.5 py-1 text-white">
              {resolvedAnalysisError}
            </span>
          )}
        </div>
        <div className="mt-4 grid grid-cols-2 gap-2">
          {[
            { label: "在看房源", value: `${totalCount} 套`, meta: "当前筛选口径" },
            {
              label: "市场中位租金",
              value: `¥${marketStats.medianPrice}`,
              meta: `${marketStats.medianArea}㎡ 中位面积`,
            },
            {
              label: "中位单价",
              value: `¥${marketStats.medianUnitPrice}/㎡`,
              meta: `${marketStats.medianScore} 分中位得分`,
            },
            {
              label: "低风险占比",
              value: formatPercent(marketStats.lowRiskRate),
              meta: `${formatPercent(marketStats.highRiskRate)} 高风险`,
            },
          ].map((item) => (
            <div className="rounded-[18px] bg-white/10 px-3 py-3" key={item.label}>
              <p className="text-[11px] text-white/62">{item.label}</p>
              <p className="mt-1 text-base font-semibold">{item.value}</p>
              <p className="mt-1 text-[11px] text-white/58">{item.meta}</p>
            </div>
          ))}
        </div>
        {bestBudgetBand && (
          <div className="mt-4 rounded-[18px] border border-white/14 bg-white/8 px-3.5 py-3">
            <p className="text-[11px] font-semibold tracking-[0.14em] text-white/62 uppercase">
              当前预算甜点
            </p>
            <p className="mt-1 text-sm font-semibold">{bestBudgetBand.band} 这档更均衡</p>
            <p className="mt-1 text-[12px] leading-5 text-white/70">
              共 {bestBudgetBand.count} 套，低风险 {formatPercent(bestBudgetBand.lowRiskRate)}，均分{" "}
              {bestBudgetBand.avgScore}，适合作为第一轮重点筛查区间。
            </p>
          </div>
        )}
        {!!resolvedAiAnalysis?.marketSignals?.length && (
          <div className="mt-4 grid gap-2">
            {resolvedAiAnalysis.marketSignals.slice(0, 4).map((item) => (
              <div
                className="rounded-[18px] bg-white/8 px-3 py-3 text-[12px] leading-5 text-white/84"
                key={item}
              >
                {item}
              </div>
            ))}
          </div>
        )}
      </div>

      {!!resolvedAiAnalysis?.selectionStrategy?.length && (
        <div className="rounded-[24px] border border-white/70 bg-white/72 px-4 py-4">
          <p className="text-[11px] font-semibold tracking-[0.14em] text-[#66786e] uppercase">
            AI 选房策略
          </p>
          <div className="mt-3 space-y-2">
            {resolvedAiAnalysis.selectionStrategy.map((item) => (
              <div className="rounded-[18px] bg-[#f4f7f1] px-3 py-3 text-[13px] leading-6 text-[#214033]" key={item}>
                {item}
              </div>
            ))}
          </div>
          <div className="mt-3 rounded-[18px] bg-[#17362a] px-3.5 py-3 text-[13px] leading-6 text-white">
            {resolvedAiAnalysis.budgetAdvice}
          </div>
        </div>
      )}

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

      <div className="grid gap-3">
        <div className="rounded-[24px] border border-white/70 bg-white/72 px-4 py-4">
          <p className="text-[11px] font-semibold tracking-[0.14em] text-[#66786e] uppercase">
            预算效率带
          </p>
          <p className="mt-1 text-sm font-semibold text-[#17362a]">每个价格段的得分、风险和单价表现</p>
          <div className="mt-4 space-y-2.5">
            {budgetStats.map((item) => (
              <div className="rounded-[18px] bg-[#f4f7f1] px-3 py-3" key={item.band}>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-sm font-semibold text-[#17362a]">{item.band}</p>
                    <p className="mt-1 text-[11px] text-[#607066]">
                      {item.count} 套 · 占比 {formatPercent(item.share)}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="text-sm font-semibold text-[#17362a]">{item.avgScore} 分</p>
                    <p className="mt-1 text-[11px] text-[#607066]">均单价 ¥{item.avgUnitPrice}/㎡</p>
                  </div>
                </div>
                <div className="mt-3 h-2 rounded-full bg-[#e0e7dd]">
                  <div
                    className="h-full rounded-full bg-[linear-gradient(90deg,#2c6e52,#7cb08c)]"
                    style={{ width: `${clamp(item.lowRiskRate, 8, 100)}%` }}
                  />
                </div>
                <p className="mt-2 text-[11px] text-[#607066]">
                  低风险占比 {formatPercent(item.lowRiskRate)}，适合用来控制预算和踩坑概率。
                </p>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-[24px] border border-white/70 bg-white/72 px-4 py-4">
          <p className="text-[11px] font-semibold tracking-[0.14em] text-[#66786e] uppercase">
            面积与户型结构
          </p>
          <p className="mt-1 text-sm font-semibold text-[#17362a]">判断当前市场偏刚需还是改善</p>
          <div className="mt-4 space-y-2.5">
            {areaBandStats.map((item) => (
              <div key={item.label}>
                <div className="flex items-center justify-between text-[12px] font-medium text-[#22392e]">
                  <span>{item.label}</span>
                  <span>{formatBandShare(item.count, totalCount)}</span>
                </div>
                <div className="mt-1.5 h-2 rounded-full bg-[#e2e8e0]">
                  <div
                    className="h-full rounded-full bg-[linear-gradient(90deg,#c6b77f,#d7cfaa)]"
                    style={{
                      width: `${clamp((item.count / Math.max(totalCount, 1)) * 100, 6, 100)}%`,
                    }}
                  />
                </div>
              </div>
            ))}
          </div>
          <div className="mt-5 space-y-2.5">
            {roomTypeStats.map((item) => (
              <div className="rounded-[18px] bg-[#f4f7f1] px-3 py-3" key={item.roomType}>
                <div className="flex items-center justify-between gap-3">
                  <p className="text-sm font-semibold text-[#17362a]">{item.roomType}</p>
                  <p className="text-[12px] font-semibold text-[#17362a]">{item.count} 套</p>
                </div>
                <p className="mt-1 text-[11px] text-[#607066]">
                  均分 {item.avgScore} · 均单价 ¥{item.avgUnitPrice}/㎡ · 低风险{" "}
                  {formatPercent(item.lowRiskRate)}
                </p>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="grid gap-3">
        <div className="rounded-[24px] border border-white/70 bg-white/72 px-4 py-4">
          <p className="text-[11px] font-semibold tracking-[0.14em] text-[#66786e] uppercase">
            区域机会榜
          </p>
          <p className="mt-1 text-sm font-semibold text-[#17362a]">优先看 AI 认为更有机会出好房的区域</p>
          <div className="mt-4 space-y-2.5">
            {displayedRegionInsights.map((item, index) => (
              <div className="rounded-[18px] bg-[#f4f7f1] px-3 py-3" key={item.region}>
                <p className="text-sm font-semibold text-[#17362a]">
                  {index + 1}. {item.region}
                </p>
                <p className="mt-1 text-[12px] leading-5 text-[#476055]">{item.summary}</p>
                <p className="mt-2 text-[11px] leading-5 text-[#214033]">机会：{item.opportunity}</p>
                <p className="mt-1 text-[11px] leading-5 text-[#7b5d45]">注意：{item.caution}</p>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-[24px] border border-white/70 bg-white/72 px-4 py-4">
          <p className="text-[11px] font-semibold tracking-[0.14em] text-[#66786e] uppercase">
            优先实勘清单
          </p>
          <p className="mt-1 text-sm font-semibold text-[#17362a]">当前筛选语境下，AI 更建议先去看这些房源</p>
          <div className="mt-4 space-y-2.5">
            {displayedShortlist.map(({ listing, fitScore, verdict, reason, cautions }, index) => {
              const isSelected = selectedId === listing.id;

              return (
                <button
                  className={`w-full rounded-[20px] border px-3 py-3 text-left transition ${
                    isSelected
                      ? "border-[#b8d2c1] bg-[linear-gradient(180deg,rgba(247,251,247,0.98)_0%,rgba(238,246,239,0.98)_100%)] shadow-[0_16px_28px_rgba(27,54,42,0.10)]"
                      : "border-[#e2e7de] bg-[#f8faf7] hover:border-[#d3ddd3] hover:bg-white"
                  }`}
                  key={listing.id}
                  onClick={() => onSelectListing?.(listing.id)}
                  type="button"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-[12px] font-semibold text-[#6a7a71]">#{index + 1} 优先看</p>
                      <p className="mt-1 truncate text-sm font-semibold text-[#17362a]">
                        {listing.community || listing.title}
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="text-sm font-semibold text-[#17362a]">¥{listing.price}</p>
                      <p className="mt-1 text-[11px] text-[#607066]">AI {fitScore} 分</p>
                    </div>
                  </div>
                  <p className="mt-2 text-[12px] text-[#4d6055]">
                    {listing.area}㎡ · {listing.roomType} · {listing.region} · ¥{listing.pricePerSqm}/㎡
                  </p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <span
                      className="rounded-full px-2 py-1 text-[11px] font-medium"
                      style={{
                        backgroundColor: `${riskTone(listing.riskLevel)}22`,
                        color: riskTone(listing.riskLevel),
                      }}
                    >
                      {listing.riskLevel === "low"
                        ? "低风险"
                        : listing.riskLevel === "medium"
                          ? "中风险"
                          : "高风险"}
                    </span>
                    <span className="rounded-full bg-[#edf3ea] px-2 py-1 text-[11px] font-medium text-[#365446]">
                      {verdict === "strong_match"
                        ? "强匹配"
                        : verdict === "good_option"
                          ? "可优先比较"
                          : "观察名单"}
                    </span>
                  </div>
                  <p className="mt-2 text-[12px] leading-5 text-[#214033]">{reason}</p>
                  {!!cautions.length && (
                    <p className="mt-1 text-[11px] leading-5 text-[#7b5d45]">
                      注意：{cautions.join("；")}
                    </p>
                  )}
                </button>
              );
            })}
          </div>
        </div>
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

      {!!displayedRiskChecks.length && (
        <div className="rounded-[24px] border border-white/70 bg-white/72 px-4 py-4">
          <p className="text-[11px] font-semibold tracking-[0.14em] text-[#66786e] uppercase">
            风险排查
          </p>
          <p className="mt-1 text-sm font-semibold text-[#17362a]">AI 认为实勘时最该优先确认的事项</p>
          <div className="mt-4 grid gap-2 md:grid-cols-2">
            {displayedRiskChecks.map((item) => (
              <div className="rounded-[18px] bg-[#f6f7f2] px-3 py-3 text-[12px] leading-6 text-[#214033]" key={item}>
                {item}
              </div>
            ))}
          </div>
        </div>
      )}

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
  const [isIosSafari, setIsIosSafari] = useState(false);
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
  const [desktopAnalysisCollapsed, setDesktopAnalysisCollapsed] = useState(false);
  const [desktopListCollapsed, setDesktopListCollapsed] = useState(false);
  const [desktopListDensity, setDesktopListDensity] =
    useState<ListDensity>(DEFAULT_DESKTOP_LIST_DENSITY);
  const [desktopDockOrder, setDesktopDockOrder] =
    useState<DesktopDockCardKey[]>([...DESKTOP_DOCK_ORDER]);
  const [desktopDraggingCard, setDesktopDraggingCard] = useState<DesktopDockCardKey | null>(null);
  const [desktopDropTarget, setDesktopDropTarget] = useState<DesktopDockCardKey | null>(null);
  const [listingAnalysis, setListingAnalysis] = useState<PortfolioAnalysisResult | null>(null);
  const [listingAnalysisLoading, setListingAnalysisLoading] = useState(false);
  const [listingAnalysisError, setListingAnalysisError] = useState<string | null>(null);
  const [selectedListingAnalysis, setSelectedListingAnalysis] =
    useState<SelectedListingAnalysisResult | null>(null);
  const [selectedListingAnalysisCache, setSelectedListingAnalysisCache] = useState<
    Record<string, SelectedListingAnalysisResult>
  >({});
  const [selectedListingAnalysisError, setSelectedListingAnalysisError] = useState<string | null>(null);
  const [selectedListingAnalysisLoading, setSelectedListingAnalysisLoading] = useState(false);
  const [selectedListingAnalysisProgress, setSelectedListingAnalysisProgress] =
    useState<SelectedListingAnalysisProgress | null>(null);
  const desktopModalDragControls = useDragControls();
  const desktopModalConstraintRef = useRef<HTMLDivElement | null>(null);
  const requestTimerRef = useRef<number | null>(null);
  const listingsAbortRef = useRef<AbortController | null>(null);
  const listingsResponseCacheRef = useRef<Map<string, NormalizedListing[]>>(new Map());
  const listingAnalysisResponseCacheRef = useRef<Map<string, PortfolioAnalysisResult>>(new Map());
  const lastRequestKeyRef = useRef(
    buildListingsRequestKey({
      query: "",
      region: "",
      minPrice: "",
      maxPrice: "",
    }),
  );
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
  const analysisScoreRequestKey = useMemo(
    () => filteredListings.map((listing) => listing.id).join("|"),
    [filteredListings],
  );
  const listingAnalysisScoreMap = useMemo(
    () => new Map((listingAnalysis?.listingScores ?? []).map((item) => [item.listingId, item.fitScore])),
    [listingAnalysis],
  );
  const rankedFilteredListings = useMemo(
    () =>
      filteredListings
        .map((listing) => ({
          ...listing,
          aiFitScore: listingAnalysisScoreMap.get(listing.id) ?? listing.aiFitScore ?? undefined,
          aiSummary: getListingCardSummary(listing, selectedListingAnalysisCache[listing.id]),
        }))
        .sort((left, right) => {
          const scoreGap = getListingFitScore(right) - getListingFitScore(left);
          if (scoreGap !== 0) return scoreGap;
          return left.price - right.price;
        }),
    [filteredListings, listingAnalysisScoreMap, selectedListingAnalysisCache],
  );
  const deferredFilteredListings = useDeferredValue(rankedFilteredListings);
  const selectedListing =
    selectedId
      ? rankedFilteredListings.find((listing) => listing.id === selectedId) ?? null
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
  const mobileBottomSafePadding = isIosSafari
    ? "calc(env(safe-area-inset-bottom, 0px) + 12px)"
    : "12px";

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
      const rowHeight = isDesktop
        ? getListRowHeight(desktopListDensity)
        : getListRowHeight(DEFAULT_LIST_DENSITY);
      const viewportForSelection = isDesktop
        ? desktopListCollapsed
          ? 220
          : 560
        : mobileViewportHeight;
      const targetTop = Math.max(
        0,
        selectedIndex * rowHeight - Math.max(0, viewportForSelection * 0.32),
      );

      setSheetListScrollTop(targetTop);
    },
    [desktopListCollapsed, desktopListDensity, mobileViewportHeight],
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
        alignSelectionInList(nextSelectedId, rankedFilteredListings);
      }
    },
    [alignSelectionInList, rankedFilteredListings],
  );

  const handleOpenListingAnalysis = useCallback(
    (listingId: string) => {
      const cached = selectedListingAnalysisCache[listingId] ?? null;
      setSelectedListingAnalysis(cached);
      setSelectedListingAnalysisError(null);
      setSelectedListingAnalysisLoading(!cached);
      setSelectedListingAnalysisProgress(
        cached
          ? null
          : {
              stage: "page",
              progress: 3,
              label: "初始化分析任务",
              detail: "已收到请求，准备开始分析。",
            },
      );
      handleSelectListing(listingId);
      setHandoffListingId(listingId);
    },
    [handleSelectListing, selectedListingAnalysisCache],
  );

  const fetchListings = useCallback(
    (options?: { immediate?: boolean }) => {
      const requestKey = buildListingsRequestKey({
        query,
        region,
        minPrice,
        maxPrice,
      });

      if (requestKey === lastRequestKeyRef.current) {
        return;
      }

      const run = () => {
        const cachedPayload = listingsResponseCacheRef.current.get(requestKey);
        if (cachedPayload) {
          lastRequestKeyRef.current = requestKey;
          startTransition(() => {
            setServerListings(cachedPayload);
          });
          setIsLoading(false);
          return;
        }

        listingsAbortRef.current?.abort();
        const controller = new AbortController();
        listingsAbortRef.current = controller;
        lastRequestKeyRef.current = requestKey;
        setIsLoading(true);
        void fetch(`/api/listings?${requestKey}`, {
          signal: controller.signal,
        })
          .then(async (response) => {
            if (!response.ok) {
              throw new Error("Failed to fetch listings.");
            }

            return (await response.json()) as NormalizedListing[];
          })
          .then((payload) => {
            listingsResponseCacheRef.current.set(requestKey, payload);
            startTransition(() => {
              setServerListings(payload);
            });
          })
          .catch((error: unknown) => {
            if (controller.signal.aborted) {
              return;
            }

            console.error("Failed to fetch listings", error);
          })
          .finally(() => {
            if (listingsAbortRef.current === controller) {
              listingsAbortRef.current = null;
            }

            if (!controller.signal.aborted) {
              setIsLoading(false);
            }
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
      listingsAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    fetchListings({ immediate: true });
  }, [fetchListings, filterKey]);

  useEffect(() => {
    if (!filteredListings.length) {
      setListingAnalysis(null);
      setListingAnalysisError(null);
      setListingAnalysisLoading(false);
      return;
    }

    const cachedAnalysis = listingAnalysisResponseCacheRef.current.get(analysisScoreRequestKey);
    if (cachedAnalysis) {
      setListingAnalysis(cachedAnalysis);
      setListingAnalysisError(null);
      setListingAnalysisLoading(false);
      return;
    }

    const controller = new AbortController();
    setListingAnalysis(null);
    setListingAnalysisError(null);
    setListingAnalysisLoading(true);

    void fetch("/api/analysis", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        ids: filteredListings.map((listing) => listing.id),
      }),
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) {
          throw new Error("score_request_failed");
        }

        return (await response.json()) as PortfolioAnalysisResult;
      })
      .then((payload) => {
        listingAnalysisResponseCacheRef.current.set(analysisScoreRequestKey, payload);
        setListingAnalysis(payload);
        setListingAnalysisError(null);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) {
          return;
        }

        console.error("Failed to load AI fit scores", error);
        setListingAnalysisError("AI 分析暂时不可用，先展示改进后的本地评分。");
      })
      .finally(() => {
        if (controller.signal.aborted) {
          return;
        }

        setListingAnalysisLoading(false);
      });

    return () => controller.abort();
  }, [analysisScoreRequestKey, filteredListings]);

  useEffect(() => {
    if (!selectedListing || !handoffOpen) {
      return;
    }

    const cachedAnalysis = selectedListingAnalysisCache[selectedListing.id];
    if (cachedAnalysis) {
      setSelectedListingAnalysis(cachedAnalysis);
      setSelectedListingAnalysisProgress(null);
      setSelectedListingAnalysisError(null);
      setSelectedListingAnalysisLoading(false);
      return;
    }

    const controller = new AbortController();

    void (async () => {
      try {
        const response = await fetch("/api/listing-analysis", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            id: selectedListing.id,
          }),
          signal: controller.signal,
        });

        if (!response.ok || !response.body) {
          throw new Error("selected_listing_analysis_stream_failed");
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";

        while (true) {
          const { done, value } = await reader.read();
          if (done) {
            break;
          }

          buffer += decoder.decode(value, { stream: true });
          const chunks = buffer.split("\n\n");
          buffer = chunks.pop() ?? "";

          for (const chunk of chunks) {
            const eventLine = chunk
              .split("\n")
              .find((line) => line.startsWith("event:"));
            const dataLine = chunk
              .split("\n")
              .find((line) => line.startsWith("data:"));

            if (!eventLine || !dataLine) {
              continue;
            }

            const event = eventLine.replace("event:", "").trim();
            const data = JSON.parse(dataLine.replace("data:", "").trim()) as
              | SelectedListingAnalysisProgress
              | SelectedListingAnalysisResult
              | { message?: string };

            if (event === "progress") {
              setSelectedListingAnalysisProgress(data as SelectedListingAnalysisProgress);
              continue;
            }

            if (event === "result") {
              const analysis = data as SelectedListingAnalysisResult;
              setSelectedListingAnalysis(analysis);
              setSelectedListingAnalysisCache((current) => ({
                ...current,
                [selectedListing.id]: analysis,
              }));
              setSelectedListingAnalysisProgress({
                stage: "finalize",
                progress: 100,
                label: "整理分析结果",
                detail: "分析完成。",
              });
              setSelectedListingAnalysisError(null);
              setSelectedListingAnalysisLoading(false);
              continue;
            }

            if (event === "error") {
              throw new Error(
                (data as { message?: string }).message ?? "selected_listing_analysis_stream_error",
              );
            }
          }
        }
      } catch (error: unknown) {
        if (controller.signal.aborted) {
          return;
        }

        console.error("Failed to load selected listing analysis", error);
        setSelectedListingAnalysis(null);
        setSelectedListingAnalysisProgress(null);
        setSelectedListingAnalysisError("AI 分析暂时不可用，请先查看基础房源信息。");
        setSelectedListingAnalysisLoading(false);
      }
    })();

    return () => controller.abort();
  }, [handoffOpen, selectedListing, selectedListingAnalysisCache]);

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

  const handleDesktopCardDragStart = useCallback(
    (event: ReactDragEvent<HTMLDivElement>, key: DesktopDockCardKey) => {
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("text/plain", key);
      setDesktopDraggingCard(key);
      setDesktopDropTarget(key);
    },
    [],
  );

  const handleDesktopCardDragOver = useCallback(
    (event: ReactDragEvent<HTMLDivElement>, key: DesktopDockCardKey) => {
      event.preventDefault();

      if (!desktopDraggingCard || desktopDraggingCard === key) {
        return;
      }

      if (desktopDropTarget !== key) {
        setDesktopDropTarget(key);
      }
    },
    [desktopDraggingCard, desktopDropTarget],
  );

  const handleDesktopCardDragEnd = useCallback(() => {
    setDesktopDraggingCard(null);
    setDesktopDropTarget(null);
  }, []);

  const handleDesktopCardDrop = useCallback(
    (event: ReactDragEvent<HTMLDivElement>, key: DesktopDockCardKey) => {
      event.preventDefault();
      const sourceKey =
        desktopDraggingCard ??
        (event.dataTransfer.getData("text/plain") as DesktopDockCardKey | "");

      if (!sourceKey || sourceKey === key) {
        setDesktopDraggingCard(null);
        setDesktopDropTarget(null);
        return;
      }

      setDesktopDockOrder((current) => reorderDockCards(current, sourceKey, key));
      setDesktopDraggingCard(null);
      setDesktopDropTarget(null);
    },
    [desktopDraggingCard],
  );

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
            analysisError={listingAnalysisError}
            analysisLoading={listingAnalysisLoading}
            analysisPayload={listingAnalysis}
            heatmapMetric={heatmapMetric}
            listings={deferredFilteredListings}
            mapZoom={mapZoom}
            onSelectListing={(id) => handleSelectListing(id)}
            selectedId={selectedId}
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
          onOpenAnalysis={handleOpenListingAnalysis}
          onSelect={(id) => handleSelectListing(id)}
          selectedId={selectedId}
          setListScrollTop={setSheetListScrollTop}
          viewportHeight={mobileViewportHeight}
        />
      </div>
    );
  })();

  const desktopDockCards: Record<
    DesktopDockCardKey,
    {
      title: string;
      subtitle: string;
      summary: string;
      collapsed: boolean;
      onToggle: () => void;
      bodyClassName?: string;
      collapsedBodyClassName?: string;
      className?: string;
      trailing?: ReactNode;
      content: ReactNode;
    }
  > = {
    filter: {
      title: "筛选条件",
      subtitle: "Filters",
      summary: `${filteredListings.length} 套结果，拖动可调整卡片顺序`,
      collapsed: desktopFilterCollapsed,
      onToggle: () => setDesktopFilterCollapsed((current) => !current),
      content: (
        <div className="px-4 pb-4 pt-1">
          <FilterControls
            decorationFilter={decorationFilter}
            decorationOptions={decorationOptions}
            elevatorFilter={elevatorFilter}
            filteredCount={filteredListings.length}
            floorBandFilter={floorBandFilter}
            isLoading={isLoading}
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
      ),
    },
    analysis: {
      title: "数据分析",
      subtitle: "Analysis",
      summary: `${showHeatmap ? "热力图已开" : "热力图已关"} · ${heatmapMetric}`,
      collapsed: desktopAnalysisCollapsed,
      onToggle: () => setDesktopAnalysisCollapsed((current) => !current),
      bodyClassName: "min-h-0",
      collapsedBodyClassName: "overflow-hidden",
      content: (
        <div className="max-h-[min(72vh,920px)] overflow-y-auto px-4 pb-4 pt-1 scrollbar-none">
          <AnalysisControls
            analysisError={listingAnalysisError}
            analysisLoading={listingAnalysisLoading}
            analysisPayload={listingAnalysis}
            heatmapMetric={heatmapMetric}
            listings={deferredFilteredListings}
            mapZoom={mapZoom}
            onSelectListing={(id) => handleSelectListing(id)}
            selectedId={selectedId}
            setHeatmapMetric={setHeatmapMetric}
            setShowHeatmap={setShowHeatmap}
            showHeatmap={showHeatmap}
          />
        </div>
      ),
    },
    list: {
      title: "房源列表",
      subtitle: "Results",
      summary:
        desktopListDensity === "compact"
          ? "紧凑模式，更像原生房产 App"
          : "舒展模式，保留更多呼吸感",
      collapsed: desktopListCollapsed,
      onToggle: () => setDesktopListCollapsed((current) => !current),
      bodyClassName: "min-h-0 flex-1",
      className: "min-h-0 flex-1",
      collapsedBodyClassName: "min-h-0 overflow-hidden",
      trailing: (
        <div className="rounded-full bg-[#eef3ed] p-1">
          <button
            className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
              desktopListDensity === "compact"
                ? "bg-[#17362a] text-white"
                : "text-[#486055]"
            }`}
            onClick={() => setDesktopListDensity("compact")}
            type="button"
          >
            紧凑
          </button>
          <button
            className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
              desktopListDensity === "comfortable"
                ? "bg-[#17362a] text-white"
                : "text-[#486055]"
            }`}
            onClick={() => setDesktopListDensity("comfortable")}
            type="button"
          >
            舒展
          </button>
        </div>
      ),
      content: (
        <ListingVirtualList
          density={desktopListDensity}
          listHeight={desktopListCollapsed ? 0 : "100%"}
          viewportHeight={desktopListCollapsed ? 220 : 560}
          listScrollTop={sheetListScrollTop}
          listings={deferredFilteredListings}
          onOpenAnalysis={handleOpenListingAnalysis}
          onSelect={(id) => handleSelectListing(id)}
          selectedId={selectedId}
          setListScrollTop={setSheetListScrollTop}
        />
      ),
    },
  };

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

  useEffect(() => {
    setIsIosSafari(isIosSafariBrowser());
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
            onOpenAnalysis={handleOpenListingAnalysis}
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

        <div
          className="pointer-events-none absolute inset-x-0 bottom-0 z-20 flex justify-center px-3"
          style={{ paddingBottom: mobileBottomSafePadding }}
        >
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

            <div
              className="flex min-h-0 flex-1 flex-col px-3 pt-3"
              style={{ paddingBottom: mobileBottomSafePadding }}
            >
              {activeSheetPanel}
            </div>
          </div>
        </div>

        <AnimatePresence>
          {selectedListing && handoffOpen && (
            <motion.div
              animate={{ opacity: 1 }}
              className="absolute inset-x-2 top-auto z-30 pointer-events-none flex justify-center sm:inset-x-3 sm:top-3 sm:bottom-auto"
              style={{ bottom: isIosSafari ? "calc(env(safe-area-inset-bottom, 0px) + 8px)" : "8px" }}
              exit={{ opacity: 0 }}
              initial={{ opacity: 0 }}
            >
              <motion.div
                animate={{ opacity: 1, y: 0, scale: 1 }}
                className="glass-panel pointer-events-auto flex w-full max-w-[560px] max-h-[min(78svh,860px)] flex-col overflow-hidden rounded-[24px] border border-white/72 shadow-[0_30px_80px_rgba(18,35,28,0.24)] sm:max-h-[calc(100svh-72px)] sm:rounded-[28px]"
                exit={{ opacity: 0, y: 12, scale: 0.985 }}
                initial={{ opacity: 0, y: 18, scale: 0.985 }}
                transition={{ duration: 0.24, ease: "easeOut" }}
              >
                <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[#e7ede6] bg-[linear-gradient(180deg,rgba(255,255,255,0.82),rgba(245,248,242,0.72))] px-3 py-3 sm:flex-nowrap sm:items-center sm:gap-3 sm:px-4">
                  <div className="min-w-0">
                    <p className="text-[11px] font-semibold tracking-[0.14em] text-[#66786e] uppercase">
                      平台查看
                    </p>
                    <p className="truncate text-sm font-semibold text-[#17362a]">
                      {selectedListing.community || selectedListing.title}
                    </p>
                  </div>
                  <div className="flex w-full items-center gap-2 sm:w-auto">
                    <a
                      className="min-h-[36px] flex-1 rounded-full border border-[#d6ddd3] px-3 py-1.5 text-center text-[12px] font-medium text-[#274236] sm:flex-none"
                      href={selectedListing.sourceUrl}
                      rel="noreferrer"
                      target="_blank"
                    >
                      打开平台页面
                    </a>
                    <button
                      className="min-h-[36px] rounded-full bg-[#17362a] px-3 py-1.5 text-[12px] font-medium text-white"
                      onClick={() => {
                        setHandoffListingId(null);
                        setSelectedListingAnalysisLoading(false);
                        setSelectedListingAnalysisProgress(null);
                      }}
                      type="button"
                    >
                      关闭
                    </button>
                  </div>
                </div>
                <div className="overflow-y-auto bg-[linear-gradient(180deg,#f1f4ed_0%,#edf1e8_100%)] px-3 py-3 sm:px-6 sm:py-6">
                  <SelectedListingAnalysisPanel
                    analysis={selectedListingAnalysis}
                    error={selectedListingAnalysisError}
                    isLoading={selectedListingAnalysisLoading}
                    progress={selectedListingAnalysisProgress}
                  />
                  <div className="mt-3 rounded-[20px] border border-[#dce4da] bg-[rgba(255,255,255,0.72)] p-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.55)] sm:mt-4 sm:rounded-[24px] sm:p-5">
                    <p className="text-[11px] font-semibold tracking-[0.16em] text-[#6a7b72] uppercase">
                      Platform Link
                    </p>
                    <p className="mt-2 text-base font-semibold text-[#17362a] sm:text-lg">
                      去原平台查看完整信息
                    </p>
                    <div className="mt-3 rounded-[16px] bg-[#eff4ef] px-3 py-3 sm:mt-4 sm:rounded-[18px] sm:px-4">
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
                    <div className="mt-3 flex flex-col gap-2 sm:mt-4 sm:flex-row sm:flex-wrap">
                      <a
                        className="group inline-flex min-h-[52px] items-center justify-between gap-3 rounded-[20px] border border-[#d7e1d8] bg-[linear-gradient(180deg,#ffffff_0%,#f7faf6_100%)] px-4 py-3 text-left text-[#17362a] shadow-[0_8px_18px_rgba(24,44,34,0.06)] transition-colors duration-200 hover:border-[#c7d5ca] hover:bg-white sm:min-w-[220px]"
                        href={selectedListing.sourceUrl}
                        rel="noreferrer"
                        target="_blank"
                      >
                        <span className="min-w-0">
                          <span className="block text-[11px] font-semibold tracking-[0.14em] text-[#7a8a81] uppercase">
                            Platform
                          </span>
                          <span className="mt-0.5 block text-sm font-semibold text-[#17362a]">
                            前往原平台
                          </span>
                        </span>
                        <span
                          aria-hidden="true"
                          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[#d9e3db] bg-[#f3f7f3] text-[14px] text-[#355846] transition-transform duration-200 group-hover:translate-x-0.5"
                        >
                          ↗
                        </span>
                      </a>
                      <button
                        className="rounded-[18px] border border-[#d6ddd3] bg-white/80 px-4 py-2.5 text-sm font-semibold text-[#274236] shadow-[inset_0_1px_0_rgba(255,255,255,0.75)] transition-colors duration-200 hover:bg-white"
                        onClick={() => navigator.clipboard?.writeText(selectedListing.sourceUrl)}
                        type="button"
                      >
                        复制链接
                      </button>
                    </div>
                  </div>
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>
      </section>

      <section className="hidden min-h-screen lg:grid lg:grid-cols-[440px_minmax(0,1fr)]">
        <aside className="flex h-screen min-h-0 flex-col border-r border-[#dde4d8] bg-[linear-gradient(180deg,#f7f8f2_0%,#eef3ea_100%)] px-4 py-4">
          <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto pr-1 scrollbar-none">
            <div className="glass-panel rounded-[30px] px-4 py-4">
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
              <div className="mt-4 flex items-center justify-between rounded-[22px] bg-[#f4f7f1] px-3 py-3">
                <div>
                  <p className="text-[11px] font-semibold tracking-[0.14em] text-[#66786e] uppercase">
                    Dock 模式
                  </p>
                  <p className="mt-1 text-[12px] text-[#5f7067]">
                    卡片可拖拽吸附排序，也可以单独折叠。
                  </p>
                </div>
                <div className="rounded-full bg-white px-2.5 py-1 text-[11px] font-semibold text-[#274236]">
                  左侧自由编排
                </div>
              </div>
            </div>

            {desktopDockOrder.map((cardKey) => {
              const card = desktopDockCards[cardKey];

              return (
                <DockCard
                  bodyClassName={card.bodyClassName}
                  cardKey={cardKey}
                  className={card.className}
                  collapsed={card.collapsed}
                  collapsedBodyClassName={card.collapsedBodyClassName}
                  dragging={desktopDraggingCard === cardKey}
                  dropTarget={desktopDropTarget === cardKey && desktopDraggingCard !== cardKey}
                  key={cardKey}
                  onDragEnd={handleDesktopCardDragEnd}
                  onDragOver={handleDesktopCardDragOver}
                  onDragStart={handleDesktopCardDragStart}
                  onDrop={handleDesktopCardDrop}
                  onToggle={card.onToggle}
                  subtitle={card.subtitle}
                  summary={card.summary}
                  title={card.title}
                  trailing={card.trailing}
                >
                  {card.content}
                </DockCard>
              );
            })}
          </div>
        </aside>

        <section className="relative min-h-screen overflow-hidden">
          <div className="absolute inset-0">
            <MapPanel
              bottomInset={0}
              heatmapMetric={heatmapMetric}
              initialBounds={bounds}
              listings={deferredFilteredListings}
              onOpenAnalysis={handleOpenListingAnalysis}
              onSelect={(id) => handleSelectListing(id, { alignInList: true })}
              onHeatmapMetricChange={setHeatmapMetric}
              onShowHeatmapChange={setShowHeatmap}
              onViewportChange={handleViewportChange}
              onZoomChange={setMapZoom}
              selectedId={selectedId}
              showHeatmap={showHeatmap}
            />
          </div>

          <AnimatePresence>
            {selectedListing && handoffOpen && (
            <motion.div
              animate={{ opacity: 1 }}
              className="absolute inset-0 z-30 pointer-events-none"
              exit={{ opacity: 0 }}
              initial={{ opacity: 0 }}
            >
              <div
                className="pointer-events-none absolute inset-0 flex items-start justify-center p-6"
                ref={desktopModalConstraintRef}
              >
              <motion.div
                animate={{ opacity: 1, y: 0, scale: 1 }}
                className="glass-panel pointer-events-auto flex w-full max-w-[560px] max-h-[calc(100svh-96px)] flex-col overflow-hidden rounded-[28px]"
                drag
                dragConstraints={desktopModalConstraintRef}
                dragControls={desktopModalDragControls}
                dragElastic={0}
                dragListener={false}
                dragMomentum={false}
                exit={{ opacity: 0, y: 12, scale: 0.985 }}
                initial={{ opacity: 0, y: 18, scale: 0.985 }}
                transition={{ duration: 0.24, ease: "easeOut" }}
              >
                <div
                  className="flex cursor-move items-center justify-between gap-3 border-b border-[#e7ede6] px-4 py-3"
                  onPointerDown={(event) => {
                    desktopModalDragControls.start(event);
                  }}
                >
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
                        setSelectedListingAnalysisLoading(false);
                        setSelectedListingAnalysisProgress(null);
                      }}
                      type="button"
                    >
                      关闭
                    </button>
                  </div>
                </div>
                <div className="overflow-y-auto bg-[#f6f7f2] px-6 py-6">
                  <SelectedListingAnalysisPanel
                    analysis={selectedListingAnalysis}
                    error={selectedListingAnalysisError}
                    isLoading={selectedListingAnalysisLoading}
                    progress={selectedListingAnalysisProgress}
                  />
                  <div className="mt-4 rounded-[24px] border border-[#dce4da] bg-white/78 p-5">
                    <p className="text-lg font-semibold text-[#17362a]">
                      去原平台查看完整信息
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
                        className="group inline-flex min-h-[52px] items-center justify-between gap-3 rounded-[20px] border border-[#d7e1d8] bg-[linear-gradient(180deg,#ffffff_0%,#f7faf6_100%)] px-4 py-3 text-left text-[#17362a] shadow-[0_8px_18px_rgba(24,44,34,0.06)] transition-colors duration-200 hover:border-[#c7d5ca] hover:bg-white sm:min-w-[220px]"
                        href={selectedListing.sourceUrl}
                        rel="noreferrer"
                        target="_blank"
                      >
                        <span className="min-w-0">
                          <span className="block text-[11px] font-semibold tracking-[0.14em] text-[#7a8a81] uppercase">
                            Platform
                          </span>
                          <span className="mt-0.5 block text-sm font-semibold text-[#17362a]">
                            前往原平台
                          </span>
                        </span>
                        <span
                          aria-hidden="true"
                          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[#d9e3db] bg-[#f3f7f3] text-[14px] text-[#355846] transition-transform duration-200 group-hover:translate-x-0.5"
                        >
                          ↗
                        </span>
                      </a>
                      <button
                        className="rounded-[18px] border border-[#d6ddd3] bg-white/80 px-4 py-2.5 text-sm font-semibold text-[#274236] shadow-[inset_0_1px_0_rgba(255,255,255,0.75)] transition-colors duration-200 hover:bg-white"
                        onClick={() => navigator.clipboard?.writeText(selectedListing.sourceUrl)}
                        type="button"
                      >
                        复制链接
                      </button>
                    </div>
                  </div>
                </div>
              </motion.div>
              </div>
            </motion.div>
          )}
          </AnimatePresence>
        </section>
      </section>
    </main>
  );
}
