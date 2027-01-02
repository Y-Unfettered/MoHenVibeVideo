// @vitest-environment happy-dom

// V22 segment range export rides the shared queue: the POST body carries the
// contract's absolute start/end alongside format/fps/quality, and a plain
// full render sends no range fields at all.

import { afterEach, describe, expect, it, vi } from "vitest";
import { startRenderAndReadBody, type MountedQueue } from "./renderQueueTestHarness";

vi.mock("./useFfmpegStatus", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./useFfmpegStatus")>()),
  useFfmpegStatus: () => ({ status: { ok: true }, checking: false, recheck: vi.fn() }),
}));
vi.mock("../../telemetry/events", () => ({ trackStudioRenderStart: vi.fn() }));

const { useRenderQueue } = await import("./useRenderQueue");

let queue: MountedQueue | null = null;
afterEach(() => {
  queue?.unmount();
  queue = null;
  vi.unstubAllGlobals();
});

describe("useRenderQueue range export", () => {
  it("posts start/end absolute seconds with mp4/30/standard", async () => {
    const result = await startRenderAndReadBody(useRenderQueue, {
      opts: { format: "mp4", fps: 30, quality: "standard", range: { start: 12, end: 20 } },
    });
    queue = result.queue;
    expect(result.body).toMatchObject({
      start: 12,
      end: 20,
      format: "mp4",
      fps: 30,
      quality: "standard",
    });
    expect(queue.api().jobs.at(-1)).toMatchObject({ id: "j1", status: "rendering" });
  });

  it("omits start/end for a whole-composition render", async () => {
    const result = await startRenderAndReadBody(useRenderQueue, { opts: {} });
    queue = result.queue;
    expect(result.body).not.toHaveProperty("start");
    expect(result.body).not.toHaveProperty("end");
  });
});
