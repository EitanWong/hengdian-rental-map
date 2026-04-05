"use client";

import dynamic from "next/dynamic";

import type { NormalizedListing } from "@/lib/domain/listings";
import { HomeShellFallback } from "@/components/home-shell-fallback";

const HomeShell = dynamic(
  () => import("@/components/home-shell").then((mod) => mod.HomeShell),
  {
    ssr: false,
    loading: () => <HomeShellFallback />,
  },
);

export function HomeShellLoader({ initialListings }: { initialListings: NormalizedListing[] }) {
  return <HomeShell initialListings={initialListings} />;
}
