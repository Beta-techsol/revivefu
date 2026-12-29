import { type NextRequest, NextResponse } from "next/server"
import { unstable_noStore as noStore } from "next/cache"
import { runDailySeoOptimization, SeoRunExecutionError } from "@/lib/seo/engine"
import { redactErrorMessage, requireAdmin } from "@/lib/seo/security"
import { extractSeoErrorDetails, SeoPersistenceValidationError } from "@/lib/seo/validation"

export const dynamic = "force-dynamic"
export const revalidate = 0
export const maxDuration = 60

const noStoreHeaders = {
  "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
}

function encodeSseEvent(event: string, data: unknown): Uint8Array {
  const encoder = new TextEncoder()
  return encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
}

export async function POST(request: NextRequest) {
  noStore()
  const auth = await requireAdmin(request)
  if (!auth.admin) {
    return NextResponse.json(
      { success: false, error: auth.error },
      { status: auth.status || 401, headers: noStoreHeaders },
    )
  }

  let body: { reoptimizeProductId?: string | null; retryRunId?: string | null; phase?: "auto" | "prepare" | "generate" | "preview" } = {}
  try {
    body = await request.json()
  } catch {
    body = {}
  }

  const phase =
    body.phase === "prepare" || body.phase === "generate" || body.phase === "preview"
      ? body.phase
      : "auto"

  const configuredTimeout = Number(process.env.SEO_RUN_TIMEOUT_MS)
  const timeoutMs =
    Number.isFinite(configuredTimeout) && configuredTimeout >= 25000 && configuredTimeout <= 58000
      ? configuredTimeout
      : 55000

  const abortController = new AbortController()
  const onRequestAbort = () => {
    abortController.abort(new Error("client_disconnected"))
  }
  request.signal.addEventListener("abort", onRequestAbort, { once: true })

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false

      const safeEnqueue = (chunk: Uint8Array) => {
        if (closed) return
        try {
          controller.enqueue(chunk)
        } catch {
          closed = true
        }
      }

      const safeClose = () => {
        if (closed) return
        closed = true
        try {
          controller.close()
        } catch {
          // already closed
        }
      }

      const keepAliveTimer = setInterval(() => {
        safeEnqueue(new TextEncoder().encode(": ping\n\n"))
      }, 10000)

      ;(async () => {
        try {
          const result = await runDailySeoOptimization({
            adminEmail: auth.admin!.email,
            reoptimizeProductId: body.reoptimizeProductId ? String(body.reoptimizeProductId) : null,
            retryRunId: body.retryRunId ? String(body.retryRunId) : null,
            phase,
            timeoutMs,
            abortSignal: abortController.signal,
            onEvent: (evt) => {
              safeEnqueue(encodeSseEvent(evt.type, evt.payload))
            },
          })

          safeEnqueue(
            encodeSseEvent("complete", {
              success: true,
              ...result,
            }),
          )
        } catch (err) {
          if (err instanceof SeoRunExecutionError) {
            const msg = err.errorDetails ? err.message : redactErrorMessage(err)
            safeEnqueue(
              encodeSseEvent("error", {
                success: false,
                error: msg,
                errorCode: err.errorCode,
                errorDetails: err.errorDetails || extractSeoErrorDetails(err),
                failedStage: err.failedStage,
                safeToRetry: err.safeToRetry,
                progressState: err.progressState,
              }),
            )
          } else {
            const errorDetails = extractSeoErrorDetails(err)
            const msg = err instanceof SeoPersistenceValidationError ? err.message : redactErrorMessage(err)
            safeEnqueue(
              encodeSseEvent("error", {
                success: false,
                error: msg,
                errorCode: err instanceof SeoPersistenceValidationError ? err.errorCode : "INITIALIZATION_ERROR",
                errorDetails,
                failedStage: "initializing",
                safeToRetry: true,
              }),
            )
          }
        } finally {
          clearInterval(keepAliveTimer)
          request.signal.removeEventListener("abort", onRequestAbort)
          safeClose()
        }
      })()
    },
    cancel() {
      abortController.abort(new Error("stream_cancelled"))
    },
  })

  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  })
}
