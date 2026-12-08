import type { ReactNode } from "react";
import type { Fold, SectionId } from "@/lib/section-folds";

/**
 * A foldable main-page section's heading (collapsible sections; since #242 only the
 * World map folds): the h2 stays a heading, so screen readers still jump to it and links
 * still scroll to it (`${section}-heading`), and a button inside it shows or hides the
 * section's body (the disclosure pattern).
 */
export function SectionHeading({ section, fold, children }: { section: SectionId; fold: Fold; children: ReactNode }) {
  return (
    <h2 id={`${section}-heading`}>
      <button
        type="button"
        className="section-toggle"
        aria-expanded={!fold.folded}
        aria-controls={`${section}-body`}
        onClick={fold.onToggle}
      >
        <span className="section-chevron" aria-hidden="true" />
        {children}
      </button>
    </h2>
  );
}

/**
 * The part of a section its heading folds, folded the way the receiver drawer closes
 * (D32): collapsed to no height, invisible and inert instead of `display: none`, so a
 * loaded MapLibre map inside keeps its canvas size and isn't rebuilt on unfold. Still
 * mounted, so its state keeps running.
 */
export function SectionBody({ section, fold, children }: { section: SectionId; fold: Fold; children: ReactNode }) {
  return (
    <div id={`${section}-body`} className={fold.folded ? "section-body-collapsed" : undefined} inert={fold.folded}>
      {children}
    </div>
  );
}
