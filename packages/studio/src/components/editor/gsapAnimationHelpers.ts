import type { GsapAnimation } from "@hyperframes/parsers/gsap-parser";
import { EASE_LABELS, PERCENT_PROPS, PROP_LABELS, PROP_UNITS } from "./gsapAnimationConstants";
import { keyframedTweenEases } from "../../utils/gsapKeyframeEases";

function formatPropValue(prop: string, v: number | string): string {
  const unit = PROP_UNITS[prop] ?? "";
  if (PERCENT_PROPS.has(prop)) return `${Math.round(Number(v) * 100)}${unit}`;
  return `${v}${unit}`;
}

const easeLabel = (ease: string) =>
  ease.startsWith("custom(") ? "自定义" : (EASE_LABELS[ease] ?? ease);

export function uniformSegmentEase(animation: GsapAnimation): string | null {
  const eases = keyframedTweenEases(animation);
  const steps = animation.keyframes?.keyframes ?? [];
  const segmentEases = new Set(steps.slice(1).map((kf) => eases.segment(kf)));
  if (segmentEases.size === 0) return eases.segment({});
  return segmentEases.size === 1 ? [...segmentEases][0]! : null;
}

function keyframedTweenSummary(
  animation: GsapAnimation,
  pos: number | string,
  dur: number,
): string {
  const steps = animation.keyframes?.keyframes ?? [];
  const props = [...new Set(steps.flatMap((kf) => Object.keys(kf.properties)))];
  const propText = props.map((p) => (PROP_LABELS[p] ?? p).toLowerCase()).join("、");
  const segmentEase = uniformSegmentEase(animation);
  const segmentText =
    steps.length < 2
      ? ""
      : segmentEase
        ? `，每段缓动为 ${easeLabel(segmentEase)}`
        : "，逐关键帧缓动";
  const run = keyframedTweenEases(animation).run;
  const runText = run && run !== "none" ? `，整体缓动为 ${easeLabel(run)}` : "";
  const count = `${steps.length} 个关键帧`;
  return `从 ${pos}s 开始，时长 ${dur}s，将 ${animation.targetSelector} 的 ${propText || "暂无属性"} 经过 ${count} 进行动画${segmentText}${runText}。`;
}

// fallow-ignore-next-line complexity
export function buildTweenSummary(animation: GsapAnimation): string {
  const easeName = animation.ease ?? "none";
  const ease = EASE_LABELS[easeName] ?? easeName;
  const props = Object.entries(animation.properties);
  const target = animation.targetSelector;
  const dur = animation.duration ?? 0;
  const rawPos = animation.position;
  const pos = typeof rawPos === "number" ? parseFloat(rawPos.toFixed(3)) : rawPos;
  if (animation.keyframes) return keyframedTweenSummary(animation, pos, dur);
  const propDescs = props.map(([p, v]) => {
    const label = (PROP_LABELS[p] ?? p).toLowerCase();
    return `${label}：${formatPropValue(p, v)}`;
  });
  const propText = propDescs.length > 0 ? propDescs.join("，") : "暂无属性";
  if (animation.method === "set") return `在 ${pos}s 立即设置 ${target} 的 ${propText}。`;
  if (animation.method === "from")
    return `从 ${pos}s 开始，时长 ${dur}s，${target} 以 ${propText} 入场，使用 ${ease.toLowerCase()} 曲线。`;
  if (animation.method === "fromTo") {
    const fromProps = Object.entries(animation.fromProperties ?? {});
    const fromDescs = fromProps.map(([p, v]) => {
      const label = (PROP_LABELS[p] ?? p).toLowerCase();
      return `${label}：${formatPropValue(p, v)}`;
    });
    const fromText = fromDescs.length > 0 ? fromDescs.join("，") : "无";
    return `从 ${pos}s 开始，时长 ${dur}s，${target} 从 [${fromText}] 动画至 [${propText}]，使用 ${ease.toLowerCase()} 曲线。`;
  }
  return `从 ${pos}s 开始，时长 ${dur}s，对 ${target} 的 ${propText} 进行动画，使用 ${ease.toLowerCase()} 曲线。`;
}
