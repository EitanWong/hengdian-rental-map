import { NextResponse } from "next/server";

import { getListings } from "@/lib/server/listings";

function parseNumberParam(value: string | null) {
  if (!value) return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function parseBoundsParam(value: string | null) {
  if (!value) return undefined;
  const parts = value.split(",").map((item) => Number(item.trim()));

  if (parts.length !== 4 || parts.some((part) => !Number.isFinite(part))) {
    return null;
  }

  const [minLng, minLat, maxLng, maxLat] = parts;

  return {
    minLng,
    minLat,
    maxLng,
    maxLat,
  };
}

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const mode = searchParams.get("mode");
    const idsParam = searchParams.get("ids");
    const q = searchParams.get("q")?.trim() || undefined;
    const region = searchParams.get("region")?.trim() || undefined;
    const minPrice = parseNumberParam(searchParams.get("minPrice"));
    const maxPrice = parseNumberParam(searchParams.get("maxPrice"));
    const zoom = parseNumberParam(searchParams.get("zoom"));
    const limit = parseNumberParam(searchParams.get("limit"));
    const bounds = parseBoundsParam(searchParams.get("bbox"));
    const ids = idsParam
      ? idsParam
          .split(",")
          .map((value) => value.trim())
          .filter(Boolean)
      : undefined;

    if (searchParams.get("bbox") && !bounds) {
      return NextResponse.json(
        { message: "Invalid bbox. Expected minLng,minLat,maxLng,maxLat." },
        { status: 400 },
      );
    }

    const payload = await getListings({
      ids,
      mode: mode === "best" ? "best" : "all",
      q,
      region,
      minPrice,
      maxPrice,
      bounds: bounds ?? undefined,
      zoom,
      limit,
    });

    return NextResponse.json(payload, {
      headers: {
        "Cache-Control": "public, max-age=30, s-maxage=300, stale-while-revalidate=900",
      },
    });
  } catch (error) {
    console.error("Failed to read listings payload", error);
    return NextResponse.json(
      { message: "Unable to load listings right now." },
      { status: 500 },
    );
  }
}
