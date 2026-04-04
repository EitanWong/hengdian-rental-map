"use client";

import { motion } from "framer-motion";

import type { ListingReaction, NormalizedListing, SheetState } from "@/lib/domain/listings";
import { ListingCard } from "@/components/listing-card";
import { PreferenceInsights } from "@/components/preference-insights";

const SHEET_ORDER: SheetState[] = ["collapsed", "mid", "expanded"];

const SHEET_HEIGHTS: Record<SheetState, string> = {
  collapsed: "28vh",
  mid: "42vh",
  expanded: "72vh",
};

function snapState(current: SheetState, deltaY: number) {
  const index = SHEET_ORDER.indexOf(current);

  if (deltaY < -90) {
    return SHEET_ORDER[Math.max(0, index - 1)];
  }

  if (deltaY > 90) {
    return SHEET_ORDER[Math.min(SHEET_ORDER.length - 1, index + 1)];
  }

  return current;
}

export function BottomSheet({
  listings,
  selectedId,
  sheetState,
  reactions,
  insight,
  onSelect,
  onReact,
  onStateChange,
}: {
  listings: Array<NormalizedListing & { personalizedScore?: number }>;
  selectedId: string | null;
  sheetState: SheetState;
  reactions: Record<string, ListingReaction>;
  insight: { prefer: string[]; avoid: string[]; confidence: number };
  onSelect: (id: string) => void;
  onReact: (listing: NormalizedListing, reaction: ListingReaction) => void;
  onStateChange: (state: SheetState) => void;
}) {
  const selected =
    listings.find((listing) => listing.id === selectedId) ?? listings[0] ?? null;

  return (
    <motion.section
      animate={{ height: SHEET_HEIGHTS[sheetState] }}
      className="glass-panel sheet-shadow pointer-events-auto fixed inset-x-0 bottom-0 z-30 rounded-t-[34px] px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3"
      drag="y"
      dragConstraints={{ top: 0, bottom: 0 }}
      dragElastic={0.18}
      onDragEnd={(_, info) => onStateChange(snapState(sheetState, info.offset.y))}
      transition={{ type: "spring", stiffness: 280, damping: 32 }}
    >
      <div className="mx-auto h-1.5 w-14 rounded-full bg-[#b0b7af]" />

      <div className="mt-4 flex items-center justify-between">
        <div>
          <p className="text-[11px] font-semibold tracking-[0.2em] text-[#5f6f64] uppercase">
            Places
          </p>
          <p className="mt-1 text-sm text-[#4d6055]">
            先挑想去现场看的。
          </p>
        </div>
        <button
          className="rounded-full bg-white/80 px-3 py-1.5 text-xs font-semibold text-[#274235]"
          onClick={() =>
            onStateChange(
              sheetState === "collapsed"
                ? "mid"
                : sheetState === "mid"
                  ? "expanded"
                  : "collapsed",
            )
          }
          type="button"
        >
          {sheetState === "collapsed"
            ? "展开"
            : sheetState === "mid"
              ? "看更多"
              : "收起"}
        </button>
      </div>

      <div className="mt-4 overflow-hidden">
        {selected && sheetState === "collapsed" && (
          <ListingCard
            compact
            listing={selected}
            onReact={(reaction) => onReact(selected, reaction)}
            onSelect={() => onSelect(selected.id)}
            reaction={reactions[selected.id]}
            selected
          />
        )}

        {sheetState === "mid" && (
          <div className="space-y-4">
            <PreferenceInsights insight={insight} />
            <div className="space-y-3 overflow-y-auto pb-4 scrollbar-none">
              {listings.slice(0, 4).map((listing) => (
                <ListingCard
                  compact
                  key={listing.id}
                  listing={listing}
                  onReact={(reaction) => onReact(listing, reaction)}
                  onSelect={() => onSelect(listing.id)}
                  reaction={reactions[listing.id]}
                  selected={listing.id === selectedId}
                />
              ))}
            </div>
          </div>
        )}

        {sheetState === "expanded" && (
          <div className="space-y-4 overflow-y-auto pb-10 pt-1 scrollbar-none">
            <PreferenceInsights insight={insight} />
            {listings.slice(0, 12).map((listing) => (
              <ListingCard
                key={listing.id}
                listing={listing}
                onReact={(reaction) => onReact(listing, reaction)}
                onSelect={() => onSelect(listing.id)}
                reaction={reactions[listing.id]}
                selected={listing.id === selectedId}
              />
            ))}
          </div>
        )}
      </div>
    </motion.section>
  );
}
