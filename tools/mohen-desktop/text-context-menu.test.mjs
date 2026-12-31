import { test } from "node:test";
import assert from "node:assert/strict";
import { textContextMenuTemplate } from "./text-context-menu.mjs";
import { STUDIO_URL } from "./policy.mjs";

const frame = { url: STUDIO_URL };
const contents = { mainFrame: frame };
const params = {
  frame,
  isEditable: true,
  formControlType: "text-area",
  editFlags: {
    canUndo: true,
    canRedo: false,
    canCut: true,
    canCopy: true,
    canPaste: true,
    canDelete: true,
    canSelectAll: true,
  },
};
test("native textarea edit menu has clipboard and selection roles", () => {
  const menu = textContextMenuTemplate(contents, params);
  assert.deepEqual(
    menu.filter((item) => item.role).map((item) => item.role),
    ["undo", "redo", "cut", "copy", "paste", "delete", "selectAll"],
  );
  assert.equal(menu.find((item) => item.role === "paste").enabled, true);
  assert.equal(menu.find((item) => item.role === "redo").enabled, false);
});
test("never creates edit menu in a project frame or password field", () => {
  assert.equal(textContextMenuTemplate(contents, { ...params, frame: { url: STUDIO_URL } }), null);
  assert.equal(textContextMenuTemplate(contents, { ...params, frame: null }), null);
  assert.equal(textContextMenuTemplate(contents, { ...params, isEditable: false }), null);
  assert.equal(
    textContextMenuTemplate(contents, { ...params, formControlType: "input-password" }),
    null,
  );
  const external = { url: "https://example.com" };
  assert.equal(
    textContextMenuTemplate({ mainFrame: external }, { ...params, frame: external }),
    null,
  );
});
