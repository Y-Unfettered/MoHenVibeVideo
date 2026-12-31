// @vitest-environment happy-dom

import React, { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useTimelineAssetDropOps, type AdoptedAssetScope } from "./useTimelineAssetDropOps";
import { mountReactHarness } from "./domSelectionTestHarness";
import { usePlayerStore } from "../player/store/playerStore";
import type { TimelineElement } from "../player";
import type { TimelineDropPlacement } from "../player/components/timelineCallbacks";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  usePlayerStore.getState().reset();
});

type DropFn = ReturnType<typeof useTimelineAssetDropOps>["handleTimelineAssetDrop"];
type AdoptedDropFn = ReturnType<typeof useTimelineAssetDropOps>["handleTimelineAdoptedAssetDrop"];
type FileDropFn = ReturnType<typeof useTimelineAssetDropOps>["handleTimelineFileDrop"];
type CompositionDropFn = ReturnType<
  typeof useTimelineAssetDropOps
>["handleTimelineCompositionDrop"];

function renderDropHook(
  sourceContent: string,
  writeProjectFile: (path: string, content: string, expectedContent?: string) => Promise<void>,
  timelineElements: TimelineElement[] = [],
  checkEditable?: (targets: readonly TimelineElement[]) => boolean,
  uploadProjectFiles: (files: Iterable<File>, dir?: string) => Promise<string[]> = vi
    .fn()
    .mockResolvedValue([]),
) {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({ ok: true, json: async () => ({ content: sourceContent }) }),
  );
  let drop: DropFn | null = null;
  let adoptedDrop: AdoptedDropFn | null = null;
  const recordEdit = vi.fn().mockResolvedValue(undefined);
  const reloadPreview = vi.fn();
  let fileDrop: FileDropFn | null = null;
  let compositionDrop: CompositionDropFn | null = null;
  function Harness() {
    const handlers = useTimelineAssetDropOps({
      projectIdRef: { current: "project" },
      activeCompPath: "index.html",
      timelineElements,
      showToast: vi.fn(),
      writeProjectFile,
      recordEdit,
      reloadPreview,
      uploadProjectFiles,
      checkEditable,
    });
    drop = handlers.handleTimelineAssetDrop;
    adoptedDrop = handlers.handleTimelineAdoptedAssetDrop;
    fileDrop = handlers.handleTimelineFileDrop;
    compositionDrop = handlers.handleTimelineCompositionDrop;
    return null;
  }
  mountReactHarness(<Harness />);
  return Object.assign(() => drop!, {
    adopted: () => adoptedDrop!,
    recordEdit,
    reloadPreview,
    file: () => fileDrop!,
    composition: () => compositionDrop!,
  });
}

