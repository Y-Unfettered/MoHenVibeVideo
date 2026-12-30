import { useSyncExternalStore } from "react";
import {
  type ComboEvent,
  comboClashKey,
  comboText,
  formatCombo,
  formatModifiers,
  matchCombo,
  parseCombo,
} from "@hyperframes/core/key-combo";

import { DEFAULT_STUDIO_KEYS, type StudioKeyAction, type StudioKeys } from "./studioKeyDefaults";

export { DEFAULT_STUDIO_KEYS, type StudioKeyAction, type StudioKeys } from "./studioKeyDefaults";

const SHARED_BY_DESIGN: ReadonlyArray<readonly [StudioKeyAction, StudioKeyAction]> = [
  ["pause", "addKeyframe"],
  ["seekToIn", "exitRazor"],
  ["split", "snap"],
  ["audioGain", "grid"],
  ["playPause", "pickupClip"],
  ["frameBack", "nudgeLeft"],
  ["frameForward", "nudgeRight"],
  ["frameBackTen", "nudgeLeftTen"],
  ["frameForwardTen", "nudgeRightTen"],
  ["nudgeUp", "pickupUp"],
  ["nudgeDown", "pickupDown"],
  ["deleteSelectedAlt", "resetKeyframes"],
];

let current: StudioKeys = DEFAULT_STUDIO_KEYS;
const listeners = new Set<() => void>();

const sharedByDesign = (a: StudioKeyAction, b: StudioKeyAction) =>
  SHARED_BY_DESIGN.some(([x, y]) => (x === a && y === b) || (x === b && y === a));

function findClash(keys: StudioKeys): string | null {
  const actions = Object.keys(keys) as StudioKeyAction[];
  const clashKey = (action: StudioKeyAction) => comboClashKey(parseCombo(keys[action])!);
  for (const [i, a] of actions.entries()) {
    for (const b of actions.slice(i + 1)) {
      if (clashKey(a) === clashKey(b) && !sharedByDesign(a, b))
        return `${a} and ${b} both on "${keys[a]}"`;
    }
  }
  return null;
}

export function studioKeyClash(
  action: StudioKeyAction,
  text: string,
  keys: StudioKeys = current,
): StudioKeyAction | null {
  const wanted = parseCombo(text);
  const holds = (other: StudioKeyAction) => {
    const held = parseCombo(keys[other]);
    return !!held && !!wanted && comboClashKey(held) === comboClashKey(wanted);
  };
  const keyed = Object.keys(keys) as StudioKeyAction[];
  return keyed.find((o) => o !== action && !sharedByDesign(action, o) && holds(o)) ?? null;
}

function resolve(overrides: Partial<Record<StudioKeyAction, string>>): StudioKeys {
  const next: Record<string, string> = { ...DEFAULT_STUDIO_KEYS };
  for (const [action, text] of Object.entries(overrides)) {
    const combo = typeof text === "string" ? parseCombo(text) : null;
    if (!Object.hasOwn(DEFAULT_STUDIO_KEYS, action) || !combo) {
      console.warn(
        `Studio keys: using defaults, "${action}" is not a known action with a valid combo`,
      );
      return DEFAULT_STUDIO_KEYS;
    }
    next[action] = comboText(combo);
  }
  const clash = findClash(next as StudioKeys);
  if (!clash) return next as StudioKeys;
  console.warn(`Studio keys: using defaults, ${clash}`);
  return DEFAULT_STUDIO_KEYS;
}

/** Replaces the host key map; a bad map is refused whole. null restores the defaults. */
export function setStudioKeys(overrides: Partial<Record<StudioKeyAction, string>> | null) {
  current = overrides ? resolve(overrides) : DEFAULT_STUDIO_KEYS;
  for (const listener of listeners) listener();
}

export const getStudioKeys = (): StudioKeys => current;
export const getStudioKey = (action: StudioKeyAction): string => current[action];

