// @vitest-environment happy-dom

import React, { act } from "react";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findFfBinary } from "@hyperframes/parsers/ff-binaries";
import { encodeUrlPath } from "@hyperframes/parsers";
// Test the checked-out native routes, not a possibly stale Node dist export.
import {
  createStudioApi,
  openProjectHistory,
  type StudioApiAdapter,
} from "../../../studio-server/src/index.js";
import { expect, it, vi } from "vitest";
import { usePlayerStore, type TimelineElement } from "../player";
import { installReactActEnvironment, mountReactHarness } from "./domSelectionTestHarness";
import { resolveAdoptedCompositionScope, useAdoptedAssetBridge } from "./useAdoptedAssetBridge";
import { usePersistentEditHistory } from "./usePersistentEditHistory";
import { useTimelineEditing } from "./useTimelineEditing";
import { mediaMetadataUrl } from "../utils/studioHelpers";
import { formatTimelineAttributeNumber } from "../player/components/timelineEditing";

installReactActEnvironment();

const ffmpeg = findFfBinary("ffmpeg", { configuredMustExist: true });
const ffprobe = findFfBinary("ffprobe", { configuredMustExist: true });

type Fixture = {
  path: string;
  kind: "image" | "video" | "audio";
  hasAudio?: boolean;
  duration: number;
};

// Pure diagnostic signal: short 800 Hz pulses separated by silence, not music.
const pulses = (seconds: number) =>
  `aevalsrc=0.07*sin(2*PI*800*t)*lt(mod(t\\,0.4)\\,0.08):s=48000:d=${seconds}`;

function mediaFixtures(dir: string): Fixture[] {
  const sourceDir = join(dir, "fixture-generation");
  const targetDir = join(dir, "assets/global");
  mkdirSync(sourceDir, { recursive: true });
  mkdirSync(targetDir, { recursive: true });
  const run = (output: string, args: string[]) => {
    const path = join(sourceDir, output);
    execFileSync(
      ffmpeg!,
      [
        "-y",
        "-nostdin",
        "-loglevel",
        "error",
        "-filter_threads",
        "1",
        ...args,
        "-threads",
        "1",
        path,
      ],
      { timeout: 20000, maxBuffer: 1024 * 1024 },
    );
    return readFileSync(path);
  };
  const facts = (path: string) => {
    const result = JSON.parse(
      execFileSync(
        ffprobe!,
        [
          "-v",
          "error",
          "-show_entries",
          "format=duration:stream=codec_type,codec_name",
          "-of",
          "json",
          join(dir, path),
        ],
        { encoding: "utf8", timeout: 10000 },
      ),
    ) as {
      format?: { duration?: string };
      streams?: Array<{ codec_type?: string; codec_name?: string }>;
    };
    return {
      duration: Number(result.format?.duration),
      hasAudio:
        result.streams?.some((stream) => stream.codec_type === "audio" && !!stream.codec_name) ??
        false,
    };
  };
  const fixtures: Fixture[] = [];
  const write = (name: string, kind: Fixture["kind"], bytes: Buffer | string) => {
    const path = `assets/global/${name}`;
    writeFileSync(join(dir, path), bytes);
    if (kind === "image") fixtures.push({ path, kind, duration: 3 });
    else fixtures.push({ path, kind, ...facts(path) });
  };
  const solid = ["-f", "lavfi", "-i", "color=c=0x795f35:s=96x64:r=20", "-frames:v", "1"];
  const jpg = run("image.jpg", solid);
  write("暖色色块 100% literal%20.jpg", "image", jpg);
  write("same colour.jpeg", "image", jpg);
  write("colour.webp", "image", run("image.webp", solid));
  write("colour.png", "image", run("image.png", solid));
  write(
    "colour.svg",
    "image",
    '<svg xmlns="http://www.w3.org/2000/svg" width="96" height="64"><rect width="96" height="64" fill="#795f35"/></svg>',
  );
  write(
    "有声 100% literal%20.mp4",
    "video",
    run("with-tone.mp4", [
      "-f",
      "lavfi",
      "-i",
      "color=c=0x38705a:s=96x64:r=20",
      "-f",
      "lavfi",
      "-i",
      pulses(1.35),
      "-t",
      "1.35",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      "-movflags",
      "+faststart",
    ]),
  );
  write(
    "有声 WebM.webm",
    "video",
    run("with-tone.webm", [
      "-f",
      "lavfi",
      "-i",
      "color=c=0x456b82:s=96x64:r=20",
      "-f",
      "lavfi",
      "-i",
      pulses(1.65),
      "-t",
      "1.65",
      "-c:v",
      "libvpx-vp9",
      "-b:v",
      "0",
      "-crf",
      "42",
      "-c:a",
      "libopus",
    ]),
  );
  write(
    "silent.webm",
    "video",
    run("silent.webm", [
      "-f",
      "lavfi",
      "-i",
      "color=c=0x58585c:s=96x64:r=20",
      "-t",
      "1.1",
      "-c:v",
      "libvpx-vp9",
      "-b:v",
      "0",
      "-crf",
      "42",
      "-an",
    ]),
  );
  write(
    "音频 100% literal%20.mp3",
    "audio",
    run("tone.mp3", ["-f", "lavfi", "-i", pulses(1.45), "-c:a", "libmp3lame", "-q:a", "4"]),
  );
  write(
    "音频.wav",
    "audio",
    run("tone.wav", ["-f", "lavfi", "-i", pulses(2.2), "-c:a", "pcm_s16le"]),
  );
  return fixtures;
}

