"use client";

import type { ListingReaction, NormalizedListing } from "@/lib/domain/listings";
import { riskTone } from "@/lib/domain/display";

const REACTION_LABELS: Array<{ value: ListingReaction; label: string }> = [
  { value: "like", label: "想看" },
  { value: "maybe", label: "再想想" },
  { value: "dislike", label: "跳过" },
];

export function ListingCard({
  listing,
  selected,
  reaction,
  compact = false,
  onSelect,
  onReact,
}: {
  listing: NormalizedListing & { personalizedScore?: number };
  selected: boolean;
  reaction?: ListingReaction;
  compact?: boolean;
  onSelect: () => void;
  onReact: (reaction: ListingReaction) => void;
}) {
  return (
    <article
      className={`rounded-[24px] border p-4 transition ${
        selected
          ? "border-[#214736] bg-[#17362a] text-white"
          : "border-[#e2e7de] bg-[rgba(255,255,255,0.88)] text-[#122019]"
      }`}
      data-testid={`listing-card-${listing.id}`}
      onClick={onSelect}
      role="button"
      tabIndex={0}
    >
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-display text-[2rem] font-semibold tracking-tight">
            ¥{listing.price}
          </p>
          <p
            className={`mt-1 text-sm ${
              selected ? "text-white/74" : "text-[#51635a]"
            }`}
          >
            {listing.area}㎡ · {listing.roomType} · {listing.region}
          </p>
        </div>
        <div
          className="rounded-full px-2.5 py-1 text-xs font-semibold"
          style={{
            backgroundColor: selected ? "rgba(255,255,255,0.14)" : `${riskTone(listing.riskLevel)}22`,
            color: selected ? "#fff" : riskTone(listing.riskLevel),
          }}
      >
          AI {listing.personalizedScore ?? listing.aiFitScore ?? listing.score}
        </div>
      </div>

      <p
        className={`mt-3 text-[15px] leading-6 ${
          selected ? "text-white" : "text-[#13251c]"
        }`}
      >
        {listing.aiSummary}
      </p>

      <div className="mt-3 flex flex-wrap gap-2">
        {listing.tags.slice(0, compact ? 2 : 3).map((tag) => (
          <span
            className={`rounded-full px-2.5 py-1 text-xs font-semibold ${
              selected
                ? "bg-white/12 text-white"
                : "bg-[#eef2e8] text-[#375446]"
            }`}
            key={tag}
          >
            {tag}
          </span>
        ))}
      </div>

      {!!listing.cons.length && !compact && (
        <p
          className={`mt-3 text-sm leading-6 ${
            selected ? "text-white/78" : "text-[#6a584b]"
          }`}
        >
          注意：{listing.cons[0]}
        </p>
      )}

      <div className="mt-3 flex gap-2 overflow-x-auto scrollbar-none">
        {REACTION_LABELS.map((item) => {
          const active = reaction === item.value;

          return (
            <button
              className={`rounded-full px-3 py-1.5 text-sm font-medium whitespace-nowrap ${
                active
                  ? selected
                    ? "bg-white text-[#17362a]"
                    : "bg-[#17362a] text-white"
                  : selected
                    ? "bg-white/12 text-white"
                    : "bg-white text-[#264033]"
              }`}
              key={item.value}
              onClick={(event) => {
                event.stopPropagation();
                onReact(item.value);
              }}
              type="button"
            >
              {item.label}
            </button>
          );
        })}
      </div>
    </article>
  );
}
