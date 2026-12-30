// @vitest-environment happy-dom
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MohenCaptionNumberInput } from "./MohenCaptionNumberInput";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const cleanups: (() => void)[] = [];
afterEach(() => {
  cleanups.splice(0).forEach((cleanup) => cleanup());
});

function mount(value: number, min = 12, max = 240, step = 1) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const onCommit = vi.fn();
  let setExternal!: (value: number) => void;
  function Field() {
    const [current, setCurrent] = useState(value);
    setExternal = setCurrent;
    return (
      <MohenCaptionNumberInput
        label="numeric"
        value={current}
        min={min}
        max={max}
        step={step}
        onCommit={(next) => {
          onCommit(next);
          setCurrent(next);
        }}
      />
    );
  }
  act(() => root.render(<Field />));
  cleanups.push(() => {
    act(() => root.unmount());
    host.remove();
  });
  const input = host.querySelector("input")!;
  const focus = () => act(() => input.focus());
  const edit = (raw: string) =>
    act(() => {
      input.value = raw;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  const blur = () => act(() => input.blur());
  const key = (value: string) =>
    act(() => input.dispatchEvent(new KeyboardEvent("keydown", { key: value, bubbles: true })));
  return { input, focus, edit, blur, key, onCommit, setExternal };
}

describe("MohenCaptionNumberInput", () => {
  it("does not clamp a partial 5 while the user types 58", () => {
    const f = mount(40);
    f.focus();
    f.edit("5");
    expect(f.input.value).toBe("5");
    expect(f.onCommit).not.toHaveBeenCalled();
    f.edit("58");
    f.blur();
    expect(f.onCommit).toHaveBeenCalledExactlyOnceWith(58);
    expect(f.input.value).toBe("58");
  });

  it("keeps a negative value for letter spacing until the user commits", () => {
    const f = mount(0, -10, 40);
    f.focus();
    f.edit("");
    f.edit("-2");
    expect(f.onCommit).not.toHaveBeenCalled();
    f.key("Enter");
    expect(f.onCommit).toHaveBeenCalledExactlyOnceWith(-2);
  });

  it("commits the whole decimal rather than normalizing partial input", () => {
    const f = mount(1.35, 0.7, 3, 0.05);
    f.focus();
    f.edit("1");
    f.edit("1.25");
    f.key("Enter");
    expect(f.onCommit).toHaveBeenCalledExactlyOnceWith(1.25);
  });

  it("clamps only the final value and leaves empty input unchanged", () => {
    const f = mount(40);
    f.focus();
    f.edit("400");
    expect(f.input.value).toBe("400");
    f.blur();
    expect(f.onCommit).toHaveBeenCalledExactlyOnceWith(240);
    f.focus();
    f.edit("");
    f.blur();
    expect(f.input.value).toBe("240");
    expect(f.onCommit).toHaveBeenCalledTimes(1);
  });

  it("cancels without committing on Escape", () => {
    const f = mount(40);
    f.focus();
    f.edit("90");
    f.key("Escape");
    expect(f.onCommit).not.toHaveBeenCalled();
    expect(f.input.value).toBe("40");
  });

  it("updates from an applied preset while unfocused, but preserves an in-progress edit", () => {
    const f = mount(40);
    act(() => f.setExternal(60));
    expect(f.input.value).toBe("60");
    f.focus();
    f.edit("7");
    act(() => f.setExternal(48));
    expect(f.input.value).toBe("7");
    f.key("Escape");
    expect(f.input.value).toBe("48");
    expect(f.onCommit).not.toHaveBeenCalled();
  });
});
