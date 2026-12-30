import { saveProjectFilesWithHistory } from "../utils/studioFileHistory";
import {
  keepKnownColorGradingValues,
  patchMediaColorGradingInHtml,
} from "./editor/colorGradingScopePatch";
import { hasRelativeLutSource } from "./studioMediaJobs";

export type ColorGradingScope = "source-file" | "project";
export type ColorGradingScopeResult = { changedFiles: number; changedElements: number };

type ProjectFileReader = (path: string) => Promise<string>;
type ProjectFileWriter = (path: string, content: string) => Promise<void>;
type ShowToast = (message: string, tone?: "error" | "info") => void;
type RecordEdit = (entry: {
  label: string;
  files: Record<string, { before: string; after: string }>;
}) => Promise<void>;

export const EMPTY_COLOR_GRADING_SCOPE_RESULT: ColorGradingScopeResult = {
  changedFiles: 0,
  changedElements: 0,
};

interface ApplyColorGradingScopeOptions {
  scope: ColorGradingScope;
  value: string | null;
  selectedSourceFile: string;
  compositionPaths: string[];
  projectId: string;
  waitForPendingDomEditSaves: () => Promise<void>;
  readProjectFile: ProjectFileReader;
  writeProjectFile: ProjectFileWriter;
  recordEdit: RecordEdit;
  reloadPreview: () => void;
  showToast: ShowToast;
}

function colorGradingScopePaths(
  scope: ColorGradingScope,
  selectedSourceFile: string,
  compositionPaths: string[],
): string[] {
  return scope === "source-file" ? [selectedSourceFile] : compositionPaths;
}

// fallow-ignore-next-line complexity
export async function applyColorGradingScopeUpdate({
  scope,
  value,
  selectedSourceFile,
  compositionPaths,
  projectId,
  waitForPendingDomEditSaves,
  readProjectFile,
  writeProjectFile,
  recordEdit,
  reloadPreview,
  showToast,
}: ApplyColorGradingScopeOptions): Promise<ColorGradingScopeResult> {
  await waitForPendingDomEditSaves();
  const copied = value ? keepKnownColorGradingValues(value) : null;
  if (value && copied === null) {
    showToast("无法读取该调色，未应用任何更改。", "error");
    return EMPTY_COLOR_GRADING_SCOPE_RESULT;
  }
  if (scope === "project" && hasRelativeLutSource(copied)) {
    showToast(
      "项目级调色无法复制相对 LUT 路径。请应用到此文件，或使用 URL/data LUT。",
      "error",
    );
    return EMPTY_COLOR_GRADING_SCOPE_RESULT;
  }

  let changedElements = 0;
  const patchGrading = (before: string) => {
    const result = patchMediaColorGradingInHtml(before, copied);
    changedElements += result.count;
    return result.html;
  };
  const paths = colorGradingScopePaths(scope, selectedSourceFile, compositionPaths);
  const changedPaths = await saveProjectFilesWithHistory({
    projectId,
    label: copied ? "应用调色" : "清除调色",
    files: Object.fromEntries(paths.map((path) => [path, patchGrading])),
    readFile: readProjectFile,
    writeFile: writeProjectFile,
    recordEdit,
  });
  if (changedPaths.length === 0) {
    showToast("调色未更改", "info");
    return EMPTY_COLOR_GRADING_SCOPE_RESULT;
  }
  reloadPreview();
  showToast(
    `${copied ? "已应用调色到" : "已清除调色："} ${changedElements} 个媒体项`,
    "info",
  );
  return { changedFiles: changedPaths.length, changedElements };
}
