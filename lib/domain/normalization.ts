import crypto from "node:crypto";

import {
  type AreaBand,
  type DecorationTier,
  type FloorBand,
  type FloorInfo,
  type RawCsvListing,
} from "@/lib/domain/listings";

const REGION_LABELS: Array<[string, string]> = [
  ["明清宫苑", "明清宫苑"],
  ["新时代", "新时代"],
  ["横店", "横店镇"],
  ["公寓住宅", "公寓住宅"],
];

export function normalizeRegion(raw: string): string {
  const value = raw.trim();

  if (!value) {
    return "位置待确认";
  }

  for (const [needle, label] of REGION_LABELS) {
    if (value.includes(needle)) {
      return label;
    }
  }

  return value.replace(/东阳|距离地铁.*$/g, "").trim() || "位置待确认";
}

export function parseNumber(input: string): number {
  const value = Number.parseFloat(input);
  return Number.isFinite(value) ? value : 0;
}

export function parseFloorInfo(raw: string): FloorInfo {
  const value = raw.trim();
  const totalMatch = value.match(/共(\d+)层/);
  const totalFloors = totalMatch ? Number(totalMatch[1]) : null;

  let band: FloorBand = "unknown";
  let label = "楼层待确认";
  let level: number | null = null;

  if (value.includes("地下")) {
    band = "basement";
    label = "地下";
    level = 0;
  } else if (value.includes("低层")) {
    band = "low";
    label = "低层";
    level = totalFloors ? Math.max(1, Math.min(2, totalFloors)) : 1;
  } else if (value.includes("中层")) {
    band = "mid";
    label = "中层";
    level = totalFloors ? Math.max(2, Math.ceil(totalFloors / 2)) : null;
  } else if (value.includes("高层")) {
    band = "high";
    label = "高层";
    level = totalFloors ? Math.max(3, totalFloors - 1) : null;
  } else if (value.startsWith("共")) {
    label = `共${totalFloors ?? "?"}层`;
  } else if (value) {
    label = value;
  }

  return {
    raw: value || "待确认",
    label,
    band,
    level,
    totalFloors,
  };
}

export function normalizePaymentTerms(raw: string): string {
  const value = raw.trim();

  if (!value) {
    return "待确认";
  }

  if (
    value.includes("付1") ||
    value.includes("付一") ||
    value.includes("押一付一")
  ) {
    return "月付";
  }

  if (
    value.includes("付2") ||
    value.includes("付二") ||
    value.includes("押一付二")
  ) {
    return "双月付";
  }

  if (
    value.includes("付3") ||
    value.includes("付三") ||
    value.includes("押一付三")
  ) {
    return "季付";
  }

  if (value.includes("半年")) {
    return "半年付";
  }

  return value;
}

export function normalizeDecoration(raw: string): string {
  const value = raw.trim();

  if (!value) {
    return "待确认";
  }

  if (value.includes("豪")) {
    return "豪装";
  }

  if (value.includes("精")) {
    return "精装";
  }

  if (value.includes("简")) {
    return "简装";
  }

  return value;
}

export function getDecorationTier(decoration: string): DecorationTier {
  if (decoration.includes("豪")) return "luxury";
  if (decoration.includes("精")) return "refined";
  if (decoration.includes("简")) return "simple";
  return "unknown";
}

export function normalizeOrientation(raw: string): string {
  return raw.trim() || "朝向待确认";
}

export function getAreaBand(area: number): AreaBand {
  if (area < 30) return "compact";
  if (area < 65) return "balanced";
  return "spacious";
}

export function normalizeBooleanElevator(raw: string): boolean {
  return raw.trim() === "有";
}

export function normalizeAddress(raw: string): string {
  return raw
    .replace(/\s+/g, " ")
    .replace(/横店-[^-]+-\s*/g, "")
    .replace(/\s*-\s*/g, " ")
    .replace(/,+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function createListingId(raw: Pick<RawCsvListing, "url" | "title" | "address">) {
  const match = raw.url.match(/fangyuan\/(\d+)/);

  if (match) {
    return match[1];
  }

  return crypto
    .createHash("sha1")
    .update(`${raw.title}-${raw.address}`)
    .digest("hex")
    .slice(0, 12);
}

export function createLocationKey(input: {
  community: string;
  address: string;
  region: string;
}) {
  return [input.community, input.address, input.region]
    .map((value) => value.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join(" | ");
}

export function buildGeocodeQuery(input: {
  community: string;
  address: string;
  region: string;
}) {
  const region = normalizeRegion(input.region);
  const address = normalizeAddress(input.address);
  const community = normalizeAddress(input.community);
  const parts = [
    "浙江省",
    "金华市",
    "东阳市",
    "横店镇",
    region === "位置待确认" ? "" : region,
    address,
    community && !address.includes(community) ? community : "",
  ];

  return parts.filter(Boolean).join(" ");
}

export function detectPricingRisk(price: number, area: number) {
  const pricePerSqm = price / Math.max(area, 1);

  return {
    suspiciousLow: price < 450 || pricePerSqm < 12,
    suspiciousHigh: price > 10000 || pricePerSqm > 110,
    pricePerSqm,
  };
}