describe("useTimelineAssetDropOps handleTimelineAssetDrop", () => {
  it("grows the root duration when the drop lands past the current end", async () => {
    const source =
      '<main data-composition-id="scene" data-duration="10" data-width="1920" data-height="1080"></main>';
    const writeProjectFile = vi.fn().mockResolvedValue(undefined);
    const getDrop = renderDropHook(source, writeProjectFile);

    await act(async () => {
      await getDrop()("clip.mp4", { start: 8, track: 0 }, 5);
    });

    const [, written] = writeProjectFile.mock.calls[0] as [string, string];
    expect(written).toContain('data-duration="13"');
  });

  it("leaves the root duration alone when the drop lands inside the current end", async () => {
    const source =
      '<main data-composition-id="scene" data-duration="10" data-width="1920" data-height="1080"></main>';
    const writeProjectFile = vi.fn().mockResolvedValue(undefined);
    const getDrop = renderDropHook(source, writeProjectFile);

    await act(async () => {
      await getDrop()("clip.mp4", { start: 1, track: 0 }, 2);
    });

    const [, written] = writeProjectFile.mock.calls[0] as [string, string];
    expect(written).toContain('data-duration="10"');
  });

  it("selects and reveals the newly dropped clip", async () => {
    const source =
      '<main data-composition-id="scene" data-duration="10" data-width="1920" data-height="1080"></main>';
    const writeProjectFile = vi.fn().mockResolvedValue(undefined);
    const getDrop = renderDropHook(source, writeProjectFile);

    await act(async () => {
      await getDrop()("clip.mp4", { start: 1, track: 0 }, 2);
    });

    expect(usePlayerStore.getState().selectedElementId).toBe("index.html#clip");
  });

  it("measures the insert row against every manifest timeline row", async () => {
    const clip = (id: string, track: number): TimelineElement => ({
      id,
      key: id,
      tag: "div",
      start: 0,
      duration: 2,
      track,
      authoredTrack: track,
      hfId: `hf-${id}`,
      domId: id,
    });
    const source = [
      '<main data-composition-id="scene" data-duration="10" data-width="1920" data-height="1080">',
      ...["a:0", "hidden:1", "b:2"].map((t) => {
        const [id, track] = t.split(":");
        return `<div data-hf-id="hf-${id}" id="${id}" data-start="0" data-track-index="${track}"></div>`;
      }),
      "</main>",
    ].join("\n");
    const writeProjectFile = vi.fn().mockResolvedValue(undefined);
    const getDrop = renderDropHook(source, writeProjectFile, [
      clip("a", 0),
      clip("hidden", 1),
      clip("b", 2),
    ]);

    await act(async () => {
      await getDrop()("clip.mp4", { start: 1, track: 1, insertRow: 1, trackOrder: [0, 2] }, 2);
    });

    const [, written] = writeProjectFile.mock.calls[0] as [string, string];
    expect(written).toContain('id="b" data-start="0" data-track-index="3"');
    expect(written).toContain('id="hidden" data-start="0" data-track-index="2"');
    expect(written).toMatch(/<video id="clip"[^>]*data-track-index="1"/);
  });

  // A clip shown on timeline row `row` and written on file track `track`.
  const rowClip = (
    id: string,
    start: number,
    duration: number,
    shown: { tag?: string; row?: number; track?: number } = {},
  ): TimelineElement => ({
    id,
    key: id,
    tag: shown.tag ?? "div",
    start,
    duration,
    track: shown.row ?? 0,
    authoredTrack: shown.track ?? shown.row ?? 0,
    hfId: `hf-${id}`,
    domId: id,
  });
  const rowSource = (clips: TimelineElement[]) =>
    [
      '<main data-composition-id="scene" data-duration="10" data-width="1920" data-height="1080">',
      ...clips.map(
        (c) =>
          `<${c.tag} data-hf-id="hf-${c.id}" id="${c.id}" data-start="${c.start}" data-duration="${c.duration}" data-track-index="${c.authoredTrack}"></${c.tag}>`,
      ),
      "</main>",
    ].join("\n");
  const writtenClip = (written: string, tag: string) =>
    written.match(new RegExp(`<${tag} id="[^"]*"[^>]*>`))?.[0] ?? "";

  it("lands an asset dropped on an occupied row at that row's nearest free time", async () => {
    const subtitle = rowClip("subtitle", 0, 6);
    const writeProjectFile = vi.fn().mockResolvedValue(undefined);
    const getDrop = renderDropHook(rowSource([subtitle]), writeProjectFile, [subtitle]);

    await act(async () => {
      await getDrop()("clip.mp4", { start: 2, track: 0 }, 5);
    });

    const [, written] = writeProjectFile.mock.calls[0] as [string, string];
    const clip = writtenClip(written, "video");
    expect(clip).toContain('data-start="6"');
    expect(clip).toContain('data-track-index="0"');
    expect(written).toContain(
      'id="subtitle" data-start="0" data-duration="6" data-track-index="0"',
    );
  });

  it("writes a whole-number track on asset and file drops when a row's track is not a number", async () => {
    const title = rowClip("title", 0, 10);
    const textTrack = { ...title, authoredTrack: '0" onload="x' as unknown as number };
    const dropOnto = async (
      drop: (getDrop: ReturnType<typeof renderDropHook>) => Promise<unknown>,
    ) => {
      const writeProjectFile = vi.fn().mockResolvedValue(undefined);
      const uploadProjectFiles = vi.fn().mockResolvedValue(["one.png"]);
      const getDrop = renderDropHook(
        rowSource([title]),
        writeProjectFile,
        [textTrack],
        undefined,
        uploadProjectFiles,
      );
      await act(async () => {
        await drop(getDrop);
      });
      return writtenClip(writeProjectFile.mock.calls[0][1] as string, "img");
    };
    const placement = { start: 12, track: 0 };
    for (const img of [
      await dropOnto((getDrop) => getDrop()("pic.png", placement, 3)),
      await dropOnto((getDrop) => getDrop.file()([new File(["one"], "one.png")], placement)),
    ]) {
      expect(img).toContain('data-track-index="0"');
      expect(img).not.toContain("onload");
    }
  });

  it("writes a numeric start and duration on an asset drop when a row's timing is not a number", async () => {
    const title = rowClip("title", 0, 10);
    const rows = [
      { ...title, start: '0" onload="x' as unknown as number },
      { ...title, duration: '10" onclick="y' as unknown as number },
      { ...title, duration: Number.POSITIVE_INFINITY },
    ];
    for (const row of rows) {
      const writeProjectFile = vi.fn().mockResolvedValue(undefined);
      const getDrop = renderDropHook(rowSource([title]), writeProjectFile, [row]);
      await act(async () => {
        await getDrop()("pic.png", { start: 2, track: 0 }, 3);
      });
      const img = writtenClip(writeProjectFile.mock.calls[0][1] as string, "img");
      expect(img).toMatch(/ data-start="-?\d+(\.\d+)?" data-duration="3" /);
      expect(img).not.toMatch(/onload|onclick|Infinity|NaN/);
    }
  });

  // Drops two files (3 s images by default) onto `clips`; returns each written clip's start and track.
  async function twoFileDrop(
    clips: TimelineElement[],
    placement: TimelineDropPlacement,
    [names, tag] = [["one.png", "two.png"], "img"] as [string[], string],
  ) {
    const writeProjectFile = vi.fn().mockResolvedValue(undefined);
    const uploadProjectFiles = vi.fn().mockResolvedValue(names);
    const getDrop = renderDropHook(
      rowSource(clips),
      writeProjectFile,
      clips,
      undefined,
      uploadProjectFiles,
    );
    const files = names.map((name) => new File([name], name));
    await act(async () => {
      await getDrop.file()(files, placement);
    });
    return writeProjectFile.mock.calls.map(([, written]) => {
      const img = writtenClip(written as string, tag);
      return [img.match(/data-start="([^"]*)"/)?.[1], img.match(/data-track-index="([^"]*)"/)?.[1]];
    });
  }

  it("keeps a multi-file drop's clips off each other and off the row's clips", async () => {
    const landed = await twoFileDrop([rowClip("a", 0, 4), rowClip("b", 8, 2)], {
      start: 1,
      track: 0,
    });
    // The first moves past a [0,4); the second is too long for [7,8) and goes after b.
    expect(landed).toEqual([
      ["4", "0"],
      ["10", "0"],
    ]);
  });

  it("puts a multi-file drop that opens a track back to back on that new track", async () => {
    const landed = await twoFileDrop([rowClip("a", 0, 10)], {
      start: 2,
      track: 0,
      insertRow: 0,
      trackOrder: [0],
    });
    // Clip a moved down a row, so it no longer blocks the second file.
    expect(landed).toEqual([
      ["2", "0"],
      ["5", "0"],
    ]);
  });

  it("keeps a multi-file drop on the file track of the row it was dropped on", async () => {
    const clips = [
      rowClip("title", 0, 10, { track: 2 }),
      rowClip("mid", 0, 1, { row: 1, track: 3 }),
      rowClip("other", 0, 1, { row: 2, track: 5 }),
    ];
    // Row 0 is file track 2; the second file must not read that 2 back as row 2 (track 5).
    expect(await twoFileDrop(clips, { start: 3, track: 0 })).toEqual([
      ["10", "2"],
      ["13", "2"],
    ]);
  });

  it("reads a row's file track from every clip of the file, whether or not it names the file", async () => {
    const unnamed = rowClip("unnamed", 0, 1, { row: 2, track: 0 });
    const title = { ...rowClip("title", 0, 10), sourceFile: "index.html" };
    const writeProjectFile = vi.fn().mockResolvedValue(undefined);
    const getDrop = renderDropHook(rowSource([unnamed, title]), writeProjectFile, [unnamed, title]);
    await act(async () => {
      await getDrop()("pic.png", { start: 2, track: 0 }, 3);
    });
    const img = writtenClip(writeProjectFile.mock.calls[0][1] as string, "img");
    expect(img).toContain('data-track-index="0"');
    expect(img).toContain('data-start="10"');
  });

  it("keeps two audio files dropped on a visual row together, as a single one would go", async () => {
    const clips = [
      rowClip("title", 0, 10, { track: 1 }),
      rowClip("music", 2, 3, { tag: "audio", row: 1, track: 0 }),
    ];
    const landed = await twoFileDrop(clips, { start: 12, track: 0 }, [["a.mp3", "b.mp3"], "audio"]);
    // Audio length probing times out in this harness, so each file gets the 5 s default.
    expect(landed).toEqual([
      ["12", "0"],
      ["17", "0"],
    ]);
  }, 30_000);

  it("refuses an asset drop before reading or writing when editing is blocked", async () => {
    const writeProjectFile = vi.fn().mockResolvedValue(undefined);
    const checkEditable = vi.fn(() => false);
    const getDrop = renderDropHook(
      '<main data-composition-id="scene" data-duration="10"></main>',
      writeProjectFile,
      [],
      checkEditable,
    );

    await act(async () => {
      await getDrop()("clip.mp4", { start: 1, track: 0 }, 2);
    });

    expect(writeProjectFile).not.toHaveBeenCalled();
    expect(checkEditable).toHaveBeenCalledWith([
      expect.objectContaining({ sourceFile: "index.html", start: 1, track: 0 }),
    ]);
  });

  it("refuses file and composition drops before their writes when editing is blocked", async () => {
    const writeProjectFile = vi.fn().mockResolvedValue(undefined);
    const uploadProjectFiles = vi.fn().mockResolvedValue(["clip.mp4"]);
    const getDrop = renderDropHook(
      '<main data-composition-id="scene" data-duration="10"></main>',
      writeProjectFile,
      [],
      () => false,
      uploadProjectFiles,
    );
    const fetchMock = vi.mocked(globalThis.fetch);

    await act(async () => {
      await getDrop.file()([new File(["clip"], "clip.mp4")], { start: 1, track: 0 });
      await getDrop.composition()("scene.html", { start: 1, track: 0 });
    });

    expect(uploadProjectFiles).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(writeProjectFile).not.toHaveBeenCalled();
  });
});

