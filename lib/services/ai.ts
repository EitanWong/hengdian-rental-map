import type { NormalizedListing } from "@/lib/domain/listings";

interface AiInterpretation {
  summary: string;
  pros: string[];
  cons: string[];
}

function fallbackInterpretation(listing: NormalizedListing): AiInterpretation {
  const pros: string[] = [];
  const cons: string[] = [];

  if (listing.isElevator) pros.push("上下楼更省劲");
  if (listing.area >= 60) pros.push("空间不压抑");
  if (listing.decoration.includes("豪") || listing.decoration.includes("精")) {
    pros.push("入住门槛低");
  }
  if (listing.paymentTerms === "月付") pros.push("现金压力更轻");

  if (!listing.isElevator && listing.floor.band === "high") {
    cons.push("高层无电梯会磨人");
  }
  if (listing.area < 30) cons.push("实际空间会偏紧");
  if (listing.riskLevel === "high") cons.push("看房时要多核验细节");
  if (listing.paymentTerms === "半年付") cons.push("前期现金占用高");

  let summary = "这套不难住，但还需要一点取舍。";

  if (listing.score >= 82) {
    summary = "顺手省心，适合优先去看。";
  } else if (!listing.isElevator && listing.floor.band === "high") {
    summary = "价格还行，但每天上下楼会很烦。";
  } else if (listing.area < 30) {
    summary = "住得下，但空间会比照片更紧。";
  } else if (listing.riskLevel === "high") {
    summary = "能看，但别只看价格，细节要当场确认。";
  }

  return {
    summary,
    pros: pros.slice(0, 3),
    cons: cons.slice(0, 3),
  };
}

async function requestOpenAiInterpretation(
  listing: NormalizedListing,
): Promise<AiInterpretation | null> {
  const apiKey = process.env.OPENAI_API_KEY;
  const baseUrl = process.env.OPENAI_BASE_URL ?? "https://api.openai.com/v1";
  const enabled = process.env.ENABLE_REMOTE_AI === "true";

  if (!enabled || !apiKey) {
    return null;
  }

  const prompt = [
    "你是租房决策助手。",
    "请根据结构化字段返回 JSON：summary, pros, cons。",
    "summary 必须是中文，20字以内，口语化，稍微有态度。",
    "pros 和 cons 各最多 3 条，中文短句。",
    JSON.stringify(
      {
        title: listing.title,
        price: listing.price,
        area: listing.area,
        region: listing.region,
        floor: listing.floor.label,
        elevator: listing.isElevator,
        decoration: listing.decoration,
        paymentTerms: listing.paymentTerms,
        riskLevel: listing.riskLevel,
        tags: listing.tags,
      },
      null,
      2,
    ),
  ].join("\n");

  try {
    const response = await fetch(`${baseUrl.replace(/\/$/, "")}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: process.env.OPENAI_MODEL ?? "gpt-4.1-mini",
        messages: [
          {
            role: "system",
            content: "你是租房决策助手。你必须只返回 JSON，不要输出 Markdown 或额外解释。",
          },
          {
            role: "user",
            content: prompt,
          },
        ],
        response_format: {
          type: "json_object",
        },
        extra_body: {
          enable_thinking: false,
        },
      }),
    });

    if (!response.ok) {
      return null;
    }

    const payload = await response.json();
    const outputText = payload.choices?.[0]?.message?.content;

    if (!outputText) {
      return null;
    }

    return JSON.parse(outputText) as AiInterpretation;
  } catch {
    return null;
  }
}

export async function generateAiInterpretation(
  listing: NormalizedListing,
): Promise<AiInterpretation> {
  const remote = await requestOpenAiInterpretation(listing);
  return remote ?? fallbackInterpretation(listing);
}
