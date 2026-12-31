import { isStudioShell } from "./policy.mjs";

/** Native edit roles preserve the focused input selection, IME and undo stack.
 * Only show the menu for actual editable controls in the trusted main frame;
 * never expose clipboard access to rendered project frames. */
export function textContextMenuTemplate(contents, params) {
  if (
    !params.isEditable ||
    !params.frame ||
    params.frame !== contents.mainFrame ||
    !isStudioShell(params.frame.url) ||
    params.formControlType === "input-password"
  )
    return null;
  const flags = params.editFlags;
  return [
    { role: "undo", label: "撤销", enabled: flags.canUndo },
    { role: "redo", label: "重做", enabled: flags.canRedo },
    { type: "separator" },
    { role: "cut", label: "剪切", enabled: flags.canCut },
    { role: "copy", label: "复制", enabled: flags.canCopy },
    { role: "paste", label: "粘贴", enabled: flags.canPaste },
    { role: "delete", label: "删除", enabled: flags.canDelete },
    { type: "separator" },
    { role: "selectAll", label: "全选", enabled: flags.canSelectAll },
  ];
}
