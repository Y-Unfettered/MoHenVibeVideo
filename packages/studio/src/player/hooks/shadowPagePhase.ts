import { STUDIO_PREVIEW_PAGE_DEADLINE_MS } from "@hyperframes/core/studio-preview-mark";
import type { IframeWindow } from "../lib/playbackTypes";

export function shadowPlayerReachable(iframe: HTMLIFrameElement | null): boolean {
  try {
    return Boolean((iframe?.contentWindow as IframeWindow | null | undefined)?.__player);
  } catch {
    return false;
  }
}

/** @public (tests) */
export function shadowPagePhase(iframe: HTMLIFrameElement | null): string {
  const doc = iframe?.isConnected ? iframe.contentDocument : undefined;
  if (doc === undefined) return "no-frame";
  if (!doc) return "unreadable";
  if (doc.URL === "about:blank") return "blank";
  const win = iframe!.contentWindow as unknown as Record<string, unknown>;
  if (doc.readyState === "loading") return "page-loading";
  if (win.__hfStartupError) return "startup-error";
  if (!win.__hyperframes) return "runtime-not-run";
  if (!win.__hyperframeRuntimeBootstrapped) return "scripts-waiting";
  return "no-player";
}

const givenAddress = (iframe: HTMLIFrameElement | null) =>
  !/^(about:blank)?$/.test(iframe?.getAttribute("src") ?? "");
const frameAddedAt = new WeakMap<HTMLIFrameElement, number>();
export const noteFrameAdded = (iframe: HTMLIFrameElement) => frameAddedAt.set(iframe, Date.now());

/** A frame still holding the blank document it began with while it waits for the server's answer, short of the
 * server's own page deadline plus `graceMs`. */
export const waitsOnServer = (iframe: HTMLIFrameElement | null, graceMs: number) =>
  givenAddress(iframe) &&
  shadowPagePhase(iframe) === "blank" &&
  Date.now() - frameAddedAt.get(iframe!)! < STUDIO_PREVIEW_PAGE_DEADLINE_MS + graceMs;
const PHASE_LABELS: Record<string, string> = {
  "no-frame": "无框架",
  unreadable: "无法读取",
  blank: "空白页",
  "page-loading": "页面加载中",
  "startup-error": "启动错误",
  "runtime-not-run": "运行时未运行",
  "scripts-waiting": "脚本等待中",
  "no-player": "无播放器",
};

export function pageGotTo(iframe: HTMLIFrameElement | null): string {
  const phase = shadowPlayerReachable(iframe) ? null : shadowPagePhase(iframe);
  if (phase !== "blank" && phase !== "unreadable")
    return phase ? ` 其页面已进行到：${PHASE_LABELS[phase] ?? phase}。` : "";
  const given = givenAddress(iframe) ? "已获得" : "从未获得";
  return ` 其页面已进行到：${PHASE_LABELS[phase]}。其框架${given}页面地址，加入于 ${Date.now() - frameAddedAt.get(iframe!)!} 毫秒前。`;
}
