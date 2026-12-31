import { useMemo, type ComponentProps } from "react";
import { StudioLeftPanels } from "../components/StudioLeftPanels";
import { StudioRightPanels } from "../components/StudioRightPanels";
import { useStableHandlers } from "./useStableHandlers";

/** Both side panels as one element that changes only when a panel's data does, never for a new handler. */
export function useStudioSidePanels(
  left: ComponentProps<typeof StudioLeftPanels>,
  right: ComponentProps<typeof StudioRightPanels>,
  projectId: string | null,
) {
  // Adoption callbacks deliberately carry the initiating project/composition
  // epoch. Wrapping them would redirect an in-flight adoption to later props.
  const { onRefreshAssets, onAddAdoptedAssetAtTime, ...ordinaryLeft } = left;
  const stableLeft = useStableHandlers(ordinaryLeft, projectId);
  const stableRight = useStableHandlers(right, projectId);
  return useMemo(
    () => (
      <>
        <StudioLeftPanels
          {...stableLeft}
          onRefreshAssets={onRefreshAssets}
          onAddAdoptedAssetAtTime={onAddAdoptedAssetAtTime}
        />
        <StudioRightPanels {...stableRight} />
      </>
    ),
    [stableLeft, stableRight, onRefreshAssets, onAddAdoptedAssetAtTime],
  );
}
