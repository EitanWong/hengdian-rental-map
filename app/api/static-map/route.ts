import { NextResponse } from "next/server";

import { riskHex } from "@/lib/domain/display";
import type { RiskLevel } from "@/lib/domain/listings";

type StaticPoint = {
  lng: number;
  lat: number;
  riskLevel: RiskLevel;
  selected?: boolean;
};

function parsePositiveInt(value: string | null, fallback: number, max: number) {
  const parsed = Number(value);

  if (!Number.isFinite(parsed) || parsed <= 0) {
    return fallback;
  }

  return Math.min(Math.round(parsed), max);
}

function parseZoom(value: string | null) {
  const parsed = Number(value);

  if (!Number.isFinite(parsed)) {
    return null;
  }

  return Math.min(17, Math.max(1, Math.round(parsed)));
}

function parseLocation(value: string | null) {
  if (!value) {
    return null;
  }

  const [lng, lat] = value.split(",").map((item) => Number(item.trim()));

  if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
    return null;
  }

  return {
    lng: Number(lng.toFixed(6)),
    lat: Number(lat.toFixed(6)),
  };
}

function parsePoints(value: string | null) {
  if (!value) {
    return [];
  }

  try {
    const parsed = JSON.parse(value) as StaticPoint[];

    return parsed.filter(
      (point) =>
        Number.isFinite(point.lat) &&
        Number.isFinite(point.lng) &&
        ["low", "medium", "high"].includes(point.riskLevel),
    );
  } catch {
    return [];
  }
}

function buildMarkers(points: StaticPoint[]) {
  const groups = new Map<string, string[]>();

  for (const point of points) {
    const color = point.selected ? "0x17362A" : riskHex(point.riskLevel);
    const style = `mid,${color},`;
    const location = `${point.lng},${point.lat}`;
    groups.set(style, [...(groups.get(style) ?? []), location]);
  }

  return Array.from(groups.entries())
    .map(([style, locations]) => `${style}:${locations.join(";")}`)
    .join("|");
}

function buildSvgFallback(points: StaticPoint[], width: number, height: number) {
  const safeWidth = Math.max(320, width);
  const safeHeight = Math.max(240, height);
  const lngs = points.map((point) => point.lng);
  const lats = points.map((point) => point.lat);
  const minLng = Math.min(...lngs);
  const maxLng = Math.max(...lngs);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const lngSpan = Math.max(0.000001, maxLng - minLng);
  const latSpan = Math.max(0.000001, maxLat - minLat);

  const dots = points
    .map((point) => {
      const x = 60 + ((point.lng - minLng) / lngSpan) * (safeWidth - 120);
      const y = 52 + ((maxLat - point.lat) / latSpan) * (safeHeight - 104);
      const fill = point.selected
        ? "#17362A"
        : point.riskLevel === "high"
          ? "#D35C52"
          : point.riskLevel === "medium"
            ? "#E4AE2B"
            : "#2BAE66";
      const radius = point.selected ? 10 : 7;

      return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${radius}" fill="${fill}" fill-opacity="0.88" stroke="rgba(255,255,255,0.92)" stroke-width="3" />`;
    })
    .join("");

  return `
    <svg xmlns="http://www.w3.org/2000/svg" width="${safeWidth}" height="${safeHeight}" viewBox="0 0 ${safeWidth} ${safeHeight}">
      <defs>
        <linearGradient id="bg" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stop-color="#F3F7EF"/>
          <stop offset="100%" stop-color="#E6EDE3"/>
        </linearGradient>
        <radialGradient id="glow" cx="50%" cy="20%" r="80%">
          <stop offset="0%" stop-color="rgba(123,164,140,0.22)"/>
          <stop offset="100%" stop-color="rgba(123,164,140,0)"/>
        </radialGradient>
      </defs>
      <rect width="${safeWidth}" height="${safeHeight}" fill="url(#bg)" rx="28" />
      <rect width="${safeWidth}" height="${safeHeight}" fill="url(#glow)" rx="28" />
      <g opacity="0.14" stroke="#6D8476" stroke-width="1">
        <path d="M40 ${safeHeight * 0.28} C ${safeWidth * 0.24} ${safeHeight * 0.22}, ${safeWidth * 0.34} ${safeHeight * 0.38}, ${safeWidth * 0.52} ${safeHeight * 0.3} S ${safeWidth * 0.82} ${safeHeight * 0.18}, ${safeWidth - 32} ${safeHeight * 0.34}" fill="none"/>
        <path d="M28 ${safeHeight * 0.62} C ${safeWidth * 0.18} ${safeHeight * 0.58}, ${safeWidth * 0.34} ${safeHeight * 0.7}, ${safeWidth * 0.5} ${safeHeight * 0.6} S ${safeWidth * 0.82} ${safeHeight * 0.5}, ${safeWidth - 24} ${safeHeight * 0.68}" fill="none"/>
      </g>
      <g>${dots}</g>
    </svg>
  `.trim();
}

export async function GET(request: Request) {
  const key = process.env.AMAP_SERVER_KEY?.trim();
  const { searchParams } = new URL(request.url);
  const points = parsePoints(searchParams.get("points")).slice(0, 10);
  const width = parsePositiveInt(searchParams.get("width"), 1024, 1024);
  const height = parsePositiveInt(searchParams.get("height"), 768, 1024);
  const zoom = parseZoom(searchParams.get("zoom"));
  const location = parseLocation(searchParams.get("location"));

  if (!points.length) {
    return NextResponse.json(
      { message: "At least one point is required." },
      { status: 400 },
    );
  }

  if (!key) {
    const svg = buildSvgFallback(points, width, height);

    return new Response(svg, {
      headers: {
        "Content-Type": "image/svg+xml; charset=utf-8",
        "Cache-Control": "public, max-age=120, s-maxage=120",
      },
    });
  }

  const url = new URL("https://restapi.amap.com/v3/staticmap");
  url.searchParams.set("key", key);
  url.searchParams.set("size", `${width}*${height}`);
  url.searchParams.set("scale", "2");
  url.searchParams.set("traffic", "0");
  url.searchParams.set("markers", buildMarkers(points));
  if (location) {
    url.searchParams.set("location", `${location.lng},${location.lat}`);
  }
  if (zoom !== null) {
    url.searchParams.set("zoom", String(zoom));
  }

  try {
    const response = await fetch(url, {
      headers: {
        Accept: "image/png,image/*",
      },
      next: { revalidate: 60 },
    });

    if (!response.ok) {
      return NextResponse.json(
        { message: `AMap static map failed with ${response.status}.` },
        { status: 502 },
      );
    }

    const contentType = response.headers.get("content-type") ?? "image/png";
    const bytes = await response.arrayBuffer();

    return new Response(bytes, {
      headers: {
        "Content-Type": contentType,
        "Cache-Control": "public, max-age=300, s-maxage=300",
      },
    });
  } catch {
    return NextResponse.json(
      { message: "Unable to load static map right now." },
      { status: 502 },
    );
  }
}
