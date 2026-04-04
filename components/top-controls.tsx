"use client";

import type { BudgetPreset, RecommendationMode } from "@/lib/domain/listings";

const BUDGET_OPTIONS: Array<{ value: BudgetPreset; label: string }> = [
  { value: "value", label: "省预算" },
  { value: "balanced", label: "均衡看" },
  { value: "comfort", label: "住感优先" },
];

export function TopControls({
  mode,
  budgetPreset,
  regionFilter,
  regions,
  onModeChange,
  onBudgetChange,
  onRegionChange,
  onReset,
}: {
  mode: RecommendationMode;
  budgetPreset: BudgetPreset;
  regionFilter: string | null;
  regions: string[];
  onModeChange: (mode: RecommendationMode) => void;
  onBudgetChange: (preset: BudgetPreset) => void;
  onRegionChange: (region: string | null) => void;
  onReset: () => void;
}) {
  return (
    <div className="pointer-events-auto absolute inset-x-4 top-4 z-20 flex flex-col gap-2">
      <div className="glass-panel rounded-[24px] px-4 py-3">
        <div className="flex items-center justify-between gap-4">
          <div>
            <p className="text-[10px] font-semibold tracking-[0.22em] text-[#67776c] uppercase">
              Hengdian Living Map
            </p>
            <h1 className="text-display mt-1 text-lg font-semibold tracking-tight text-[#122019]">
              去看哪几套，一眼先判断
            </h1>
          </div>
          <div className="flex gap-2">
            <button
              className={`rounded-full px-3 py-2 text-sm font-semibold transition ${
                mode === "best"
                  ? "bg-[#183c2d] text-white"
                  : "bg-white/80 text-[#254135]"
              }`}
              data-testid="show-best-button"
              onClick={() => onModeChange(mode === "best" ? "all" : "best")}
              type="button"
            >
              {mode === "best" ? "全部" : "推荐"}
            </button>
            <button
              className="rounded-full border border-[var(--stroke)] bg-white/70 px-3 py-2 text-xs font-medium text-[#2f493c]"
              onClick={onReset}
              type="button"
            >
              重置
            </button>
          </div>
        </div>

        <div className="mt-3 flex items-center gap-2">
          <span className="text-xs font-medium text-[#55685d]">预算</span>
          <div className="flex flex-1 gap-2 overflow-x-auto scrollbar-none">
            {BUDGET_OPTIONS.map((option) => {
              const active = budgetPreset === option.value;

              return (
                <button
                  className={`rounded-full px-4 py-2 text-sm font-medium whitespace-nowrap transition ${
                    active
                      ? "bg-[#f5b56b] text-[#412611]"
                      : "bg-white/70 text-[#3f574b]"
                  }`}
                  key={option.value ?? "all"}
                  onClick={() => onBudgetChange(active ? null : option.value)}
                  type="button"
                >
                  {option.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <div className="flex gap-2 overflow-x-auto scrollbar-none px-1">
        <button
          className={`rounded-full px-3 py-1.5 text-sm font-medium whitespace-nowrap ${
            !regionFilter
              ? "bg-[#183c2d] text-white"
              : "glass-panel text-[#294337]"
          }`}
          onClick={() => onRegionChange(null)}
          type="button"
        >
          全区域
        </button>
        {regions.map((region) => {
          const active = regionFilter === region;

          return (
            <button
              className={`rounded-full px-3 py-1.5 text-sm font-medium whitespace-nowrap ${
                active ? "bg-[#183c2d] text-white" : "glass-panel text-[#294337]"
              }`}
              key={region}
              onClick={() => onRegionChange(active ? null : region)}
              type="button"
            >
              {region}
            </button>
          );
        })}
      </div>
    </div>
  );
}
