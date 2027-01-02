import { describe, expect, it } from "vitest";
import {
  emptyProductionChecklist,
  parseProductionChecklist,
  productionStages,
  serializeProductionChecklist,
} from "./mohenProductionChecklistModel";
describe("manual production review", () => {
  it("starts with no fabricated completion", () => {
    expect(emptyProductionChecklist().checked).toEqual([]);
    expect(productionStages).toHaveLength(5);
    expect(new Set(productionStages.flatMap((stage) => stage.items.map(([id]) => id))).size).toBe(
      15,
    );
  });
  it("round trips confirmed gates and user evidence notes", () => {
    const checklist = {
      version: 1 as const,
      checked: ["soundoff" as const, "range" as const],
      notes: "00:12 重新检查，视频预览正常",
    };
    expect(parseProductionChecklist(serializeProductionChecklist(checklist))).toEqual(checklist);
  });
  it.each([
    "",
    "{}",
    '{"version":2,"checked":[],"notes":""}',
    '{"version":1,"checked":["fake"],"notes":""}',
    '{"version":1,"checked":["script","script"],"notes":""}',
    '{"version":1,"checked":[],"notes":"","automaticPass":true}',
    '{"version":1,"checked":[],"notes":123}',
  ])("does not invent results from invalid data", (raw) =>
    expect(parseProductionChecklist(raw)).toBeNull(),
  );
});