describe("adopted asset native placement", () => {
  const source =
    '<main data-composition-id="scene" data-duration="10" data-width="1920" data-height="1080"></main>';

  const scope = (isCurrent: () => boolean): AdoptedAssetScope => ({
    projectId: "project",
    compositionPath: "index.html",
    isCurrent,
  });

  it("refuses a native handler with the wrong captured project or composition", async () => {
    const write = vi.fn().mockResolvedValue(undefined);
    const hook = renderDropHook(source, write);
    for (const wrong of [
      { ...scope(() => true), projectId: "other" },
      { ...scope(() => true), compositionPath: "other.html" },
    ]) {
      await expect(
        hook.adopted()("assets/global/example.png", { start: 2.25, track: 0 }, wrong),
      ).resolves.toBeUndefined();
    }
    expect(write).not.toHaveBeenCalled();
    expect(hook.recordEdit).not.toHaveBeenCalled();
  });

  it("uses the existing native insertion instead of uploading the copied file again", async () => {
    const write = vi.fn().mockResolvedValue(undefined);
    const upload = vi.fn().mockResolvedValue([]);
    const hook = renderDropHook(source, write, [], undefined, upload);
    let inserted: TimelineElement | undefined;
    await act(async () => {
      inserted = await hook.adopted()(
        "assets/global/example.png",
        { start: 2.25, track: 0 },
        scope(() => true),
      );
    });
    expect(inserted?.start).toBe(2.25);
    expect(upload).not.toHaveBeenCalled();
    expect(write).toHaveBeenCalledOnce();
    const [path, after] = write.mock.calls[0] as [string, string];
    expect(path).toBe("index.html");
    expect(after).toContain('src="assets/global/example.png"');
    expect(after).toContain('data-start="2.25"');
    expect(hook.recordEdit).toHaveBeenCalledWith(
      expect.objectContaining({
        label: "Add timeline asset",
        files: { "index.html": { before: source, after } },
      }),
    );
    expect(hook.reloadPreview).toHaveBeenCalledOnce();
  });

  it("stops a retained request that becomes stale during the serialized source read before writing or recording history", async () => {
    const write = vi.fn().mockResolvedValue(undefined);
    const hook = renderDropHook(source, write);
    let current = true;
    let beginRead!: () => void;
    const readStarted = new Promise<void>((resolve) => {
      beginRead = resolve;
    });
    let releaseRead!: () => void;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        beginRead();
        await new Promise<void>((resolve) => {
          releaseRead = resolve;
        });
        return { ok: true, json: async () => ({ content: source }) };
      }),
    );
    const result = hook.adopted()(
      "assets/global/example.png",
      { start: 2.25, track: 0 },
      scope(() => current),
    );
    await readStarted;
    current = false;
    releaseRead();
    await expect(result).resolves.toBeUndefined();
    expect(write).not.toHaveBeenCalled();
    expect(hook.recordEdit).not.toHaveBeenCalled();
    expect(hook.reloadPreview).not.toHaveBeenCalled();
  });

  it("keeps the original completed write/history but avoids selecting or reloading another project", async () => {
    let current = true;
    const write = vi.fn(async () => {
      current = false;
    });
    const hook = renderDropHook(source, write);
    await expect(
      hook.adopted()(
        "assets/global/example.png",
        { start: 2.25, track: 0 },
        scope(() => current),
      ),
    ).resolves.toEqual(expect.objectContaining({ start: 2.25 }));
    expect(write).toHaveBeenCalledOnce();
    expect(hook.recordEdit).toHaveBeenCalledOnce();
    expect(hook.reloadPreview).not.toHaveBeenCalled();
  });
});

