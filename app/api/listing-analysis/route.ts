import { generateSelectedListingAnalysis } from "@/lib/services/ai";
import { getListings } from "@/lib/server/listings";

function sseEvent(event: string, data: unknown) {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

export async function POST(request: Request) {
  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    start: async (controller) => {
      try {
        const payload = (await request.json()) as { id?: string };
        const id = String(payload.id ?? "").trim();

        if (!id) {
          controller.enqueue(
            encoder.encode(
              sseEvent("error", { message: "Missing listing id." }),
            ),
          );
          controller.close();
          return;
        }

        const listings = await getListings({
          ids: [id],
          limit: 1,
        });
        const listing = listings[0];

        if (!listing) {
          controller.enqueue(
            encoder.encode(
              sseEvent("error", { message: "Listing not found." }),
            ),
          );
          controller.close();
          return;
        }

        controller.enqueue(
          encoder.encode(
            sseEvent("progress", {
              stage: "page",
              progress: 3,
              label: "初始化分析任务",
              detail: "已找到房源，准备开始分析。",
            }),
          ),
        );

        const analysis = await generateSelectedListingAnalysis(listing, {
          onProgress: (update) => {
            controller.enqueue(encoder.encode(sseEvent("progress", update)));
          },
        });

        controller.enqueue(encoder.encode(sseEvent("result", analysis)));
        controller.close();
      } catch (error) {
        console.error("Failed to stream selected listing analysis", error);
        controller.enqueue(
          encoder.encode(
            sseEvent("error", {
              message: "Unable to generate selected listing analysis right now.",
            }),
          ),
        );
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Cache-Control": "no-store",
      Connection: "keep-alive",
      "Content-Type": "text/event-stream; charset=utf-8",
    },
  });
}
