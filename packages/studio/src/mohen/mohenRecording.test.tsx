// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
type RecordingModule = typeof import("./mohenRecording");
let api: RecordingModule;
let observed!: ReturnType<RecordingModule["useMohenRecording"]>;
let root: Root;
let host: HTMLElement;
let picker: ReturnType<typeof vi.fn>;
let downloads: string[];
let createUrl: ReturnType<typeof vi.spyOn>;

class TestTrack extends EventTarget {
  stop = vi.fn();
}
function testStream() {
  const track = new TestTrack();
  return {
    track,
    stream: {
      getTracks: () => [track],
      getVideoTracks: () => [track],
      getAudioTracks: () => [],
    } as unknown as MediaStream,
  };
}
class TestRecorder {
  static instances: TestRecorder[] = [];
  static isTypeSupported = vi.fn(() => true);
  state: "inactive" | "recording" = "inactive";
  mimeType: string;
  ondataavailable: ((event: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(
    readonly stream: MediaStream,
    options: MediaRecorderOptions,
  ) {
    this.mimeType = options.mimeType ?? "video/webm";
    TestRecorder.instances.push(this);
  }
  start = vi.fn(() => {
    this.state = "recording";
  });
  stop = vi.fn(() => {
    this.state = "inactive";
  });
  data(text = "silent demo frames") {
    this.ondataavailable?.({ data: new Blob([text], { type: this.mimeType }) });
  }
  stopped() {
    this.onstop?.();
  }
  error() {
    this.onerror?.();
  }
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
function Probe() {
  observed = api.useMohenRecording();
  return <div>{observed.status}</div>;
}
async function begin(project: string, stream: MediaStream) {
  picker.mockResolvedValueOnce(stream);
  let result = false;
  await act(async () => {
    result = await api.startScreenRecording(project);
  });
  expect(result).toBe(true);
  return TestRecorder.instances.at(-1)!;
}

beforeEach(async () => {
  vi.resetModules();
  vi.useFakeTimers();
  localStorage.clear();
  picker = vi.fn();
  downloads = [];
  TestRecorder.instances = [];
  vi.stubGlobal("MediaRecorder", TestRecorder);
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: { getDisplayMedia: picker },
  });
  Object.defineProperty(navigator, "userActivation", {
    configurable: true,
    value: { isActive: true },
  });
  createUrl = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:recording-test");
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(
    function (this: HTMLAnchorElement) {
      downloads.push(this.download);
    },
  );
  api = await import("./mohenRecording");
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root.render(<Probe />));
});

