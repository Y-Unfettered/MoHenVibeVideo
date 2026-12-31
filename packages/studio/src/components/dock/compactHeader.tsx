import { createContext, useContext, type ReactNode } from "react";
import { createPortal } from "react-dom";

export type CompactPanel = "preview" | "timeline";
type HeaderSlots = Partial<Record<CompactPanel, HTMLElement>>;

export const CompactHeaderContext = createContext<{
  enabled: boolean;
  slots: HeaderSlots;
  register: (id: CompactPanel, element: HTMLElement | null) => void;
} | null>(null);

export function useCompactHeader() {
  return useContext(CompactHeaderContext);
}

/** Keep the real panel content and its hooks in their original React tree.
 * Only move the toolbar DOM to the matching singleton Dockview header. Mixed
 * groups and native hosts use the ordinary in-panel toolbar. */
export function CompactHeaderContent({ id, children }: { id: CompactPanel; children: ReactNode }) {
  const header = useCompactHeader();
  const target = header?.enabled ? header.slots[id] : undefined;
  return target ? createPortal(children, target) : children;
}
