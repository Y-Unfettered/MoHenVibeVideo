/** Human review gates, not automatically inferred video quality or a restriction
 * on editing. A check marks a user's review, never an Agent's claim. */
export const productionStages = [
  {
    title: "稿件与配音",
    items: [
      ["script", "稿件已定稿，口播意图明确"],
      ["voice", "配音与实际时长已核对"],
      ["captions", "字幕、停顿及分段已检查"],
    ],
  },
  {
    title: "导演与分镜",
    items: [
      ["story", "有镜头任务、视觉主次与叙事关联"],
      ["materials", "素材已选定，真实来源与授权明确"],
      ["motion", "镜头运动、转场与关键视觉节奏已设计"],
    ],
  },
  {
    title: "全篇简样",
    items: [
      ["rough", "全片主时间线完整，子合成衔接正确"],
      ["soundoff", "静音观看仍能理解核心内容"],
      ["timing", "主要画面和配音时间码一致"],
    ],
  },
  {
    title: "分段精修",
    items: [
      ["detail", "各段画面重点、比例、拟真交互已检查"],
      ["range", "分段检查与渲染结果已复核"],
      ["continuity", "跨段镜头连续性与音轨已核对"],
    ],
  },
  {
    title: "成片验收",
    items: [
      ["native", "当前版本的原生 lint / check 已通过"],
      ["watch", "完整成片已实际观看、听检"],
      ["export", "最终 MP4 已导出并验证"],
    ],
  },
] as const;
export type ProductionItemId = (typeof productionStages)[number]["items"][number][0];
export type ProductionChecklist = {
  version: 1;
  checked: ProductionItemId[];
  notes: string;
};
const known = new Set<string>(productionStages.flatMap((stage) => stage.items.map(([id]) => id)));
export const emptyProductionChecklist = (): ProductionChecklist => ({
  version: 1,
  checked: [],
  notes: "",
});
export function parseProductionChecklist(raw: string): ProductionChecklist | null {
  try {
    const value = JSON.parse(raw) as ProductionChecklist;
    if (
      !value ||
      typeof value !== "object" ||
      Object.keys(value).some((key) => !["version", "checked", "notes"].includes(key)) ||
      value.version !== 1 ||
      !Array.isArray(value.checked) ||
      value.checked.some((id) => typeof id !== "string" || !known.has(id)) ||
      new Set(value.checked).size !== value.checked.length ||
      typeof value.notes !== "string" ||
      value.notes.length > 4000
    )
      return null;
    return { version: 1, checked: [...value.checked], notes: value.notes };
  } catch {
    return null;
  }
}
export const serializeProductionChecklist = (state: ProductionChecklist) =>
  JSON.stringify(state, null, 2) + "\n";
