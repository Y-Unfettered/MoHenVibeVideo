import type { ReactNode } from "react";
import "./mohen-caption-layout.css";

/** Caption editing and style controls scroll inside their own dock, rather than
 * pushing the add/import actions beneath the neighbouring timeline. */
export function MohenCaptionPanelLayout({
  header,
  children,
  footer,
}: {
  header: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <div className="mohen-caption-panel">
      {header}
      <div className="mohen-caption-scroll">{children}</div>
      {footer ?? null}
    </div>
  );
}
