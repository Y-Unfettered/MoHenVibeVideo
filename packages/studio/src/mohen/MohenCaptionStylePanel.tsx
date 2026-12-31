import { MOHEN_FONTS, type MohenTextStyle } from "./mohenCaptions";
import { MohenCaptionNumberInput } from "./MohenCaptionNumberInput";

export type MohenTextPreset = { name: string; style: MohenTextStyle };

type Props = {
  style: MohenTextStyle;
  applyAll: boolean;
  setApplyAll: (value: boolean) => void;
  updateStyle: (patch: Partial<MohenTextStyle>) => void;
  presets: MohenTextPreset[];
  presetName: string;
  setPresetName: (name: string) => void;
  savePreset: () => void;
  deletePreset: (name: string) => void;
};

/**
 * Existing subtitle style and personal-preset controls, isolated from the cue editor.
 * Keep the scrollable area from collapsing to a single input row in shorter docks.
 */
export function MohenCaptionStylePanel({
  style,
  applyAll,
  setApplyAll,
  updateStyle,
  presets,
  presetName,
  setPresetName,
  savePreset,
  deletePreset,
}: Props) {
  return (
    <section className="mohen-caption-style" style={{ flexShrink: 0 }}>
      <label className="mohen-switch">
        <input type="checkbox" checked={applyAll} onChange={(e) => setApplyAll(e.target.checked)} />{" "}
        应用于全部字幕
      </label>
      <label>
        字体
        <select
          aria-label="字幕字体"
          value={style.font}
          onChange={(e) => updateStyle({ font: e.target.value })}
        >
          {MOHEN_FONTS.map((f) => (
            <option key={f}>{f}</option>
          ))}
        </select>
      </label>
      <div className="mohen-style-grid">
        <label>
          字号
          <MohenCaptionNumberInput
            label="字幕字号"
            min={12}
            max={240}
            step={1}
            value={style.size}
            onCommit={(value) => updateStyle({ size: value })}
          />
        </label>
        <label>
          字距
          <MohenCaptionNumberInput
            label="字幕字距"
            min={-10}
            max={40}
            step={1}
            value={style.letter}
            onCommit={(value) => updateStyle({ letter: value })}
          />
        </label>
        <label>
          行距
          <MohenCaptionNumberInput
            label="字幕行距"
            min={0.7}
            max={3}
            step={0.05}
            value={style.line}
            onCommit={(value) => updateStyle({ line: value })}
          />
        </label>
      </div>
      <div className="mohen-styles-actions">
        {(
          [
            ["bold", "B"],
            ["italic", "I"],
            ["underline", "U"],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            aria-label={k === "bold" ? "加粗" : k === "italic" ? "斜体" : "下划线"}
            aria-pressed={style[k]}
            onClick={() => updateStyle({ [k]: !style[k] })}
          >
            {label}
          </button>
        ))}
        {(["left", "center", "right"] as const).map((align, i) => (
          <button
            key={align}
            aria-pressed={style.align === align}
            onClick={() => updateStyle({ align })}
          >
            {["左", "中", "右"][i]}
          </button>
        ))}
      </div>
      <div className="mohen-style-grid">
        <label>
          文字
          <input
            aria-label="字幕颜色"
            type="color"
            value={style.color}
            onChange={(e) => updateStyle({ color: e.target.value })}
          />
        </label>
        <label>
          重点
          <input
            aria-label="重点颜色"
            type="color"
            value={style.emphasis}
            onChange={(e) => updateStyle({ emphasis: e.target.value })}
          />
        </label>
        <label>
          描边
          <input
            aria-label="描边颜色"
            type="color"
            value={style.strokeColor}
            onChange={(e) => updateStyle({ strokeColor: e.target.value })}
          />
        </label>
      </div>
      <div className="mohen-style-grid">
        <label>
          描边
          <MohenCaptionNumberInput
            label="描边宽度"
            min={0}
            max={12}
            step={1}
            value={style.stroke}
            onCommit={(value) => updateStyle({ stroke: value })}
          />
        </label>
        <label className="mohen-switch">
          <input
            type="checkbox"
            checked={style.shadow}
            onChange={(e) => updateStyle({ shadow: e.target.checked })}
          />{" "}
          阴影
        </label>
        <label className="mohen-switch">
          <input
            type="checkbox"
            checked={style.background}
            onChange={(e) => updateStyle({ background: e.target.checked })}
          />{" "}
          背景
        </label>
      </div>
      <div className="mohen-caption-presets">
        <b>我的文字预设</b>
        <div className="mohen-caption-tools">
          <input
            aria-label="预设名称"
            placeholder="命名当前样式"
            value={presetName}
            onChange={(e) => setPresetName(e.target.value)}
          />
          <button disabled={!presetName.trim()} onClick={savePreset}>
            保存预设
          </button>
        </div>
        {!presets.length ? (
          <small>调整满意后保存自己的样式。</small>
        ) : (
          presets.map((p) => (
            <div className="mohen-preset-row" key={p.name}>
              <button onClick={() => updateStyle(p.style)}>
                <span
                  style={{
                    fontFamily: p.style.font,
                    color: p.style.color,
                    background: "var(--mohen-palette-preset-swatch)",
                    fontWeight: p.style.bold ? 700 : 400,
                  }}
                >
                  Aa
                </span>{" "}
                {p.name}
              </button>
              <button aria-label={"删除预设 " + p.name} onClick={() => deletePreset(p.name)}>
                ×
              </button>
            </div>
          ))
        )}
      </div>
    </section>
  );
}
