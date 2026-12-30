import { controlPointsForGsapEase, parseStudioCustomEaseData } from "./studioMotion";

export const METHOD_LABELS: Record<string, string> = {
  set: "设置",
  to: "动画",
  from: "入场动画",
  fromTo: "起始 → 目标",
};

export const METHOD_TOOLTIPS: Record<string, string> = {
  set: "立即跳到这些值，无过渡",
  to: "将元素平滑动画到这些目标值",
  from: "元素从这些值开始，过渡到其正常状态",
  fromTo: "从一种状态动画到另一种状态",
};

export const PROP_LABELS: Record<string, string> = {
  x: "X 轴移动",
  y: "Y 轴移动",
  width: "宽度",
  height: "高度",
  rotation: "旋转",
  z: "Z 轴移动",
  rotationX: "绕 X 轴旋转",
  rotationY: "绕 Y 轴旋转",
  rotationZ: "绕 Z 轴旋转",
  perspective: "透视",
  transformPerspective: "透视",
  transformOrigin: "变换原点",
  opacity: "不透明度",
  scale: "缩放",
  scaleX: "水平缩放",
  scaleY: "垂直缩放",
  autoAlpha: "可见性",
  visibility: "可见",
  scaleX_alias: "水平拉伸",
  filter: "滤镜",
  clipPath: "裁剪路径",
  color: "颜色",
  backgroundColor: "背景",
  borderColor: "边框颜色",
  borderRadius: "圆角",
  fontSize: "字号",
  letterSpacing: "字距",
  skewX: "X 轴倾斜",
  skewY: "Y 轴倾斜",
  innerText: "计数器值",
};

export const PROP_UNITS: Record<string, string> = {
  x: "px",
  y: "px",
  width: "px",
  height: "px",
  rotation: "°",
  z: "px",
  rotationX: "°",
  rotationY: "°",
  rotationZ: "°",
  perspective: "px",
  transformPerspective: "px",
  transformOrigin: "",
  opacity: "%",
  scale: "×",
  scaleX: "×",
  scaleY: "×",
  autoAlpha: "%",
  visibility: "",
};

export const PROP_TOOLTIPS: Record<string, string> = {
  x: "左右移动（负数 = 左，正数 = 右）",
  y: "上下移动（负数 = 上，正数 = 下）",
  opacity: "可见程度（0 = 不可见，1 = 完全可见）",
  scale: "尺寸倍数（1 = 正常，2 = 两倍，0.5 = 一半）",
  scaleX: "水平拉伸（1 = 正常）",
  scaleY: "垂直拉伸（1 = 正常）",
  rotation: "旋转角度（360 = 完整一圈）",
  z: "沿 Z 轴前后移动",
  rotationX: "绕水平 X 轴旋转",
  rotationY: "绕垂直 Y 轴旋转",
  rotationZ: "绕朝向屏幕的 Z 轴旋转",
  perspective: "子元素的 3D 深度环境；子元素做 3D 旋转时在父元素上设置",
  transformPerspective: "此元素自身 X/Y 旋转的 3D 深度：数值越小透视越强（可尝试 600 到 1000）",
  transformOrigin: "变换的轴心点，例如 center center 或 50% 50%",
  width: "元素宽度",
  height: "元素高度",
  autoAlpha: "类似不透明度，但在 0 时完全隐藏元素",
  visibility: "显示或隐藏元素",
  innerText: "数字滚动的结束值（计数增减到的数字）",
};

// Ease labels surface the raw GSAP token (e.g. "power2.out", "back.out") rather
// than friendly names — motion authors recognize the GSAP vocabulary, and the
// invented labels ("Smooth speedup") confused users. Every consumer reads
// `EASE_LABELS[token] ?? token`, so an empty map cleanly falls through to the
// token; re-add an entry here only to override a specific token's display.
export const EASE_LABELS: Record<string, string> = {};

