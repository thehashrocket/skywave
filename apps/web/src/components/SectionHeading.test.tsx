// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SectionBody, SectionHeading } from "./SectionHeading";

afterEach(cleanup);

describe("SectionHeading", () => {
  // Value: protects=without a fold the heading renders as the plain h2 it was, so sections used outside the page (and their tests) are unchanged; fails_when=a stray button appears or the id is lost; why_new=collapsible sections; seam=none; no_claim=none
  it("is a plain heading without a fold", () => {
    render(<SectionHeading section="presets">Saved frequencies</SectionHeading>);
    expect(screen.getByRole("heading", { level: 2, name: "Saved frequencies" }).id).toBe("presets-heading");
    expect(screen.queryByRole("button")).toBeNull();
  });

  // Value: protects=the folding heading stays an h2 (screen readers jump to it, share links scroll to it) holding a button that says expanded or not, names the body it controls, and toggles; while folded a muted summary follows, hidden from screen readers; fails_when=the heading role is lost, aria-expanded or aria-controls are wrong, the summary shows while open, or a click doesn't toggle; why_new=collapsible sections (owner: muted summary while folded); seam=onToggle; no_claim=visual look
  it("folds through a button inside the h2 and shows a summary only while folded", () => {
    const onToggle = vi.fn();
    const { rerender } = render(
      <SectionHeading section="presets" fold={{ folded: false, onToggle }} tail="12 saved">
        Saved frequencies
      </SectionHeading>,
    );
    const button = screen.getByRole("button", { name: "Saved frequencies" });
    expect(button.closest("h2")?.id).toBe("presets-heading");
    expect(button.getAttribute("aria-expanded")).toBe("true");
    expect(button.getAttribute("aria-controls")).toBe("presets-body");
    expect(screen.queryByText(/12 saved/)).toBeNull();
    fireEvent.click(button);
    expect(onToggle).toHaveBeenCalledTimes(1);

    rerender(
      <SectionHeading section="presets" fold={{ folded: true, onToggle }} tail="12 saved">
        Saved frequencies
      </SectionHeading>,
    );
    expect(button.getAttribute("aria-expanded")).toBe("false");
    const tail = screen.getByText(/12 saved/);
    expect(tail.getAttribute("aria-hidden")).toBe("true");
    expect(screen.getByRole("heading", { level: 2 }).textContent).toContain("Saved frequencies");
  });
});

describe("SectionBody", () => {
  // Value: protects=an ordinary section body folds with the hidden attribute, as before; fails_when=keepSize becomes the default and every section keeps its height; why_new=keepSize variant (D32); seam=none; no_claim=CSS
  it("hides an ordinary body", () => {
    const { container } = render(
      <SectionBody section="presets" fold={{ folded: true, onToggle: () => {} }}>
        <p>inside</p>
      </SectionBody>,
    );
    const body = container.querySelector("#presets-body")!;
    expect(body.hasAttribute("hidden")).toBe(true);
    expect(body.className).toBe("");
  });

  // Value: protects=the World map body folds by collapsing (class + inert, never hidden/display:none), so a loaded MapLibre map keeps its size, and unfolding restores it with the same children still mounted; fails_when=the map body uses hidden, isn't inert while folded (focus can enter it), or remounts its contents; why_new=map fold (eng re-review D32); seam=none; no_claim=the .section-body-collapsed CSS itself or MapLibre resize (browser)
  it("collapses a keepSize body instead of hiding it, keeping its children mounted", () => {
    const fold = (folded: boolean) => ({ folded, onToggle: () => {} });
    const { container, rerender } = render(
      <SectionBody section="map" fold={fold(true)} keepSize>
        <input aria-label="probe" defaultValue="kept" />
      </SectionBody>,
    );
    const body = container.querySelector("#map-body")!;
    expect(body.hasAttribute("hidden")).toBe(false);
    expect(body.className).toBe("section-body-collapsed");
    expect(body.hasAttribute("inert")).toBe(true);
    const input = container.querySelector("input")!;
    input.value = "typed";
    rerender(
      <SectionBody section="map" fold={fold(false)} keepSize>
        <input aria-label="probe" defaultValue="kept" />
      </SectionBody>,
    );
    expect(body.className).toBe("");
    expect(body.hasAttribute("inert")).toBe(false);
    expect(container.querySelector("input")).toBe(input);
    expect(input.value).toBe("typed");
  });
});
