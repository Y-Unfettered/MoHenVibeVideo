/** Portable segment definitions, not a render ledger. A migrated project must
 * never reuse a server-specific job ID or claim a previous artifact is current.
 * Independent of the UI's transient segment/render state. */
export interface SegmentDefinition {
  id: string;
  name: string;
  start: number;
  end: number;
  source: "sub-composition" | "selection" | "range";
  clipId?: string;
  compositionSrc?: string;
}
export interface SegmentProjectMetadata {
  version: 1;
  segments: SegmentDefinition[];
  activeSegmentId: string | null;
}
const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const usableText = (value: unknown): value is string =>
  typeof value === "string" && value.trim().length > 0 && !/[\p{Cc}]/u.test(value);
function relativeComposition(value: unknown): value is string {
  return (
    usableText(value) &&
    !/[\\:]/.test(value) &&
    value.split("/").every((part) => part && part !== "." && part !== "..")
  );
}
export function emptySegmentProjectMetadata(): SegmentProjectMetadata {
  return { version: 1, segments: [], activeSegmentId: null };
}
function definition(value: unknown): SegmentDefinition | null {
  if (!object(value)) return null;
  const { id, name, start, end, source, clipId, compositionSrc } = value;
  if (
    !usableText(id) ||
    !usableText(name) ||
    typeof start !== "number" ||
    !Number.isFinite(start) ||
    start < 0 ||
    typeof end !== "number" ||
    !Number.isFinite(end) ||
    end <= start ||
    (source !== "sub-composition" && source !== "selection" && source !== "range") ||
    (clipId !== undefined && !usableText(clipId)) ||
    (compositionSrc !== undefined && !relativeComposition(compositionSrc))
  )
    return null;
  return {
    id,
    name,
    start,
    end,
    source,
    ...(clipId === undefined ? {} : { clipId }),
    ...(compositionSrc === undefined ? {} : { compositionSrc }),
  };
}
/** Reject corrupt definitions, never silently overwrite their original file. */
export function parseSegmentProjectMetadata(raw: string): SegmentProjectMetadata | null {
  try {
    const value: unknown = JSON.parse(raw);
    if (!object(value) || value.version !== 1 || !Array.isArray(value.segments)) return null;
    const segments: SegmentDefinition[] = [];
    const ids = new Set<string>();
    for (const item of value.segments) {
      const parsed = definition(item);
      if (!parsed || ids.has(parsed.id)) return null;
      ids.add(parsed.id);
      segments.push(parsed);
    }
    if (
      value.activeSegmentId !== null &&
      (!usableText(value.activeSegmentId) || !ids.has(value.activeSegmentId))
    )
      return null;
    return { version: 1, segments, activeSegmentId: value.activeSegmentId };
  } catch {
    return null;
  }
}
/** Explicit field projection strips transient status, progress, server job IDs and errors. */
export function serializeSegmentProjectMetadata(input: {
  segments: readonly SegmentDefinition[];
  activeSegmentId: string | null;
}): string {
  const raw = JSON.stringify({
    version: 1,
    segments: input.segments,
    activeSegmentId: input.activeSegmentId,
  });
  const clean = parseSegmentProjectMetadata(raw);
  if (!clean) throw new Error("Invalid segment definitions; project metadata not modified");
  return JSON.stringify(clean, null, 2) + "\n";
}