describe("strict adopted timed media", () => {
  const source =
    '<main data-composition-id="scene" data-duration="10" data-width="1920" data-height="1080"></main>';
  const scope = (isCurrent: () => boolean = () => true): AdoptedAssetScope => ({
    projectId: "project",
    compositionPath: "index.html",
    isCurrent,
  });
  const metadataResponse = (metadata: Record<string, unknown>) => ({
    ok: true,
    json: async () => ({ metadata }),
  });

  it.each([
    { kind: "video", hasAudio: true },
    { kind: "video", durationSeconds: 2.5 },
    { kind: "video", hasAudio: false, durationSeconds: 0 },
    { kind: "video", hasAudio: true, durationSeconds: 2.5, probeError: "failed" },
    { kind: "audio", durationSeconds: 2.5, hasAudio: true },
  ])(
    "does not insert a video with missing/invalid duration or stream facts (%j)",
    async (metadata) => {
      const write = vi.fn().mockResolvedValue(undefined);
      const hook = renderDropHook(source, write);
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => metadataResponse(metadata)),
      );
      await expect(
        hook.adopted()("assets/clip.mp4", { start: 3.5, track: 0 }, scope()),
      ).resolves.toBeUndefined();
      expect(write).not.toHaveBeenCalled();
      expect(hook.recordEdit).not.toHaveBeenCalled();
    },
  );

  it("refuses a timed audio file with no decodable stream", async () => {
    const write = vi.fn().mockResolvedValue(undefined);
    const hook = renderDropHook(source, write);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        metadataResponse({
          kind: "audio",
          durationSeconds: 2.5,
          hasAudio: false,
        }),
      ),
    );
    await expect(
      hook.adopted()("assets/invalid.wav", { start: 3.5, track: 0 }, scope()),
    ).resolves.toBeUndefined();
    expect(write).not.toHaveBeenCalled();
    expect(hook.recordEdit).not.toHaveBeenCalled();
  });

  it("does not read or write composition source if the project changes while the actual video probe is in flight", async () => {
    const write = vi.fn().mockResolvedValue(undefined);
    const hook = renderDropHook(source, write);
    let current = true;
    let release!: () => void;
    let begin!: () => void;
    const started = new Promise<void>((resolve) => {
      begin = resolve;
    });
    const fetch = vi.fn(async () => {
      begin();
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      return metadataResponse({ kind: "video", durationSeconds: 1.72, hasAudio: true });
    });
    vi.stubGlobal("fetch", fetch);
    const result = hook.adopted()(
      "assets/clip.mp4",
      { start: 3.5, track: 0 },
      scope(() => current),
    );
    await started;
    current = false;
    release();
    await expect(result).resolves.toBeUndefined();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0]).toEqual(
      expect.arrayContaining([expect.stringContaining("/media/metadata")]),
    );
    expect(write).not.toHaveBeenCalled();
    expect(hook.recordEdit).not.toHaveBeenCalled();
    expect(hook.reloadPreview).not.toHaveBeenCalled();
  });

  it.each([true, false])(
    "legacy audio metadata fallback uses observed browser duration or rejects without guessing (%s)",
    async (succeeds) => {
      const write = vi.fn().mockResolvedValue(undefined);
      const hook = renderDropHook(source, write);
      vi.stubGlobal(
        "fetch",
        vi.fn(async (url: string) =>
          url.includes("/media/metadata")
            ? metadataResponse({ kind: "audio" })
            : { ok: true, json: async () => ({ content: source }) },
        ),
      );
      const create = document.createElement.bind(document);
      let player: HTMLAudioElement | undefined;
      const domSpy = vi.spyOn(document, "createElement").mockImplementation(((
        tag: string,
        opts?: ElementCreationOptions,
      ) => {
        const element = create(tag, opts);
        if (tag === "audio") {
          player = element as HTMLAudioElement;
          Object.defineProperty(player, "duration", {
            configurable: true,
            get: () => (succeeds ? 1.82 : Number.NaN),
          });
        }
        return element;
      }) as typeof document.createElement);
      try {
        const result = hook.adopted()(
          "assets/check 100% literal%20.wav",
          { start: 7, track: 0 },
          scope(),
        );
        await vi.waitFor(() => expect(player).toBeDefined());
        expect(player!.src).toContain("check%20100%25%20literal%2520.wav");
        player!.dispatchEvent(new Event(succeeds ? "loadedmetadata" : "error"));
        const inserted = await result;
        if (succeeds) {
          expect(inserted).toMatchObject({ duration: 1.82, start: 7, tag: "audio" });
          expect(write).toHaveBeenCalledOnce();
          const [, content] = write.mock.calls[0] as [string, string];
          expect(content).toContain('data-duration="1.82"');
          expect(content).toContain('data-volume="1"');
          expect(content).not.toContain(" muted");
        } else {
          expect(inserted).toBeUndefined();
          expect(write).not.toHaveBeenCalled();
          expect(hook.recordEdit).not.toHaveBeenCalled();
        }
      } finally {
        domSpy.mockRestore();
      }
    },
  );
});
