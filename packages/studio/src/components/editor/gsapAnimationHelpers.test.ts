import { describe, expect, it } from "vitest";
import { SUPPORTED_PROPS } from "@hyperframes/parsers/gsap-constants";
import { buildTweenSummary } from "./gsapAnimationHelpers";
import { PROP_LABELS } from "./gsapAnimationConstants";
import type { GsapAnimation } from "@hyperframes/parsers/gsap-parser";

function anim(overrides: Partial<GsapAnimation>): GsapAnimation {
  return {
    id: "a1",
    method: "to",
    targetSelector: "#box",
    properties: {},
    position: 0,
    duration: 1,
    ease: "power2.out",
    ...overrides,
  } as GsapAnimation;
}

describe("buildTweenSummary", () => {
  it("describes a to tween", () => {
    const s = buildTweenSummary(anim({ properties: { opacity: 1, x: 100 } }));
    expect(s).toContain("#box");
    expect(s).toContain("不透明度");
    expect(s).toContain("x 轴移动");
  });

  it("describes 3D transform tweens with labels and units", () => {
    const s = buildTweenSummary(
      anim({
        properties: {
          z: 120,
          rotationX: 45,
          rotationY: -30,
          rotationZ: 90,
          perspective: 800,
          transformOrigin: "50% 50%",
        },
      }),
    );
    expect(s).toContain("z 轴移动：120px");
    expect(s).toContain("绕 x 轴旋转：45°");
    expect(s).toContain("绕 y 轴旋转：-30°");
    expect(s).toContain("绕 z 轴旋转：90°");
    expect(s).toContain("透视：800px");
    expect(s).toContain("变换原点：50% 50%");
  });

  it("describes a from tween", () => {
    const s = buildTweenSummary(anim({ method: "from", properties: { opacity: 0 } }));
    expect(s).toContain("入场");
    expect(s).toContain("不透明度");
  });

  it("describes a keyframed tween by its keyframes and the segment ease it plays", () => {
    const keyframes = {
      easeEach: "power3.out",
      keyframes: [
        { percentage: 0, properties: { x: 0 } },
        { percentage: 50, properties: { x: 300, opacity: 0.5 } },
        { percentage: 100, properties: { x: 600 } },
      ],
    };
    expect(buildTweenSummary(anim({ ease: undefined, keyframes } as Partial<GsapAnimation>))).toBe(
      "从 0s 开始，时长 1s，将 #box 的 x 轴移动、不透明度 经过 3 个关键帧 进行动画，每段缓动为 power3.out。",
    );
  });

  it("names a keyframed tween's run ease and mixed segment eases", () => {
    const keyframes = {
      keyframes: [
        { percentage: 0, properties: { x: 0 } },
        { percentage: 50, properties: { x: 300 }, ease: "expo.in" },
        { percentage: 100, properties: { x: 600 } },
      ],
    };
    expect(
      buildTweenSummary(anim({ ease: "sine.inOut", keyframes } as Partial<GsapAnimation>)),
    ).toBe(
      "从 0s 开始，时长 1s，将 #box 的 x 轴移动 经过 3 个关键帧 进行动画，逐关键帧缓动，整体缓动为 sine.inOut。",
    );
  });

  it("describes a set tween", () => {
    const s = buildTweenSummary(anim({ method: "set", properties: { opacity: 0 } }));
    expect(s).toMatch(/^在 0s 立即设置/);
    expect(s).toContain("不透明度");
  });

  it("describes a fromTo tween with both from and to sections", () => {
    const s = buildTweenSummary(
      anim({
        method: "fromTo",
        fromProperties: { opacity: 0, x: -50 },
        properties: { opacity: 1, x: 0 },
        position: 0.5,
        duration: 1.5,
        ease: "expo.out",
      }),
    );
    expect(s).toContain("动画至");
    expect(s).toContain("[不透明度：0%");
    expect(s).toContain("x 轴移动：-50px");
    expect(s).toContain("不透明度：100%");
    expect(s).toContain("expo.out");
  });

  it("handles fromTo with empty fromProperties", () => {
    const s = buildTweenSummary(
      anim({ method: "fromTo", fromProperties: {}, properties: { scale: 2 } }),
    );
    expect(s).toContain("从 [无]");
  });

  it("handles no properties", () => {
    const s = buildTweenSummary(anim({ properties: {} }));
    expect(s).toContain("暂无属性");
  });
});

describe("PROP_LABELS", () => {
  it("provides labels for every inspector-supported GSAP property", () => {
    expect(SUPPORTED_PROPS.filter((prop) => !PROP_LABELS[prop])).toEqual([]);
  });
});