it.skipIf(!ffmpeg || !ffprobe)(
  "adopts real FFmpeg media, preserves literal paths and stream flags, and round-trips project history at captured playheads",
  async () => {
    const dir = mkdtempSync(join(tmpdir(), "hf-v13-media-adopt-"));
    const historyRoot = mkdtempSync(join(tmpdir(), "hf-v13-media-history-"));
    const before =
      '<main data-composition-id="root" data-duration="12" data-width="1920" data-height="1080">' +
      '<div id="occupied" data-hf-id="hf-occupied" data-start="0" data-duration="12" data-track-index="0"></div>' +
      "</main>";
    writeFileSync(join(dir, "index.html"), before);
    let history: Awaited<ReturnType<typeof openProjectHistory>> | undefined;
    let root: ReturnType<typeof mountReactHarness> | undefined;
    try {
      const fixtures = mediaFixtures(dir);
      const initialBytes = new Map(
        fixtures.map(({ path }) => [path, readFileSync(join(dir, path))]),
      );
      history = await openProjectHistory({ projectDir: dir, historyRoot });
      const api = createStudioApi({
        listProjects: () => [],
        resolveProject: (id: string) => (id === "demo" ? { id, dir } : null),
        history: () => history!,
      } as unknown as StudioApiAdapter);

      // Check the actual Studio route (no mock metadata), including literal
      // percent followed by two hex digits in adopted asset names.
      for (const fixture of fixtures.filter((item) => item.kind !== "image")) {
        const response = await api.request(
          mediaMetadataUrl("demo", fixture.path).replace(/^\/api/, ""),
        );
        expect(response.status, fixture.path).toBe(200);
        const data = (await response.json()) as {
          path: string;
          metadata: { kind: string; durationSeconds: number; hasAudio: boolean };
        };
        expect(data.path).toBe(fixture.path);
        expect(data.metadata.kind).toBe(fixture.kind);
        expect(data.metadata.durationSeconds).toBeCloseTo(fixture.duration, 5);
        expect(data.metadata.hasAudio).toBe(fixture.hasAudio);
      }

      const requests: string[] = [];
      vi.stubGlobal("fetch", (url: string, init?: RequestInit) => {
        requests.push(url);
        return api.request(url.replace(/^\/api/, ""), init);
      });
      usePlayerStore.setState({ timelineProjectId: "demo", currentTime: 3.5 });
      const timelineElements: TimelineElement[] = [
        {
          id: "occupied",
          domId: "occupied",
          hfId: "hf-occupied",
          tag: "div",
          start: 0,
          duration: 12,
          track: 0,
          authoredTrack: 0,
          sourceFile: "index.html",
        },
      ];
      const upload = vi.fn(async () => []);
      const toast = vi.fn();
      let editHistory!: ReturnType<typeof usePersistentEditHistory>;
      let bridge!: ReturnType<typeof useAdoptedAssetBridge>;
      function Harness() {
        editHistory = usePersistentEditHistory({ projectId: "demo" });
        const editing = useTimelineEditing({
          projectId: "demo",
          activeCompPath: null,
          timelineElements,
          showToast: toast,
          writeProjectFile: async (path, content) => writeFileSync(join(dir, path), content),
          recordEdit: editHistory.recordEdit,
          reloadPreview: vi.fn(),
          previewIframeRef: { current: null },
          pendingTimelineEditPathRef: { current: new Set() },
          uploadProjectFiles: upload,
        });
        bridge = useAdoptedAssetBridge({
          projectId: "demo",
          ...resolveAdoptedCompositionScope(null, true, true, [], {
            fileTree: ["index.html", ...fixtures.map((item) => item.path)],
            previewLoadedForProject: true,
          }),
          refreshFileTree: async () => {},
          dropAdoptedAsset: editing.handleTimelineAdoptedAssetDrop,
        });
        return null;
      }
      root = mountReactHarness(<Harness />);
      const file = () => readFileSync(join(dir, "index.html"), "utf8");
      const readFile = async (path: string) => readFileSync(join(dir, path), "utf8");
      const clips = () =>
        Array.from(
          new DOMParser()
            .parseFromString(file(), "text/html")
            .querySelectorAll("img.clip, video.clip, audio.clip"),
        );
      const snapshots = [before];
      const usedTracks = new Set([0]);
      const mp4 = fixtures.find((fixture) => fixture.path.endsWith(".mp4"))!;
      // Same already-copied video placed twice; several other types in one project.
      const plan = [
        { fixture: mp4, at: 3.5 },
        { fixture: mp4, at: 7 },
        ...fixtures
          .filter((fixture) => fixture !== mp4)
          .map((fixture, index) => ({ fixture, at: 1.25 + index * 0.5 })),
      ];
      for (const { fixture, at } of plan) {
        // Preserve captured time even if the user seeks elsewhere while adopting.
        usePlayerStore.setState({ currentTime: at });
        const capture = usePlayerStore.getState().currentTime;
        usePlayerStore.setState({ currentTime: at + 5 });
        await act(async () => bridge.onAddAdoptedAssetAtTime!(fixture.path, capture));
        snapshots.push(file());
        const expectedSrc = encodeUrlPath(fixture.path);
        const authored = clips().find(
          (node) =>
            node.getAttribute("src") === expectedSrc &&
            node.getAttribute("data-start") === formatTimelineAttributeNumber(at),
        );
        expect(authored, fixture.path).toBeDefined();
        expect(authored!.tagName.toLowerCase()).toBe(
          fixture.kind === "image" ? "img" : fixture.kind,
        );
        expect(authored!.getAttribute("data-duration")).toBe(
          formatTimelineAttributeNumber(fixture.duration),
        );
        const track = Number(authored!.getAttribute("data-track-index"));
        expect(usedTracks.has(track), "no existing authored track reused").toBe(false);
        if (fixture.kind === "audio") {
          expect(track).toBeGreaterThan(Math.max(...usedTracks));
          expect(authored!.hasAttribute("muted")).toBe(false);
          expect(authored!.getAttribute("data-volume")).toBe("1");
        }
        if (fixture.kind === "video") {
          expect(authored!.getAttribute("data-has-audio")).toBe(fixture.hasAudio ? "true" : null);
          expect(authored!.hasAttribute("muted")).toBe(!fixture.hasAudio);
        }
        usedTracks.add(track);
      }

      expect(clips()).toHaveLength(plan.length);
      expect(
        clips().filter((node) => node.getAttribute("src") === encodeUrlPath(mp4.path)),
      ).toHaveLength(2);
      expect(file()).toContain(
        'id="occupied" data-hf-id="hf-occupied" data-start="0" data-duration="12" data-track-index="0"',
      );
      for (const { fixture } of plan.filter(({ fixture }) => fixture.kind !== "image")) {
        expect(requests).toContain(mediaMetadataUrl("demo", fixture.path));
      }
      expect(upload).not.toHaveBeenCalled();
      expect(toast).not.toHaveBeenCalled();

      for (let step = snapshots.length - 2; step >= 0; step--) {
        await act(async () => {
          await editHistory.undo({ readFile });
        });
        expect(file(), `undo ${step}`).toBe(snapshots[step]);
      }
      for (let step = 1; step < snapshots.length; step++) {
        await act(async () => {
          await editHistory.redo({ readFile });
        });
        expect(file(), `redo ${step}`).toBe(snapshots[step]);
      }
      for (const [path, bytes] of initialBytes)
        expect(readFileSync(join(dir, path))).toEqual(bytes);
    } finally {
      if (root) act(() => root!.unmount());
      await history?.close();
      vi.unstubAllGlobals();
      usePlayerStore.getState().reset();
      rmSync(dir, { recursive: true, force: true });
      rmSync(historyRoot, { recursive: true, force: true });
    }
  },
  90000,
);
