import { createContext, useContext } from "react";

// Private composition of the editor chrome. These slots move only controls;
// the preview iframe, overlay providers and native geometry remain in place.
export const MohenPreviewPresentation = createContext<{
  auxiliaryTarget: HTMLDivElement | null;
  zoomTarget: HTMLDivElement | null;
} | null>(null);

export function useMohenPreviewPresentation() {
  return useContext(MohenPreviewPresentation);
}
