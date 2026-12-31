/**
 * Marks a box that scrolls sideways with the edge(s) it can still scroll to, as
 * data-more ("start", "end", "both", or none), for the CSS that fades them. One
 * pixel of slack, for rounding.
 */
export function markScrollEdges(el: HTMLElement): void {
  const start = el.scrollLeft > 1;
  const end = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
  const more = start && end ? "both" : start ? "start" : end ? "end" : null;
  if (more) el.dataset.more = more;
  else delete el.dataset.more;
}
