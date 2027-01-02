// Reserved project-root editor metadata, never a native composition file.
export const MOHEN_WORKSPACE_FILE = "mohen-workspace.json";
// Separate manual review artifact. This file does not certify native rendering.
export const MOHEN_PRODUCTION_FILE = "mohen-production.json";
export const MOHEN_SEGMENTS_FILE = "mohen-segments.json";
export const isMohenRootMetadata = (path: string) =>
  path === MOHEN_WORKSPACE_FILE || path === MOHEN_PRODUCTION_FILE || path === MOHEN_SEGMENTS_FILE;
