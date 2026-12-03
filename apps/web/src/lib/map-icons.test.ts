import { describe, expect, it } from "vitest";
import { allIcons, ICON_PIXEL_RATIO, iconImage, ICONS, SDF_EDGE, type SdfImage } from "./map-icons";

const alpha = (img: SdfImage, x: number, y: number) => img.data[(y * img.width + x) * 4 + 3]!;
const inside = (img: SdfImage) => {
  let n = 0;
  for (let i = 3; i < img.data.length; i += 4) if (img.data[i]! >= SDF_EDGE) n++;
  return n;
};

describe("map icons", () => {
  // Value: protects=every icon is a square RGBA image MapLibre's addImage accepts, white (the colour comes from icon-color), sized for its CSS size at ICON_PIXEL_RATIO plus padding, with its border fully outside the shape so the halo isn't clipped; fails_when=the buffer length is wrong (addImage throws and the map fails), a colour channel isn't white (tinting goes muddy), or a shape touches the image edge; why_new=SDF icons (D10, DD12); seam=MapLibre addImage(id, image, {sdf: true, pixelRatio}); no_claim=how the icons look on a map (manual browser check)
  it("builds padded white SDF images of the right size", () => {
    for (const [id, img] of allIcons()) {
      expect(img.data.length, id).toBe(img.width * img.height * 4);
      expect(img.width, id).toBe(img.height);
      for (let i = 0; i < img.data.length; i += 4) expect(img.data[i]! + img.data[i + 1]! + img.data[i + 2]!).toBe(765);
      const last = img.width - 1;
      for (let k = 0; k <= last; k++) {
        for (const [x, y] of [[k, 0], [k, last], [0, k], [last, k]] as const) expect(alpha(img, x, y), `${id} edge`).toBeLessThan(SDF_EDGE);
      }
    }
    expect(iconImage(ICONS.radio).width).toBe(18 * ICON_PIXEL_RATIO + 12);
    expect(iconImage(ICONS.diamondSolid).width).toBe(7 * ICON_PIXEL_RATIO + 12);
  });

  // Value: protects=the shapes DD12/DD15 describe: the cabinet's dial is a hole (it reads as a radio, not a block), the solid mast fills more than the outline, which fills more than the dashed one, and the hollow diamond is open in the middle; fails_when=a hole or dash cut is lost, or two precision levels render the same; why_new=DD12, DD15 precision encoding; seam=none; no_claim=legibility at 14px (manual)
  it("draws the shapes the design names", () => {
    const radio = iconImage(ICONS.radio);
    const c = (img: SdfImage) => img.width / 2;
    // The dial hole: left of centre, on the cabinet's mid-line.
    const pad = (radio.width - 18 * ICON_PIXEL_RATIO) / 2;
    const at = (u: number, v: number) => alpha(radio, Math.floor(pad + u * 36), Math.floor(pad + v * 36));
    expect(at(0.34, 0.56)).toBeLessThan(SDF_EDGE);
    expect(at(0.15, 0.56)).toBeGreaterThanOrEqual(SDF_EDGE);

    // Inside the mast, between its legs and clear of the bracing: filled only on the solid mast.
    const between = (img: SdfImage) => alpha(img, Math.floor(pad + 0.5 * 36), Math.floor(pad + 0.68 * 36));
    expect(between(iconImage(ICONS.mastSolid))).toBeGreaterThanOrEqual(SDF_EDGE);
    expect(between(iconImage(ICONS.mastOutline))).toBeLessThan(SDF_EDGE);
    const [outline, dashed] = [ICONS.mastOutline, ICONS.mastDashed].map((id) => inside(iconImage(id)));
    expect(outline).toBeGreaterThan(dashed!);
    expect(dashed).toBeGreaterThan(outline! / 4);

    const hollow = iconImage(ICONS.diamondHollow);
    const full = iconImage(ICONS.diamondSolid);
    expect(alpha(full, c(full), c(full))).toBeGreaterThanOrEqual(SDF_EDGE);
    expect(alpha(hollow, c(hollow), c(hollow))).toBeLessThan(SDF_EDGE);
  });

  // Value: protects=icons come out byte-identical each call, so a test or a re-added image never differs; fails_when=randomness or shared mutable state creeps into rasterising; why_new=SDF icons; seam=none; no_claim=none
  it("is deterministic", () => {
    expect(iconImage(ICONS.mastDashed).data).toEqual(iconImage(ICONS.mastDashed).data);
  });
});
