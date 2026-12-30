// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { revealFlatInspectorGroup } from "./propertyPanelFlatScroll";

function fixture(groupTop: number, bodyTop = 100, scrollTop = 50) {
  const dock = document.createElement("div");
  const body = document.createElement("div");
  const group = document.createElement("div");
  group.dataset.flatGroupOpen = "true";
  body.append(group);
  dock.append(body);
  document.body.append(dock);
  Object.defineProperty(body, "clientHeight", { value: 250 });
  Object.defineProperty(body, "scrollHeight", { value: 1000 });
  Object.defineProperty(body, "clientTop", { value: 2 });
  vi.spyOn(body, "getBoundingClientRect").mockReturnValue(new DOMRect(0, bodyTop, 250, 250));
  vi.spyOn(group, "getBoundingClientRect").mockReturnValue(new DOMRect(0, groupTop, 250, 500));
  const native = vi.fn();
  Object.defineProperty(group, "scrollIntoView", { value: native });
  body.scrollTop = scrollTop;
  dock.scrollTop = 0;
  return { dock, body, group, native };
}
afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});
describe("revealFlatInspectorGroup", () => {
  it("scrolls only the inspector body to align the opened group, never outer dock", () => {
    const { dock, body, native } = fixture(400);
    revealFlatInspectorGroup(body);
    expect(body.scrollTop).toBe(348);
    expect(dock.scrollTop).toBe(0);
    expect(native).not.toHaveBeenCalled();
  });
  it("clamps the desired position to the body's scroll bounds", () => {
    const beyondEnd = fixture(1200);
    revealFlatInspectorGroup(beyondEnd.body);
    expect(beyondEnd.body.scrollTop).toBe(750);
    const beforeStart = fixture(0);
    revealFlatInspectorGroup(beforeStart.body);
    expect(beforeStart.body.scrollTop).toBe(0);
    expect(beyondEnd.dock.scrollTop).toBe(0);
    expect(beforeStart.dock.scrollTop).toBe(0);
  });
  it("leaves scroll unchanged when the group collapsed or panel is unmounted", () => {
    const { body, group, dock } = fixture(400);
    group.remove();
    revealFlatInspectorGroup(body);
    revealFlatInspectorGroup(null);
    expect(body.scrollTop).toBe(50);
    expect(dock.scrollTop).toBe(0);
  });
});
