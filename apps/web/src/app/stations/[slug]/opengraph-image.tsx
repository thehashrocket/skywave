import { ImageResponse } from "next/og";
import { stationPage } from "@/server/station-pages";

// The card a shared broadcaster link shows (#129): the station's name in the
// signal pages' card look (#103).
export const alt = "A shortwave broadcaster on skywave";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";
// From the server's schedule on request, like the page.
export const dynamic = "force-dynamic";

export default async function StationImage({ params }: { params: Promise<{ slug: string }> }) {
  const page = await stationPage((await params).slug);
  // Only a page this season's schedule lists gets a card; anything else is a 404, not an image.
  if (page.kind !== "live") return new Response(null, { status: 404 });
  return new ImageResponse(
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        padding: "64px 72px",
        background: "#0b1e24",
        color: "#e6eee8",
      }}
    >
      <div style={{ display: "flex", fontSize: 40, fontWeight: 700, color: "#f2c55c" }}>skywave</div>
      <div style={{ display: "flex", flexDirection: "column" }}>
        <div style={{ fontSize: page.group.name.length > 18 ? 84 : 120, fontWeight: 700, color: "#d4e6d8", letterSpacing: -2 }}>
          {page.group.name}
        </div>
        <div style={{ fontSize: 48, marginTop: 8, color: "#9db8b0" }}>Shortwave frequencies and schedule</div>
      </div>
      <div style={{ display: "flex", fontSize: 36, color: "#d4e6d8" }}>
        Listen live through receivers around the world
      </div>
    </div>,
    size,
  );
}
