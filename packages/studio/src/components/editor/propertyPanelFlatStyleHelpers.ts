// Mirrors legacy `propertyPanelStyleSections.tsx`'s `SelectField` "Style" options —
// the single source of truth for which border-style tokens are valid.
export const STROKE_STYLE_OPTIONS: Array<{ value: string; label: string }> = [
  { value: "none", label: "无" },
  { value: "solid", label: "实线" },
  { value: "dashed", label: "虚线" },
  { value: "dotted", label: "点线" },
  { value: "double", label: "双线" },
  { value: "hidden", label: "隐藏" },
  { value: "groove", label: "凹槽" },
  { value: "ridge", label: "凸脊" },
  { value: "inset", label: "内嵌" },
  { value: "outset", label: "外凸" },
];
