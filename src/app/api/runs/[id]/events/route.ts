import { getRun, subscribe } from "@/lib/pipeline/run-store";
import type { SequencedEvent } from "@/lib/pipeline/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/runs/:id/events — Server-Sent Events stream.
 * Replays history (honouring Last-Event-ID for reconnects), then streams live.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const run = getRun(id);
  if (!run) return new Response("Run not found", { status: 404 });

  const lastId = Number(req.headers.get("last-event-id") ?? new URL(req.url).searchParams.get("after") ?? 0) || 0;
  const encoder = new TextEncoder();
  let cleanup = () => {};

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      const send = (e: SequencedEvent) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`id: ${e.seq}\nevent: pipeline\ndata: ${JSON.stringify(e)}\n\n`));
        } catch {
          closed = true;
        }
      };

      controller.enqueue(encoder.encode(`retry: 2000\n: connected to run ${run.id}\n\n`));
      for (const e of run.events) if (e.seq > lastId) send(e);
      const unsubscribe = subscribe(run, send);

      const heartbeat = setInterval(() => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`: ping ${Date.now()}\n\n`));
        } catch {
          closed = true;
        }
      }, 15000);

      cleanup = () => {
        closed = true;
        clearInterval(heartbeat);
        unsubscribe();
      };
      req.signal.addEventListener("abort", () => {
        cleanup();
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      });
    },
    cancel() {
      cleanup();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
