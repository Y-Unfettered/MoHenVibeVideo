// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import path from "node:path";
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ThemeToggle } from "../components/ThemeToggle";
import { cleanupMounted, mountHost } from "../components/ui/mountHost.testHelpers";
import { savedStudioTheme } from "./studioTheme";

const KEY = "hf-studio-ui-preferences";
const page = new DOMParser().parseFromString(
  readFileSync(path.join(__dirname, "../../index.html"), "utf8"),
  "text/html",
);
const scripts = [...page.querySelectorAll("script")];

function store(theme: unknown) {
  localStorage.setItem(KEY, JSON.stringify({ theme }));
}

afterEach(() => {
  cleanupMounted();
  localStorage.clear();
  delete document.documentElement.dataset.theme;
});

describe("Studio's theme", () => {
  it.each([["light"], ["dark"], [undefined], ["neon"]])(
    "keeps the independent native theme preference (saved %s)",
    (saved) => {
      store(saved);
      expect(savedStudioTheme()).toBe(saved === "dark" ? "dark" : "light");
    },
  );

  it.each([["null"], ["{not json"], ['"dark"']])(
    "keeps the native fallback for invalid preferences %s",
    (raw) => {
      localStorage.setItem(KEY, raw);
      expect(savedStudioTheme()).toBe("light");
    },
  );

  it("defaults the independent native preference to light", () => {
    expect(savedStudioTheme()).toBe("light");
  });

  it("declares MoHen's dark paint before any JavaScript, independent of saved native preferences", () => {
    expect(page.documentElement.dataset.mohenTheme).toBe("dark");
    expect(page.documentElement.dataset.theme).toBeUndefined();
    expect(page.querySelector('meta[name="color-scheme"]')?.getAttribute("content")).toBe("dark");
    const style = page.querySelector("head style")!;
    expect(style.textContent).toContain("background: #111316");
    expect(style.textContent).toContain("color-scheme: dark");
    expect(style.compareDocumentPosition(scripts.find((script) => script.type === "module")!)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
  });

  it("keeps the app's CSS palette and the boot background in agreement without a route dependency", () => {
    const css = readFileSync(path.join(__dirname, "../mohen/mohen-v10-theme.css"), "utf8");
    const base = readFileSync(path.join(__dirname, "../mohen/mohen-v10-base.css"), "utf8");
    const editor = readFileSync(path.join(__dirname, "../mohen/mohen-v10.css"), "utf8");
    expect(css).toContain(':root[data-mohen-theme="dark"]');
    expect(css).toContain("--color-bg-0: var(--mohen-palette-shell)");
    const palette = readFileSync(path.join(__dirname, "../styles/theme.css"), "utf8");
    expect(palette).toContain("--mohen-palette-shell: #111316");
    expect(css).toContain("color-scheme: dark");
    expect(css).not.toContain(".mohen-edit-shell");
    expect(base + editor).not.toContain(":root:has(.mohen-edit-shell)");
  });

  it("flips the document between light and dark and keeps the choice", async () => {
    store("dark");
    const host = mountHost(<ThemeToggle />);
    const button = () => host.querySelector("button")!;
    expect(button().getAttribute("aria-label")).toBe("Switch to light theme");

    await act(async () => button().click());
    expect(document.documentElement.dataset.theme).toBe("paper");
    expect(JSON.parse(localStorage.getItem(KEY)!).theme).toBe("light");
    expect(button().getAttribute("aria-label")).toBe("Switch to dark theme");

    await act(async () => button().click());
    expect(document.documentElement.dataset.theme).toBeUndefined();
    expect(JSON.parse(localStorage.getItem(KEY)!).theme).toBe("dark");
  });

  it("follows the theme on screen, not only its own clicks", async () => {
    store("light");
    const host = mountHost(<ThemeToggle />);
    expect(host.querySelector("button")!.getAttribute("aria-label")).toBe("Switch to light theme");
    await act(async () => {
      document.documentElement.dataset.theme = "paper";
    });
    expect(host.querySelector("button")!.getAttribute("aria-label")).toBe("Switch to dark theme");
  });
});

describe("the reveal", () => {
  function stubTransition() {
    const animate = vi.fn();
    Object.assign(document.documentElement, { animate });
    const markers: (string | undefined)[] = [];
    const finish: (() => void)[] = [];
    const start = vi.fn((update: () => void) => {
      markers.push(document.documentElement.dataset.themeReveal);
      update();
      return { ready: Promise.resolve(), finished: new Promise<void>((done) => finish.push(done)) };
    });
    Object.assign(document, { startViewTransition: start });
    return { animate, start, markers, finish };
  }

  afterEach(() => {
    Reflect.deleteProperty(document, "startViewTransition");
    Reflect.deleteProperty(document.documentElement, "animate");
    vi.unstubAllGlobals();
  });

  it("grows from the button's centre when the keyboard presses it, marked while it runs", async () => {
    const { animate, markers, finish } = stubTransition();
    vi.stubGlobal("innerWidth", 1000);
    vi.stubGlobal("innerHeight", 500);
    const button = mountHost(<ThemeToggle />).querySelector("button")!;
    button.getBoundingClientRect = () => ({ left: 890, top: 10, width: 20, height: 20 }) as DOMRect;
    await act(async () => {
      button.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 0 }));
    });
    expect(markers).toEqual([""]);
    expect(animate.mock.calls[0]![0].clipPath[1]).toMatch(/^circle\(129\.0\d*% at 90% 4%\)$/);
    await act(async () => finish[0]!());
    expect(document.documentElement.dataset.themeReveal).toBeUndefined();
  });

  it("keeps the marker for a second reveal that starts before the first ends", async () => {
    const { finish } = stubTransition();
    const button = mountHost(<ThemeToggle />).querySelector("button")!;
    await act(async () => button.click());
    await act(async () => button.click());
    await act(async () => finish[0]!());
    expect(document.documentElement.dataset.themeReveal).toBe("");
    await act(async () => finish[1]!());
    expect(document.documentElement.dataset.themeReveal).toBeUndefined();
  });

  it("switches without the reveal under reduced motion", async () => {
    const { start } = stubTransition();
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("reduce") }));
    const button = mountHost(<ThemeToggle />).querySelector("button")!;
    await act(async () => button.click());
    expect(start).not.toHaveBeenCalled();
    expect(document.documentElement.dataset.theme).toBe("paper");
  });
});
