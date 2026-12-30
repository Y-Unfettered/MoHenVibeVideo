import {
  getHfColorGradingCapabilities,
  normalizeHfColorGrading,
  type HfColorGradingActiveEffectKey,
  type HfColorGradingEffectKey,
  type HfColorGradingPresetId,
} from "@hyperframes/core/color-grading";

type SliderControl = {
  kind: "slider";
  key: HfColorGradingEffectKey;
  label: string;
  min?: number;
  max?: number;
  step?: number;
  scale?: number;
  unit?: string;
  format?: (value: number) => string;
};

export type EffectControl =
  | SliderControl
  | { kind: "toggle"; key: HfColorGradingEffectKey; label: string }
  | {
      kind: "select";
      key: HfColorGradingEffectKey;
      label: string;
      options: Array<{ value: string; label: string }>;
    };

export type EffectSpec = {
  key: HfColorGradingActiveEffectKey;
  label: string;
  showMaster?: false;
  masterLabel?: string;
  masterFormat?: (value: number) => string;
  max?: number;
  settings?: readonly EffectControl[];
  palette?: "mono" | "art";
};

type EffectGroup = {
  /** Stable English key (state + data-* attribute); label is display-only. */
  id: string;
  label: string;
  effects: readonly EffectSpec[];
  presets?: readonly HfColorGradingPresetId[];
};

const EFFECT_CONTROL_LIMITS = new Map(
  getHfColorGradingCapabilities().effects.flatMap((effect) =>
    effect.controls.map((control) => [control.key, control] as const),
  ),
);

function controlRange(key: HfColorGradingEffectKey, scale: number) {
  const control = EFFECT_CONTROL_LIMITS.get(key);
  return control ? { min: control.min * scale, max: control.max * scale, scale } : { scale };
}

const percent = (key: HfColorGradingEffectKey, label: string): SliderControl => ({
  kind: "slider",
  key,
  label,
  ...controlRange(key, 100),
});

const degrees = (key: HfColorGradingEffectKey, label: string, max: number): SliderControl => ({
  kind: "slider",
  key,
  label,
  ...controlRange(key, max),
  unit: "deg",
});

function enumOptions(key: HfColorGradingEffectKey, labels: readonly string[]) {
  const control = EFFECT_CONTROL_LIMITS.get(key);
  const first = control?.min ?? 0;
  const count = (control?.max ?? labels.length - 1) - first + 1;
  if (labels.length !== count) throw new Error(`${key} labels do not match Core capabilities`);
  return labels.map((label, index) => ({ value: String(first + index), label }));
}

const ASCII_STYLES = enumOptions("asciiStyle", [
  "标准",
  "密集",
  "极简",
  "方块",
  "盲文",
  "技术",
  "矩阵",
  "排线",
]);

const SCREEN_SHAPES = enumOptions("monoScreenShape", ["圆形", "方形", "菱形", "三角形", "线条"]);