export function subscribeStudioKeys(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const useStudioKeys = (): StudioKeys =>
  useSyncExternalStore(subscribeStudioKeys, getStudioKeys);

export function useShortcutSections(host?: readonly ShortcutSection[]): readonly ShortcutSection[] {
  const keys = useStudioKeys();
  return host ?? buildShortcutSections(keys);
}

export interface ShortcutHint {
  key: string;
  label: string;
}

export interface ShortcutSection {
  title: string;
  hints: readonly ShortcutHint[];
}

export const keyHint = (action: StudioKeyAction, keys: StudioKeys = current) =>
  formatCombo(parseCombo(keys[action])!);

export const matchesKey = (e: ComboEvent, action: StudioKeyAction) =>
  matchCombo(e, parseCombo(current[action])!);

export function heldHint(
  modifiers: Parameters<typeof formatModifiers>[0],
  action: string,
  gap = " ",
): string {
  const keys = formatModifiers(modifiers);
  return keys.endsWith("+") ? keys + action : keys + gap + action;
}

export function buildShortcutSections(keys: StudioKeys): readonly ShortcutSection[] {
  const k = (action: StudioKeyAction) => keyHint(action, keys);
  return [
    {
      title: "播放",
      hints: [
        { key: k("playPause"), label: "播放 / 暂停" },
        { key: k("shuttleBack"), label: "向后播放" },
        { key: k("pause"), label: "停止" },
        { key: k("shuttleForward"), label: "向前播放" },
        { key: k("mute"), label: "切换静音" },
        { key: k("loop"), label: "切换循环" },
        { key: `${k("frameBack")}/${k("frameForward")}`, label: "步进 1 帧" },
        { key: `${k("frameBackTen")}/${k("frameForwardTen")}`, label: "步进 10 帧" },
        { key: k("fullscreen"), label: "切换全屏" },
      ],
    },
    {
      title: "关键帧（选中元素时）",
      hints: [
        { key: k("addKeyframe"), label: "在播放头处添加 / 移除关键帧" },
        { key: k("deleteSelected"), label: "删除所选关键帧" },
        { key: k("record"), label: "录制手势" },
      ],
    },
    {
      title: "编辑",
      hints: [
        { key: k("undo"), label: "撤销" },
        { key: k("redo"), label: "重做" },
        { key: k("copy"), label: "复制元素" },
        { key: k("paste"), label: "粘贴元素" },
        { key: k("cut"), label: "剪切元素" },
        { key: k("split"), label: "在播放头处分割片段" },
        { key: k("zoomSelection"), label: "将时间线缩放至所选片段" },
        { key: k("audioGain"), label: "有声音片段的音频增益" },
        { key: heldHint({ shift: true }, "单击", ""), label: "剃刀工具：分割所有轨道" },
        { key: k("selectLeftward"), label: "选择在播放头之前开始的片段" },
        { key: k("selectRightward"), label: "选择在播放头处或之后播放的片段" },
        { key: k("group"), label: "编组元素" },
        { key: k("ungroup"), label: "取消编组" },
        { key: k("deleteSelected"), label: "删除所选元素（未选中关键帧）" },
      ],
    },
    {
      title: "手势录制修饰键",
      hints: [
        { key: "拖动", label: "录制 x / y 位置" },
        { key: "滚动", label: "录制 z 深度" },
        { key: heldHint({ shift: true }, "拖动"), label: "录制 rotationX / rotationY" },
        { key: heldHint({ alt: true }, "拖动"), label: "录制旋转" },
        { key: heldHint({ mod: true }, "拖动↕"), label: "录制不透明度" },
        { key: heldHint({ mod: true }, "滚动"), label: "录制缩放" },
      ],
    },
    {
      title: "画布",
      hints: [
        { key: "拖动", label: "移动元素 / 添加关键帧" },
        { key: heldHint({ alt: true }, "拖动"), label: "移动整个动画路径" },
        { key: heldHint({ shift: true }, "拖动"), label: "等比调整大小" },
      ],
    },
    {
      title: "裁剪",
      hints: [
        { key: "拖动边缘", label: "裁剪一侧" },
        { key: "拖动中心", label: "重新定位裁剪区域" },
      ],
    },
    {
      title: "面板",
      hints: [
        { key: k("tabCompositions"), label: "合成标签页" },
        { key: k("tabAssets"), label: "素材标签页" },
        { key: k("shortcuts"), label: "显示 / 隐藏此面板" },
      ],
    },
    {
      title: "工作区",
      hints: [
        { key: k("inPoint"), label: "设置入点" },
        { key: k("clearInPoint"), label: "清除入点" },
        { key: k("outPoint"), label: "设置出点" },
        { key: k("clearOutPoint"), label: "清除出点" },
        { key: k("seekToIn"), label: "跳到入点" },
        { key: k("seekToOut"), label: "跳到出点" },
      ],
    },
  ];
}

export const getShortcutSections = () => buildShortcutSections(current);

export const DEFAULT_SHORTCUT_SECTIONS: readonly ShortcutSection[] =
  buildShortcutSections(DEFAULT_STUDIO_KEYS);
