/** Reveal a newly opened inspector group without scrolling the surrounding workbench.
 * Element.scrollIntoView also scrolls overflow-hidden ancestors, including Dock's
 * clipped workbench, which can displace every panel and the timeline together.
 */
export function revealFlatInspectorGroup(body: HTMLElement | null): void {
  const opened = body?.querySelector<HTMLElement>('[data-flat-group-open="true"]');
  if (!body || !opened) return;
  const offset = opened.getBoundingClientRect().top - body.getBoundingClientRect().top;
  const target = body.scrollTop + offset - body.clientTop;
  const max = Math.max(0, body.scrollHeight - body.clientHeight);
  body.scrollTop = Math.max(0, Math.min(max, target));
}