export const EFFECT_GROUPS: readonly EffectGroup[] = [
  {
    id: "Essentials",
    label: "基础",
    effects: [
      {
        key: "blur",
        label: "模糊",
        masterLabel: "半径",
        masterFormat: (value) => `${(0.75 + Math.pow(value, 1.35) * 32).toFixed(1)}px`,
      },
      {
        key: "pixelate",
        label: "像素化",
        masterLabel: "单元格大小",
        masterFormat: (value) => `${Math.round(1 + value * 47)}px`,
      },
      {
        key: "bloom",
        label: "辉光",
        masterLabel: "强度",
        max: controlRange("bloom", 100).max,
        settings: [
          {
            kind: "slider",
            key: "bloomRadius",
            label: "半径",
            ...controlRange("bloomRadius", 1),
            unit: "px",
          },
        ],
      },
    ],
  },
  {
    id: "Retro & Glitch",
    label: "复古与故障",
    presets: ["creator-camcorder", "vhs-playback", "home-movie-8mm"],
    effects: [
      { key: "chromaBleed", label: "色度柔化", masterLabel: "涂抹" },
      {
        key: "tapeDamage",
        label: "磁带损坏",
        showMaster: false,
        settings: [
          percent("tapeTracking", "跟踪"),
          percent("tapeNoise", "噪点"),
          percent("tapeSpeed", "速度"),
        ],
      },
      { key: "filmArtifacts", label: "胶片瑕疵", masterLabel: "密度" },
      {
        key: "scanlines",
        label: "扫描线",
        masterLabel: "不透明度",
        settings: [
          {
            ...percent("scanlineCount", "扫描线数量"),
            format: (value) => `${Math.round(50 + value * 450)}`,
          },
          percent("scanlineSoftness", "柔和度"),
        ],
      },
      { key: "crtCurvature", label: "CRT 曲率", masterLabel: "曲率" },
      {
        key: "chromaticAberration",
        label: "通道分离",
        masterLabel: "分离量",
        settings: [degrees("chromaticAngle", "角度", 360)],
      },
      {
        key: "digitalGlitch",
        label: "数字故障",
        showMaster: false,
        settings: [
          percent("digitalGlitchColorSplit", "色彩分离"),
          percent("digitalGlitchLineTear", "行撕裂"),
          percent("digitalGlitchPixelate", "像素化"),
          percent("digitalGlitchBlockAmount", "色块数量"),
          percent("digitalGlitchBlockDisplacement", "位移"),
          percent("digitalGlitchBlockOpacity", "色块不透明度"),
          percent("digitalGlitchSpeed", "速度"),
        ],
      },
    ],
  },
  {
    id: "Print",
    label: "印刷",
    presets: ["editorial-halftone", "two-ink-print"],
    effects: [
      {
        key: "halftone",
        label: "半调网点",
        showMaster: false,
        settings: [percent("halftoneSize", "网点大小")],
      },
      {
        key: "twoInkPrint",
        label: "双色印刷",
        showMaster: false,
        settings: [percent("twoInkPrintSize", "网点大小")],
      },
      {
        key: "dither",
        label: "有序抖动",
        showMaster: false,
        palette: "mono",
        settings: [
          {
            ...percent("ditherSize", "点大小"),
            format: (value) => `${(1 + value * 4).toFixed(1)}px`,
          },
        ],
      },
      {
        key: "monoScreen",
        label: "单色网屏",
        showMaster: false,
        palette: "mono",
        settings: [
          {
            ...percent("monoScreenSize", "单元格大小"),
            format: (value) => `${Math.round(4 + value * 14)}px`,
          },
          degrees("monoScreenAngle", "角度", 90),
          percent("monoScreenSpread", "扩散"),
          { kind: "select", key: "monoScreenShape", label: "形状", options: SCREEN_SHAPES },
          { kind: "toggle", key: "monoScreenInvert", label: "反相" },
        ],
      },
    ],
  },
  {
    id: "Art",
    label: "艺术",
    effects: [
      {
        key: "ascii",
        label: "ASCII",
        showMaster: false,
        palette: "mono",
        settings: [
          {
            ...percent("asciiSize", "字符大小"),
            format: (value) => `${Math.round(4 + value * 76)}px`,
          },
          { kind: "select", key: "asciiStyle", label: "样式", options: ASCII_STYLES },
          { kind: "toggle", key: "asciiInvert", label: "反相" },
          { kind: "toggle", key: "asciiColor", label: "使用源颜色" },
          percent("asciiRotation", "边缘旋转"),
        ],
      },
      {
        key: "engraving",
        label: "雕刻",
        showMaster: false,
        palette: "art",
        settings: [
          percent("engravingSpacing", "间距"),
          percent("engravingMinThickness", "最小粗细"),
          percent("engravingMaxThickness", "最大粗细"),
          degrees("engravingAngle", "角度", 180),
          percent("engravingContrast", "对比度"),
          percent("engravingSharpness", "锐度"),
          percent("engravingWave", "波纹"),
          percent("engravingWaveFrequency", "波纹频率"),
        ],
      },
      {
        key: "crosshatch",
        label: "交叉排线",
        showMaster: false,
        palette: "art",
        settings: [
          percent("crosshatchSpacing", "间距"),
          percent("crosshatchThickness", "粗细"),
          degrees("crosshatchAngle", "角度", 180),
          percent("crosshatchContrast", "对比度"),
          percent("crosshatchEdges", "边缘细节"),
          percent("crosshatchLineWeight", "线条变化"),
          percent("crosshatchWave", "波纹"),
          percent("crosshatchWaveFrequency", "波纹频率"),
        ],
      },
      {
        key: "kuwahara",
        label: "Kuwahara 绘画",
        showMaster: false,
        settings: [
          {
            ...percent("kuwaharaRadius", "半径"),
            format: (value) => `${Math.round(2 + value * 14)}px`,
          },
          percent("kuwaharaSharpness", "锐度"),
          {
            ...percent("kuwaharaSaturation", "饱和度"),
            format: (value) => `${Math.round(value * 200)}%`,
          },
        ],
      },
    ],
  },
];

export const EFFECT_SPECS = EFFECT_GROUPS.flatMap((group) => group.effects);
const DEFAULT_GRADING = normalizeHfColorGrading("neutral");
if (!DEFAULT_GRADING) throw new Error("Missing neutral color grading preset");
export const DEFAULT_EFFECTS = DEFAULT_GRADING.effects;
