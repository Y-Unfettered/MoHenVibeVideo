// @vitest-environment happy-dom
import React, { act, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MohenPreviewPresentation } from "../editor/MohenPreviewPresentation";
import { PreviewZoomOverlay, usePreviewZoomOverlay } from "./PreviewZoomOverlay";
import { DEFAULT_PREVIEW_ZOOM, type PreviewZoomState } from "./previewZoom";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

afterEach(() => {
  document.body.innerHTML = "";
});

describe("MoHen preview zoom presentation", () => {
  it("exposes actual typed zoom from fit and resets without moving navigator geometry", () => {
    const host = document.createElement("div");
    const target = document.createElement("div");
    document.body.append(host, target);
    const root = createRoot(host);
    const onZoom = vi.fn();
    function Harness() {
      const [zoom, setZoom] = useState<PreviewZoomState>(DEFAULT_PREVIEW_ZOOM);
      const zoomRef = useRef(zoom);
      zoomRef.current = zoom;
      const viewportRef = useRef<HTMLDivElement>(null);
      const stageSize = { width: 400, height: 225 };
      const controls = usePreviewZoomOverlay(viewportRef, stageSize, zoomRef, 1920);
      return (
        <MohenPreviewPresentation.Provider value={{ auxiliaryTarget: null, zoomTarget: target }}>
          <div ref={viewportRef} tabIndex={0}>
            <PreviewZoomOverlay
              zoom={zoom}
              stageSize={stageSize}
              controls={controls}
              onZoom={(next) => {
                onZoom(next);
                setZoom(next);
              }}
            />
          </div>
        </MohenPreviewPresentation.Provider>
      );
    }
    act(() => root.render(<Harness />));
    expect(host.querySelector('[data-testid="preview-zoom-chip"]')).toBeNull();
    expect(host.querySelector('[data-testid="preview-zoom-navigator"]')).toBeNull();
    const get = (id: string) => target.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`)!;
    expect(get("preview-zoom-readout").textContent).toContain("适应");
    act(() => get("preview-zoom-readout").click());
    const input = target.querySelector<HTMLInputElement>("input")!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "150");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() => input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    expect(onZoom).toHaveBeenLastCalledWith(expect.objectContaining({ zoomPercent: 150 }));
    expect(get("preview-zoom-readout").textContent).toContain("150%");
    expect(host.querySelector('[data-testid="preview-zoom-navigator"]')).not.toBeNull();
    act(() => get("preview-zoom-fit").click());
    expect(onZoom).toHaveBeenLastCalledWith(DEFAULT_PREVIEW_ZOOM);
    expect(host.querySelector('[data-testid="preview-zoom-navigator"]')).toBeNull();
    expect(get("preview-zoom-readout").textContent).toContain("适应");
    act(() => root.unmount());
  });
});
