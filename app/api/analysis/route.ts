import { NextResponse } from "next/server";

import { generatePortfolioAnalysis } from "../../../lib/services/ai";
import { getListings } from "../../../lib/server/listings";

export async function POST(request: Request) {
  try {
    const payload = (await request.json()) as { ids?: string[] };
    const ids = Array.isArray(payload.ids)
      ? payload.ids.map((value) => String(value).trim()).filter(Boolean)
      : [];

    if (!ids.length) {
      return NextResponse.json(
        { message: "Missing listing ids." },
        { status: 400 },
      );
    }

    const listings = await getListings({
      ids,
      limit: Math.max(1, ids.length),
    });

    const analysis = await generatePortfolioAnalysis(listings);

    return NextResponse.json(analysis, {
      headers: {
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    console.error("Failed to generate AI portfolio analysis", error);
    return NextResponse.json(
      { message: "Unable to generate analysis right now." },
      { status: 500 },
    );
  }
}
