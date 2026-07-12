import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test"
import * as fs from "node:fs"
import * as os from "node:os"
import * as path from "node:path"
import { handleExtendedEndpoint } from "../../shared/extended-api"
import { invalidateTelegramSourceIdCache, resolveTelegramSourceId } from "../src/utils/extended-api"

describe("resolveTelegramSourceId", () => {
  beforeEach(() => {
    invalidateTelegramSourceIdCache()
  })

  afterEach(() => {
    invalidateTelegramSourceIdCache()
  })

  test("reuses cached source mapping within TTL", async () => {
    const fetchSpy = spyOn(globalThis, "fetch").mockImplementation(async () => {
      return new Response(
        JSON.stringify({
          settings: {
            multiSourceEnabled: true,
            sources: [{ id: "alpha", directory: "/workspace/app", enabled: true }],
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      )
    })

    const first = await resolveTelegramSourceId("http://127.0.0.1:3000", "/workspace/app")
    const second = await resolveTelegramSourceId("http://127.0.0.1:3000", "/workspace/app")

    expect(first).toBe("alpha")
    expect(second).toBe("alpha")
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    fetchSpy.mockRestore()
  })

  test("cache invalidation forces a refetch", async () => {
    const fetchSpy = spyOn(globalThis, "fetch").mockImplementation(async () => {
      return new Response(
        JSON.stringify({
          settings: {
            multiSourceEnabled: true,
            sources: [{ id: "alpha", directory: "/workspace/app", enabled: true }],
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      )
    })

    await resolveTelegramSourceId("http://127.0.0.1:3000", "/workspace/app")
    invalidateTelegramSourceIdCache("http://127.0.0.1:3000", "/workspace/app")
    await resolveTelegramSourceId("http://127.0.0.1:3000", "/workspace/app")

    expect(fetchSpy).toHaveBeenCalledTimes(2)
    fetchSpy.mockRestore()
  })

  test("expired cache entries are refreshed", async () => {
    const nowSpy = spyOn(Date, "now")
    nowSpy.mockReturnValueOnce(1_000)
    nowSpy.mockReturnValue(35_001)

    const fetchSpy = spyOn(globalThis, "fetch").mockImplementation(async () => {
      return new Response(
        JSON.stringify({
          settings: {
            multiSourceEnabled: true,
            sources: [{ id: "alpha", directory: "/workspace/app", enabled: true }],
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      )
    })

    await resolveTelegramSourceId("http://127.0.0.1:3000", "/workspace/app")
    await resolveTelegramSourceId("http://127.0.0.1:3000", "/workspace/app")

    expect(fetchSpy).toHaveBeenCalledTimes(2)
    fetchSpy.mockRestore()
    nowSpy.mockRestore()
  })

  test("does not let invalidated in-flight responses overwrite fresh cache", async () => {
    let releaseFirst: ((value: Response) => void) | undefined
    const fetchSpy = spyOn(globalThis, "fetch").mockImplementation(async () => {
      if (!releaseFirst) {
        return await new Promise<Response>((resolve) => {
          releaseFirst = resolve
        })
      }
      return new Response(
        JSON.stringify({
          settings: {
            multiSourceEnabled: true,
            sources: [{ id: "beta", directory: "/workspace/app", enabled: true }],
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      )
    })

    const first = resolveTelegramSourceId("http://127.0.0.1:3000", "/workspace/app")
    invalidateTelegramSourceIdCache("http://127.0.0.1:3000", "/workspace/app")
    const second = await resolveTelegramSourceId("http://127.0.0.1:3000", "/workspace/app")

    releaseFirst?.(
      new Response(
        JSON.stringify({
          settings: {
            multiSourceEnabled: true,
            sources: [{ id: "alpha", directory: "/workspace/app", enabled: true }],
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    )
    await first
    const third = await resolveTelegramSourceId("http://127.0.0.1:3000", "/workspace/app")

    expect(second).toBe("beta")
    expect(third).toBe("beta")
    expect(fetchSpy).toHaveBeenCalledTimes(2)
    fetchSpy.mockRestore()
  })

  test("returns default source when multi-source mode is disabled", async () => {
    const fetchSpy = spyOn(globalThis, "fetch").mockImplementation(async () => {
      return new Response(
        JSON.stringify({
          settings: {
            multiSourceEnabled: false,
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      )
    })

    const sourceId = await resolveTelegramSourceId("http://127.0.0.1:3000", "/workspace/app")

    expect(sourceId).toBe("default")
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    fetchSpy.mockRestore()
  })

  test("returns default source when multi-source flag is missing", async () => {
    const fetchSpy = spyOn(globalThis, "fetch").mockImplementation(async () => {
      return new Response(
        JSON.stringify({
          settings: {},
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      )
    })

    const sourceId = await resolveTelegramSourceId("http://127.0.0.1:3000", "/workspace/app")

    expect(sourceId).toBe("default")
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    fetchSpy.mockRestore()
  })
})

describe("workspace upload extended API", () => {
  const previousRoot = process.env.OPENCODE_WORKSPACE_ROOT
  const previousLimit = process.env.OPENCODE_UPLOAD_MAX_BYTES
  let root = ""

  beforeEach(async () => {
    root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "workspace-upload-"))
    process.env.OPENCODE_WORKSPACE_ROOT = root
    delete process.env.OPENCODE_UPLOAD_MAX_BYTES
  })

  afterEach(async () => {
    if (previousRoot === undefined) delete process.env.OPENCODE_WORKSPACE_ROOT
    else process.env.OPENCODE_WORKSPACE_ROOT = previousRoot
    if (previousLimit === undefined) delete process.env.OPENCODE_UPLOAD_MAX_BYTES
    else process.env.OPENCODE_UPLOAD_MAX_BYTES = previousLimit
    await fs.promises.rm(root, { recursive: true, force: true })
  })

  test("streams browser uploads directly into the workspace", async () => {
    const directory = path.join(root, "uploads")
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(Buffer.from("hello "))
        controller.enqueue(Buffer.from("archive"))
        controller.close()
      },
    })
    const url = new URL(
      `http://127.0.0.1/api/ext/upload?directory=${encodeURIComponent(directory)}&filename=${encodeURIComponent("demo.zip")}`,
    )

    const res = await handleExtendedEndpoint(
      "/api/ext/upload",
      "POST",
      url,
      new Request(url, {
        method: "POST",
        headers: { "Content-Type": "application/zip" },
        body,
        duplex: "half",
      } as RequestInit),
    )

    expect(res?.status).toBe(200)
    const payload = await res!.json()
    expect(payload.filename).toBe("demo.zip")
    expect(await fs.promises.readFile(path.join(directory, "demo.zip"), "utf8")).toBe("hello archive")
  })

  test("rejects streamed uploads above configured limit and removes partial files", async () => {
    process.env.OPENCODE_UPLOAD_MAX_BYTES = "5"
    const directory = path.join(root, "uploads")
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(Buffer.from("too large"))
        controller.close()
      },
    })
    const url = new URL(
      `http://127.0.0.1/api/ext/upload?directory=${encodeURIComponent(directory)}&filename=${encodeURIComponent("large.zip")}`,
    )

    const res = await handleExtendedEndpoint(
      "/api/ext/upload",
      "POST",
      url,
      new Request(url, {
        method: "POST",
        headers: { "Content-Type": "application/zip" },
        body,
        duplex: "half",
      } as RequestInit),
    )

    expect(res?.status).toBe(413)
    expect(fs.existsSync(path.join(directory, "large.zip"))).toBe(false)
  })
})