afterEach(() => {
  act(() => {
    api.stopScreenRecording();
    TestRecorder.instances.at(-1)?.stopped();
    root.unmount();
  });
  host.remove();
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("MoHen recording lifecycle (mocked media, no real screen capture)", () => {
  it("does not request screen capture or enable auto recording in Electron", async () => {
    const ua = vi.spyOn(navigator, "userAgent", "get").mockReturnValue("MoHen Electron/45.8.3");
    try {
      await act(async () => {
        api.setAutoRecording(true);
        api.startAutoRecordingOnOpen("project-A");
        expect(await api.startScreenRecording("project-A")).toBe(false);
      });
      expect(picker).not.toHaveBeenCalled();
      expect(observed.auto).toBe(false);
      expect(observed.error).toBe(api.DESKTOP_RECORDING_MESSAGE);
      expect(TestRecorder.instances).toHaveLength(0);
    } finally {
      ua.mockRestore();
    }
  });
  function desktopFixture() {
    const ua = vi.spyOn(navigator, "userAgent", "get").mockReturnValue("MoHen Electron/45.8.3");
    const oldHash = window.location.hash;
    window.location.hash = "#project/project-A";
    const media = testStream();
    const token = "7a1bdbab-b21a-4ec4-aef0-e0afd37814be";
    const frame = {
      status: "frame" as const,
      width: 640,
      height: 360,
      bytes: new Uint8Array([1, 2, 3]),
    };
    const bridge = {
      start: vi.fn(async () => ({ status: "pending" as const, token })),
      nextFrame: vi.fn(async (): Promise<unknown> => frame),
      stop: vi.fn(async () => ({ status: "stopped" as const })),
    };
    const captureDescriptor = Object.getOwnPropertyDescriptor(
      HTMLCanvasElement.prototype,
      "captureStream",
    );
    Object.defineProperty(HTMLCanvasElement.prototype, "captureStream", {
      configurable: true,
      value: vi.fn(() => media.stream),
    });
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      fillRect: vi.fn(),
      drawImage: vi.fn(),
      fillStyle: "",
    } as never);
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(async () => ({ width: 640, height: 360, close: vi.fn() })),
    );
    Object.defineProperty(window, "mohenWorkbenchRecording", { configurable: true, value: bridge });
    const cleanup = () => {
      delete window.mohenWorkbenchRecording;
      if (captureDescriptor)
        Object.defineProperty(HTMLCanvasElement.prototype, "captureStream", captureDescriptor);
      else Reflect.deleteProperty(HTMLCanvasElement.prototype, "captureStream");
      window.location.hash = oldHash;
      ua.mockRestore();
    };
    return { bridge, media, token, frame, cleanup };
  }
  it("desktop recording uses only consented native workbench frames and the existing silent WebM recorder", async () => {
    const f = desktopFixture();
    try {
      await act(async () => expect(await api.startScreenRecording("project-A")).toBe(true));
      expect(f.bridge.start).toHaveBeenCalledTimes(1);
      expect(f.bridge.nextFrame).toHaveBeenCalledWith(f.token);
      expect(picker).not.toHaveBeenCalled();
      expect(TestRecorder.instances).toHaveLength(1);
      expect(observed.status).toBe("recording");
      const recorder = TestRecorder.instances[0]!;
      expect(recorder.stream.getAudioTracks()).toEqual([]);
      act(() => recorder.data("safe workbench"));
      // Native scope ends, e.g. project switch/hidden window; partial recording saves.
      f.bridge.nextFrame.mockResolvedValueOnce({ status: "denied", message: "录屏已停止。" });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(150);
      });
      expect(observed.status).toBe("stopping");
      act(() => recorder.stopped());
      expect(observed.status).toBe("idle");
      expect(f.bridge.stop).toHaveBeenCalledWith(f.token);
      expect(downloads).toHaveLength(1);
    } finally {
      f.cleanup();
    }
  });
  it("desktop cancellation while awaiting native consent prevents any late canvas capture", async () => {
    const f = desktopFixture();
    try {
      const pending = deferred<unknown>();
      f.bridge.nextFrame.mockReturnValueOnce(pending.promise);
      let start!: Promise<boolean>;
      await act(async () => {
        start = api.startScreenRecording("project-A");
        await Promise.resolve();
      });
      expect(observed.status).toBe("requesting");
      act(() => api.stopScreenRecording());
      expect(f.bridge.stop).toHaveBeenCalledWith(f.token);
      await act(async () => {
        pending.resolve(f.frame);
        expect(await start).toBe(false);
      });
      expect(picker).not.toHaveBeenCalled();
      expect(TestRecorder.instances).toHaveLength(0);
      expect(observed.status).toBe("idle");
    } finally {
      f.cleanup();
    }
  });
  it("desktop recording requires actual activation and current project before any native request", async () => {
    const f = desktopFixture();
    try {
      Object.defineProperty(navigator, "userActivation", {
        configurable: true,
        value: { isActive: false },
      });
      await act(async () => expect(await api.startScreenRecording("project-A")).toBe(false));
      expect(f.bridge.start).not.toHaveBeenCalled();
      Object.defineProperty(navigator, "userActivation", {
        configurable: true,
        value: { isActive: true },
      });
      await act(async () =>
        expect(await api.startScreenRecording("different-project")).toBe(false),
      );
      expect(f.bridge.start).not.toHaveBeenCalled();
      expect(picker).not.toHaveBeenCalled();
    } finally {
      f.cleanup();
    }
  });
  it("desktop automatic recording still requires activation and a fresh native consent for each opening", async () => {
    const f = desktopFixture();
    try {
      act(() => api.setAutoRecording(true));
      Object.defineProperty(navigator, "userActivation", {
        configurable: true,
        value: { isActive: false },
      });
      act(() => api.startAutoRecordingOnOpen("project-A"));
      expect(f.bridge.start).not.toHaveBeenCalled();
      Object.defineProperty(navigator, "userActivation", {
        configurable: true,
        value: { isActive: true },
      });
      f.bridge.nextFrame.mockResolvedValue({ status: "denied", message: "取消" });
      await act(async () => {
        api.startAutoRecordingOnOpen("project-A");
        await new Promise<void>((resolve) => queueMicrotask(() => queueMicrotask(resolve)));
      });
      expect(f.bridge.start).toHaveBeenCalledTimes(1);
      expect(TestRecorder.instances).toHaveLength(0);
      expect(observed.status).toBe("idle");
      await act(async () => {
        api.startAutoRecordingOnOpen("project-A");
        await new Promise<void>((resolve) => queueMicrotask(() => queueMicrotask(resolve)));
      });
      expect(f.bridge.start).toHaveBeenCalledTimes(2);
      expect(picker).not.toHaveBeenCalled();
    } finally {
      f.cleanup();
    }
  });
  it("never starts a late-granted stream after the pending request was cancelled", async () => {
    const pending = deferred<MediaStream>();
    const media = testStream();
    picker.mockReturnValueOnce(pending.promise);
    let start!: Promise<boolean>;
    act(() => {
      start = api.startScreenRecording("old-project");
    });
    expect(observed.status).toBe("requesting");
    act(() => api.stopScreenRecording());
    let result = true;
    await act(async () => {
      pending.resolve(media.stream);
      result = await start;
    });
    expect(result).toBe(false);
    expect(observed.status).toBe("idle");
    expect(media.track.stop).toHaveBeenCalledTimes(1);
    expect(TestRecorder.instances).toHaveLength(0);
    expect(downloads).toHaveLength(0);
  });

  it("a delayed old picker cannot disturb a replacement project recording", async () => {
    const old = deferred<MediaStream>();
    const a = testStream();
    picker.mockReturnValueOnce(old.promise);
    let request!: Promise<boolean>;
    act(() => {
      request = api.startScreenRecording("project-A");
    });
    act(() => api.stopRecordingForProjectChange("project-B"));
    const b = testStream();
    const replacement = await begin("project-B", b.stream);
    await act(async () => {
      old.resolve(a.stream);
      expect(await request).toBe(false);
    });
    expect(a.track.stop).toHaveBeenCalledTimes(1);
    expect(observed).toMatchObject({ status: "recording", project: "project-B" });
    expect(b.track.stop).not.toHaveBeenCalled();
    expect(TestRecorder.instances).toEqual([replacement]);
  });

  it("same-project navigation preserves capture, leaving the editor stops and saves it", async () => {
    const media = testStream();
    const recorder = await begin("project-A", media.stream);
    act(() => api.stopRecordingForProjectChange("project-A"));
    expect(observed.status).toBe("recording");
    act(() => {
      recorder.data();
      api.stopRecordingForProjectChange(undefined);
    });
    expect(observed.status).toBe("stopping");
    // The last encoded chunk can arrive after stop() but before onstop.
    act(() => {
      recorder.data("final frame");
      recorder.stopped();
    });
    expect(downloads).toHaveLength(1);
    expect(media.track.stop).toHaveBeenCalledTimes(1);
    expect(observed).toMatchObject({ status: "idle", project: null });
  });

  it("ignores old recorder events and preserves the new project's stream and filename", async () => {
    const a = testStream();
    const first = await begin("project-A", a.stream);
    expect(picker).toHaveBeenCalledWith({
      video: { frameRate: { ideal: 30, max: 30 } },
      audio: false,
    });
    act(() => {
      first.data("A");
      api.stopScreenRecording();
      first.stopped();
    });
    expect(a.track.stop).toHaveBeenCalledTimes(1);
    expect(downloads[0]).toMatch(/^project-A-制作过程-/);

    const b = testStream();
    const second = await begin("project-B", b.stream);
    act(() => {
      second.data("B");
      first.data("late A");
      first.stopped();
      first.error();
    });
    expect(observed).toMatchObject({ status: "recording", project: "project-B" });
    expect(b.track.stop).not.toHaveBeenCalled();
    expect(downloads).toHaveLength(1);
    act(() => {
      api.stopScreenRecording();
      second.stopped();
    });
    expect(downloads[1]).toMatch(/^project-B-制作过程-/);
    expect(downloads).toHaveLength(2);
    expect(b.track.stop).toHaveBeenCalledTimes(1);
  });

  it("a denied capture returns to idle without starting a recorder or downloading", async () => {
    picker.mockRejectedValueOnce(new DOMException("denied", "NotAllowedError"));
    let result = true;
    await act(async () => {
      result = await api.startScreenRecording("project-A");
    });
    expect(result).toBe(false);
    expect(observed).toMatchObject({ status: "idle", project: null });
    expect(observed.error).toContain("拒绝录屏授权");
    expect(TestRecorder.instances).toHaveLength(0);
    expect(downloads).toHaveLength(0);
  });

  it("a delayed rejected old picker does not change a newer recording's state", async () => {
    let reject!: (reason: Error) => void;
    picker.mockReturnValueOnce(
      new Promise<MediaStream>((_resolve, fail) => {
        reject = fail;
      }),
    );
    let request!: Promise<boolean>;
    act(() => {
      request = api.startScreenRecording("project-A");
    });
    act(() => api.stopRecordingForProjectChange("project-B"));
    const b = testStream();
    await begin("project-B", b.stream);
    await act(async () => {
      reject(new Error("old picker rejected"));
      expect(await request).toBe(false);
    });
    expect(observed).toMatchObject({ status: "recording", project: "project-B", error: null });
    expect(b.track.stop).not.toHaveBeenCalled();
  });

  it("does not request a capture picker from an automatic open without a user gesture", () => {
    Object.defineProperty(navigator, "userActivation", {
      configurable: true,
      value: { isActive: false },
    });
    act(() => api.setAutoRecording(true));
    act(() => api.startAutoRecordingOnOpen("project-A"));
    expect(picker).not.toHaveBeenCalled();
    expect(observed).toMatchObject({ status: "idle", auto: true });
    expect(observed.error).toContain("选择录制范围");
    expect(localStorage.getItem("mohen.screen-record.auto.v1")).toBe("1");
  });

  it("cancels duplicate stops and downloads only once after a normal recording", async () => {
    const media = testStream();
    const recorder = await begin("project-A", media.stream);
    act(() => {
      recorder.data();
      api.stopScreenRecording();
      api.stopScreenRecording();
      recorder.stopped();
    });
    expect(recorder.stop).toHaveBeenCalledTimes(1);
    expect(createUrl).toHaveBeenCalledTimes(1);
    expect(downloads).toHaveLength(1);
    expect(observed).toMatchObject({ status: "idle", project: null, started: null });
    expect(media.track.stop).toHaveBeenCalledTimes(1);
  });

  it("saves an already-collected partial recording once when the recorder errors inactive", async () => {
    const media = testStream();
    const recorder = await begin("project-A", media.stream);
    act(() => {
      recorder.data();
      recorder.state = "inactive";
      recorder.error();
    });
    expect(observed).toMatchObject({ status: "idle", project: null });
    expect(observed.error).toContain("录屏过程中发生错误");
    expect(downloads).toHaveLength(1);
    expect(media.track.stop).toHaveBeenCalledTimes(1);
    act(() => recorder.stopped());
    expect(downloads).toHaveLength(1);
  });
});
