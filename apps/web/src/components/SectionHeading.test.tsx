// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SectionBody, SectionHeading } from "./SectionHeading";

afterEach(cleanup);

describe("SectionHeading", () => {
  // Value: protects=the folding heading stays an h2 (screen readers jump to it, the World map ↓ link scrolls to it) holding a button that says expanded or not, names the body it controls, and toggles; fails_when=the heading role is lost, aria-expanded or aria-controls are wrong, or a click doesn't toggle; why_new=collapsible sections; seam=onToggle; no_claim=visual look
  it("folds through a button inside the h2", () => {
    const onToggle = vi.fn();
    const { rerender } = render(
      <SectionHeading section="map" fold={{ folded: false, onToggle }}>
        World map
      </SectionHeading>,
    );
    const button = screen.getByRole("button", { name: "World map" });
    expect(button.closest("h2")?.id).toBe("map-heading");
    expect(button.getAttribute("aria-expanded")).toBe("true");
    expect(button.getAttribute("aria-controls")).toBe("map-body");
    fireEvent.click(button);
    expect(onToggle).toHaveBeenCalledTimes(1);

    rerender(
      <SectionHeading section="map" fold={{ folded: true, onToggle }}>
        World map
      </SectionHeading>,
    );
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("World map");
  });
});

describe("SectionBody", () => {
  // Value: protects=the World map body folds by collapsing (class + inert, never hidden/display:none), so a loaded MapLibre map keeps its size, and unfolding restores it with the same children still mounted; fails_when=the map body uses hidden, isn't inert while folded (focus can enter it), or remounts its contents; why_new=map fold (eng re-review D32); seam=none; no_claim=the .section-body-collapsed CSS itself or MapLibre resize (browser)
  it("collapses the body instead of hiding it, keeping its children mounted", () => {
    const fold = (folded: boolean) => ({ folded, onToggle: () => {} });
    const { container, rerender } = render(
      <SectionBody section="map" fold={fold(true)}>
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
      <SectionBody section="map" fold={fold(false)}>
        <input aria-label="probe" defaultValue="kept" />
      </SectionBody>,
    );
    expect(body.className).toBe("");
    expect(body.hasAttribute("inert")).toBe(false);
    expect(container.querySelector("input")).toBe(input);
    expect(input.value).toBe("typed");
  });
});
