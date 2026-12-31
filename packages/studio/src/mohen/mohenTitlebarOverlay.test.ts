// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { bindMohenTitlebarOverlay, isMohenDesktopWindow } from "./mohenTitlebarOverlay";

const root = document.documentElement;
let dispose = () => {};
afterEach(() => {
  dispose();
  delete (navigator as Navigator & { windowControlsOverlay?: unknown }).windowControlsOverlay;
  Reflect.deleteProperty(navigator, "userAgent");
});

describe("MoHen desktop titlebar safe geometry", () => {
  it("leaves ordinary browser rendering unchanged", () => {
    dispose = bindMohenTitlebarOverlay(window, document);
    expect(root.dataset.mohenTitlebarOverlay).toBeUndefined();
    expect(isMohenDesktopWindow(navigator)).toBe(false);
  });

  it("tracks native right and left control geometry, window changes and visibility", () => {
    const overlay = Object.assign(new window.EventTarget(), {
      visible: true,
      getTitlebarAreaRect: () => new DOMRect(0, 0, window.innerWidth - 140, 40),
    });
    Object.defineProperty(navigator, "windowControlsOverlay", {
      configurable: true,
      value: overlay,
    });
    dispose = bindMohenTitlebarOverlay(window, document);
    expect(isMohenDesktopWindow(navigator)).toBe(true);
    expect(root.dataset.mohenTitlebarOverlay).toBe("true");
    expect(root.style.getPropertyValue("--mh-titlebar-right")).toBe("140px");
    expect(root.style.getPropertyValue("--mh-titlebar-height")).toBe("40px");
    expect(root.dataset.mohenTitlebarLeftControls).toBeUndefined();

    overlay.getTitlebarAreaRect = () => new DOMRect(72, 0, window.innerWidth - 72, 40);
    overlay.dispatchEvent(new window.Event("geometrychange"));
    expect(root.style.getPropertyValue("--mh-titlebar-left")).toBe("72px");
    expect(root.style.getPropertyValue("--mh-titlebar-right")).toBe("0px");
    expect(root.dataset.mohenTitlebarLeftControls).toBe("true");

    overlay.visible = false;
    overlay.dispatchEvent(new window.Event("geometrychange"));
    expect(root.dataset.mohenTitlebarOverlay).toBeUndefined();
    expect(root.style.getPropertyValue("--mh-titlebar-height")).toBe("");
    expect(root.dataset.mohenTitlebarLeftControls).toBeUndefined();
    expect(isMohenDesktopWindow(navigator)).toBe(false);

    Object.defineProperty(navigator, "userAgent", {
      configurable: true,
      value: "MoHen Electron/37.4.0",
    });
    expect(isMohenDesktopWindow(navigator)).toBe(true);
    dispose();
    overlay.visible = true;
    overlay.dispatchEvent(new window.Event("geometrychange"));
    expect(root.dataset.mohenTitlebarOverlay).toBeUndefined();
  });
});