export const EASE_CURVES: Record<string, [number, number, number, number]> = {
  none: [0, 0, 1, 1],
  "power1.out": [0, 0, 0.58, 1],
  "power2.out": [0.16, 1, 0.3, 1],
  "power3.out": [0.08, 0.82, 0.17, 1],
  "power4.out": [0.06, 0.73, 0.09, 1],
  "power1.in": [0.42, 0, 1, 1],
  "power2.in": [0.55, 0.06, 0.68, 0.19],
  "power3.in": [0.6, 0.04, 0.98, 0.34],
  "power4.in": [0.7, 0, 0.84, 0],
  "power1.inOut": [0.42, 0, 0.58, 1],
  "power2.inOut": [0.45, 0.05, 0.55, 0.95],
  "power3.inOut": [0.65, 0.05, 0.35, 1],
  "power4.inOut": [0.76, 0, 0.24, 1],
  "back.out": [0.34, 1.56, 0.64, 1],
  "back.in": [0.36, 0, 0.66, -0.56],
  "back.inOut": [0.68, -0.55, 0.27, 1.55],
  "circ.inOut": [0.785, 0.135, 0.15, 0.86],
  "expo.out": [0.16, 1, 0.3, 1],
  "expo.in": [0.7, 0, 0.84, 0],
  "expo.inOut": [0.87, 0, 0.13, 1],
  "bounce.out": [0.34, 1.56, 0.64, 0.74],
  "bounce.in": [0.36, 0.26, 0.66, -0.56],
  "elastic.out(1,0.3)": [0.16, 1.45, 0.28, 0.82],
  "elastic.inOut(1,0.3)": [0.68, -0.55, 0.32, 1.55],
  // After Effects polarity: "in" eases into the keyframe (slow END, CP2 y=1),
  // "out" eases out of it (slow START, CP1 y=0). Matches the "(AE)" labels.
  "ae-ease": [0.333, 0, 0.667, 1],
  "ae-ease-in": [0.333, 0.333, 0.667, 1],
  "ae-ease-out": [0.333, 0, 0.667, 0.667],
};

export function resolveEaseCurveTuple(ease: string): [number, number, number, number] {
  if (ease.startsWith("custom(")) {
    const points = parseStudioCustomEaseData(ease.match(/^custom\((.+)\)$/)?.[1]);
    if (points) return [points.x1, points.y1, points.x2, points.y2];
  }
  const curve = EASE_CURVES[ease];
  if (curve) return curve;
  const points = controlPointsForGsapEase(ease);
  return [points.x1, points.y1, points.x2, points.y2];
}

export const PERCENT_PROPS = new Set(["opacity", "autoAlpha"]);

export const PROP_CONSTRAINTS: Record<string, { min?: number; max?: number; step?: number }> = {
  opacity: { min: 0, max: 1, step: 0.01 },
  autoAlpha: { min: 0, max: 1, step: 0.01 },
  scale: { min: -10, max: 10, step: 0.01 },
  scaleX: { min: -10, max: 10, step: 0.01 },
  scaleY: { min: -10, max: 10, step: 0.01 },
  rotation: { step: 1 },
  z: { step: 1 },
  rotationX: { step: 1 },
  rotationY: { step: 1 },
  rotationZ: { step: 1 },
  perspective: { min: 0, step: 1 },
  transformPerspective: { min: 0, step: 1 },
  skewX: { min: -90, max: 90, step: 1 },
  skewY: { min: -90, max: 90, step: 1 },
  width: { min: 0, step: 1 },
  height: { min: 0, step: 1 },
  borderRadius: { min: 0, step: 1 },
  x: { step: 1 },
  y: { step: 1 },
  fontSize: { min: 1, step: 1 },
  letterSpacing: { step: 0.1 },
  innerText: { step: 1 },
};

export function clampPropertyValue(prop: string, value: number): number {
  const constraint = PROP_CONSTRAINTS[prop];
  if (!constraint) return value;
  let clamped = value;
  if (constraint.min !== undefined) clamped = Math.max(constraint.min, clamped);
  if (constraint.max !== undefined) clamped = Math.min(constraint.max, clamped);
  return clamped;
}

export const ADD_METHODS = ["to", "from", "fromTo", "set"] as const;

export const ADD_METHOD_LABELS: Record<string, string> = {
  to: "动画",
  from: "入场动画",
  fromTo: "起始 → 目标",
  set: "立即设置",
};
