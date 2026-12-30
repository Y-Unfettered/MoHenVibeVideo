import { editabilityForProvenance, type GsapAnimation } from "@hyperframes/core/gsap-parser";

export type GsapEditBlockReason =
  | "no-selector"
  | "unroll-required"
  | "source-uneditable"
  | "keyframes-uneditable"
  | "mixed-files";

/**
 * Which of the nine situations produced a block. The user-facing `reason` stays
 * coarse — three messages — but "source-uneditable" alone covers nine distinct
 * causes, and `edit_blocked` telemetry could not tell them apart. That matters
 * because the copy ("This animation is computed at runtime") is only literally
 * true for `provenance-runtime-dynamic`; the others are parser or source-match
 * limits, where the animation may well be plain authored source.
 *
 * Telemetry, plus the sharper message a few details get (GSAP_EDIT_DETAIL_COPY).
 */
export type GsapEditBlockDetail =
  | "provenance-runtime-dynamic"
  | "unresolved-keyframes"
  | "unresolved-selector"
  | "geometry-unresolved-source"
  | "live-position-no-source-tween"
  | "no-position-tween"
  | "live-rotation-no-source-tween"
  | "live-resize-no-source-tween"
  | "zero-duration-tween"
  | "frame-tweens-unreadable"
  | PlayheadEditRefusal;

/** Why an edit at the playhead could not be written as keyframes of the file's tween. */
export type PlayheadEditRefusal =
  | "eased-keyframes"
  | "simple-array-keyframes"
  | "array-step-delay"
  | "array-step-callback"
  | "array-step-config"
  | "array-step-computed"
  | "array-step-relative"
  | "array-step-random"
  | "unknown-ease"
  | "implicit-end-unknown"
  | "not-a-tween"
  | "no-timing"
  | "shared-tween";

export type GsapEditOutcome =
  | {
      status: "persisted";
      /**
       * Whether this edit already accounted for where the gesture left the
       * element, so the caller must not persist the drag offset on top.
       *
       * The scale route needs it: a committed scale renders around the element
       * centre rather than the dragged corner, so it measures the difference
       * and writes the position itself. Every other route moves nothing the
       * caller has not already been told about, and the caller owns the offset.
       *
       * It has to be reported rather than inferred. The caller used to guess
       * from "does this element have a scale-group tween", which is true for an
       * element whose scale is an instant hold — but that resize commits
       * width/height, not scale, so the guess withheld an offset nobody wrote
       * and the element snapped back to its authored position on every drag.
       */
      ownsDragOffset?: boolean;
      savedAsScale?: true;
    }
  | { status: "blocked"; reason: GsapEditBlockReason; detail?: GsapEditBlockDetail }
  | { status: "element-offset" }
  | { status: "element-size" };

export const GSAP_EDIT_BLOCK_COPY: Record<GsapEditBlockReason, string> = {
  "no-selector": "Studio 保存编辑前，此图层需要一个稳定的选择器。",
  "unroll-required": "此动效来自辅助函数或循环。请选择“展开”以显式编辑它。",
  "source-uneditable": "此动画在运行时计算。请在代码标签页中编辑该动画。",
  "keyframes-uneditable": "Studio 无法将此编辑加入该动画的关键帧。请在代码标签页中编辑该动画。",
  "mixed-files": "这些图层的动画位于不同文件中。请分别移动每个文件中的图层。",
};

const STEP_LIST = "此动画的关键帧中有一个步骤";
const IN_CODE = "请在代码标签页中编辑它们。";
/** A refusal a person can act on more precisely than its reason's message: what blocks it, then what to do. */
const GSAP_EDIT_DETAIL_COPY: Partial<Record<GsapEditBlockDetail, string>> = {
  "array-step-delay": `${STEP_LIST}带有独立的延迟，Studio 编辑时无法保留它。${IN_CODE}`,
  "array-step-callback": `${STEP_LIST}会在播放时运行代码（如 onComplete），编辑会使它再次运行。${IN_CODE}`,
  "array-step-config": `${STEP_LIST}带有独立的补间设置（如 repeat 或 stagger），Studio 编辑时无法保留它。${IN_CODE}`,
  "array-step-computed": `${STEP_LIST}的值来自代码，Studio 编辑时无法保留它。${IN_CODE}`,
  "array-step-relative": `${STEP_LIST}带有相对值（如 "+=40"），编辑会使它再次生效。${IN_CODE}`,
  "array-step-random": `${STEP_LIST}带有 random() 值，编辑会使它重新随机。${IN_CODE}`,
  "frame-tweens-unreadable":
    "此预览无法读取该图层的动画，因此 Studio 无法保存此次移动。请在代码标签页中移动它。",
};

export function gsapEditBlockMessage(
  reason: GsapEditBlockReason,
  detail?: GsapEditBlockDetail,
): string {
  return (detail && GSAP_EDIT_DETAIL_COPY[detail]) ?? GSAP_EDIT_BLOCK_COPY[reason];
}

export class GsapEditBlockedError extends Error {
  constructor(
    readonly reason: GsapEditBlockReason,
    readonly detail?: GsapEditBlockDetail,
  ) {
    super(gsapEditBlockMessage(reason, detail));
    this.name = "GsapEditBlockedError";
  }
}

export function assertGsapEditPersisted(outcome: GsapEditOutcome): void {
  if (outcome.status === "blocked") throw new GsapEditBlockedError(outcome.reason, outcome.detail);
}

/** A move only a shared tween positions is saved on the element itself; a blocked one throws. */
export async function saveMove(outcome: GsapEditOutcome, saveOnElement: () => Promise<void>) {
  if (outcome.status === "element-offset") return saveOnElement();
  assertGsapEditPersisted(outcome);
}

function assertGsapAnimationDirectlyEditable(animation: GsapAnimation): void {
  const editability = editabilityForProvenance(animation.provenance);
  if (editability === "unroll") throw new GsapEditBlockedError("unroll-required");
  // Same message for all three, but they are different problems: only the first
  // is genuinely a runtime-computed value.
  if (editability === "source") {
    throw new GsapEditBlockedError("source-uneditable", "provenance-runtime-dynamic");
  }
  if (animation.hasUnresolvedKeyframes) {
    throw new GsapEditBlockedError("source-uneditable", "unresolved-keyframes");
  }
  if (animation.hasUnresolvedSelector) {
    throw new GsapEditBlockedError("source-uneditable", "unresolved-selector");
  }
}

export function isGsapEditBlockedError(error: unknown): error is GsapEditBlockedError {
  return error instanceof GsapEditBlockedError;
}

export function animationWritesAnyProperty(
  animation: GsapAnimation,
  properties: ReadonlySet<string>,
): boolean {
  return (
    Object.keys(animation.properties ?? {}).some((property) => properties.has(property)) ||
    Object.keys(animation.fromProperties ?? {}).some((property) => properties.has(property)) ||
    !!animation.keyframes?.keyframes.some((keyframe) =>
      Object.keys(keyframe.properties).some((property) => properties.has(property)),
    )
  );
}

/** Fail-closed ownership check shared by drag, resize, rotate, and inspector edits. */
export function directEditOutcomeForProperties(
  animations: GsapAnimation[],
  properties: ReadonlySet<string>,
): GsapEditOutcome {
  try {
    for (const animation of animations) {
      if (animationWritesAnyProperty(animation, properties)) {
        assertGsapAnimationDirectlyEditable(animation);
      }
    }
    return { status: "persisted" };
  } catch (error) {
    if (isGsapEditBlockedError(error))
      return { status: "blocked", reason: error.reason, detail: error.detail };
    throw error;
  }
}
