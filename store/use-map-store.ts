"use client";

import { create } from "zustand";
import { persist } from "zustand/middleware";

import {
  type BudgetPreset,
  type ListingReaction,
  type NormalizedListing,
  type RecommendationMode,
  type SheetState,
} from "@/lib/domain/listings";
import {
  createDefaultPreferenceWeights,
  updatePreferenceWeights,
} from "@/lib/domain/preferences";

interface MapState {
  listings: NormalizedListing[];
  selectedId: string | null;
  mode: RecommendationMode;
  regionFilter: string | null;
  budgetPreset: BudgetPreset;
  sheetState: SheetState;
  reactions: Record<string, ListingReaction>;
  preferences: ReturnType<typeof createDefaultPreferenceWeights>;
  hydrateListings: (listings: NormalizedListing[]) => void;
  selectListing: (id: string) => void;
  setMode: (mode: RecommendationMode) => void;
  setRegionFilter: (region: string | null) => void;
  setBudgetPreset: (preset: BudgetPreset) => void;
  setSheetState: (state: SheetState) => void;
  resetFilters: () => void;
  reactToListing: (listing: NormalizedListing, reaction: ListingReaction) => void;
}

export const useMapStore = create<MapState>()(
  persist(
    (set) => ({
      listings: [],
      selectedId: null,
      mode: "all",
      regionFilter: null,
      budgetPreset: null,
      sheetState: "collapsed",
      reactions: {},
      preferences: createDefaultPreferenceWeights(),
      hydrateListings: (listings) =>
        set((state) => ({
          listings,
          selectedId:
            state.selectedId && listings.some((listing) => listing.id === state.selectedId)
              ? state.selectedId
              : listings[0]?.id ?? null,
        })),
      selectListing: (id) => set({ selectedId: id }),
      setMode: (mode) => set({ mode }),
      setRegionFilter: (regionFilter) => set({ regionFilter }),
      setBudgetPreset: (budgetPreset) => set({ budgetPreset }),
      setSheetState: (sheetState) => set({ sheetState }),
      resetFilters: () =>
        set({
          mode: "all",
          regionFilter: null,
          budgetPreset: null,
          sheetState: "collapsed",
        }),
      reactToListing: (listing, reaction) =>
        set((state) => ({
          reactions: {
            ...state.reactions,
            [listing.id]: reaction,
          },
          preferences: updatePreferenceWeights(state.preferences, listing, reaction),
          selectedId: listing.id,
          sheetState: "mid",
        })),
    }),
    {
      name: "hengdian-living-map",
      partialize: (state) => ({
        selectedId: state.selectedId,
        mode: state.mode,
        regionFilter: state.regionFilter,
        budgetPreset: state.budgetPreset,
        sheetState: state.sheetState,
        reactions: state.reactions,
        preferences: state.preferences,
      }),
    },
  ),
);
