import { describe, expect, it } from "vitest";
import { buildShareLink, parseShareLink } from "@/lib/share-link";

describe("parseShareLink", () => {
  it("reads frequency, mode and receiver", () => {
    expect(parseShareLink("?f=9580&m=AM&rx=kiwi.example:8074")).toEqual({
      freqKhz: 9580,
      mode: "am",
      receiver: { host: "kiwi.example", port: 8074, secure: false },
    });
  });

  it("defaults the port and reads tls", () => {
    expect(parseShareLink("?rx=Kiwi.Example&tls=1")?.receiver).toEqual({
      host: "kiwi.example",
      port: 8073,
      secure: true,
    });
  });

  it("reads a bracketed IPv6 receiver", () => {
    expect(parseShareLink("?rx=%5B2001%3Adb8%3A%3A1%5D%3A8073")?.receiver).toEqual({
      host: "2001:db8::1",
      port: 8073,
      secure: false,
    });
  });

  it("drops what it can't use", () => {
    // Value: protects=a hand-written rx=https://host (or wss://) is dialed securely on 443, like the same address with tls=1; fails_when=the scheme sets the port to 443 but secure stays false, so the service dials ws:// on 443 and the receiver never connects; why_new=whole-repo review 2026-12-22; seam=none; no_claim=links Copy link writes (they use tls=1), or what the radio service does with it
    expect(parseShareLink("?rx=https%3A%2F%2FKiwi.Example")?.receiver).toEqual({ host: "kiwi.example", port: 443, secure: true });
    expect(parseShareLink("?rx=wss%3A%2F%2Fkiwi.example%3A8443")?.receiver).toEqual({ host: "kiwi.example", port: 8443, secure: true });
    expect(parseShareLink("?rx=http%3A%2F%2Fkiwi.example%3A8073")?.receiver).toEqual({ host: "kiwi.example", port: 8073, secure: false });
    expect(parseShareLink("?f=99999&m=fm&rx=bad%20host")).toBeNull();
    expect(parseShareLink("?f=abc")).toBeNull();
    expect(parseShareLink("?rx=kiwi.example:70000")).toBeNull();
    expect(parseShareLink("")).toBeNull();
  });

  it("rounds to the dial's steps", () => {
    expect(parseShareLink("?f=7200.123")?.freqKhz).toBe(7200.12);
  });
});

describe("buildShareLink", () => {
  it("round-trips through parseShareLink", () => {
    const t = { freqKhz: 7200.5, mode: "lsb" as const, receiver: { host: "2001:db8::1", port: 8073, secure: true } };
    const url = buildShareLink("https://skywave.example/", t);
    expect(parseShareLink(new URL(url).search)).toEqual(t);
  });

  it("leaves the receiver out for Auto", () => {
    expect(buildShareLink("https://skywave.example/", { freqKhz: 9580, mode: "am", receiver: null })).toBe(
      "https://skywave.example/?f=9580&m=am",
    );
  });
});

describe("signal station links (#100)", () => {
  // Value: protects=&sig names a catalog station (case-insensitive) and a link with only sig still counts, while an unknown slug is dropped; fails_when=any string is trusted as a station, or a sig-only link reads as nothing; why_new=#100 share links; seam=signal-stations catalog; no_claim=none
  it("reads a catalog station and drops an unknown one", () => {
    expect(parseShareLink("?f=4625&m=usb&sig=UVB-76")).toEqual({ freqKhz: 4625, mode: "usb", signal: "uvb-76" });
    expect(parseShareLink("?sig=the-pip")).toEqual({ signal: "the-pip" });
    expect(parseShareLink("?sig=not-a-station")).toBeNull();
    expect(parseShareLink("?f=4625&sig=%3Cscript%3E")).toEqual({ freqKhz: 4625 });
  });

  // Value: protects=#129 pick=1 (a station page's Listen) reads only as exactly "1" and only with a frequency to pick for, and a built link carries it back; fails_when=pick=0 or a bare pick offers Pick best, or Listen links lose it; why_new=#129 Listen links; seam=none; no_claim=none
  it("reads and writes pick=1 only with a frequency", () => {
    expect(parseShareLink("?f=9410&m=am&pick=1")).toEqual({ freqKhz: 9410, mode: "am", pick: true });
    expect(parseShareLink("?f=9410&pick=0")).toEqual({ freqKhz: 9410 });
    expect(parseShareLink("?f=9410&pick=yes")).toEqual({ freqKhz: 9410 });
    expect(parseShareLink("?m=am&pick=1")).toEqual({ mode: "am" });
    expect(parseShareLink("?pick=1")).toBeNull();
    const url = buildShareLink("/", { freqKhz: 9410, mode: "am", pick: true });
    expect(url).toBe("/?f=9410&m=am&pick=1");
    expect(parseShareLink(url.slice(1))).toEqual({ freqKhz: 9410, mode: "am", pick: true });
  });

  // Value: protects=#61 v18 a station page's Listen names its station (st) only with pick=1 and only as a slug, and a built link carries it back; fails_when=st is read without pick (naming a station nothing offers), a hand-made st with odd characters or over 88 (80 plus a hash tag) is kept, or Listen links lose it; why_new=station-page links named no station, so a shared frequency ranked for another broadcaster; seam=none; no_claim=which on-air station the slug resolves to (page.test.tsx)
  it("reads and writes st only with pick=1, as a slug", () => {
    expect(parseShareLink("?f=9410&m=am&pick=1&st=bbc")).toEqual({ freqKhz: 9410, mode: "am", pick: true, station: "bbc" });
    expect(parseShareLink("?f=9410&pick=1&st=Radio-Free-Asia")).toEqual({ freqKhz: 9410, pick: true, station: "radio-free-asia" });
    expect(parseShareLink("?f=9410&st=bbc")).toEqual({ freqKhz: 9410 });
    expect(parseShareLink("?f=9410&pick=1&st=%3Cscript%3E")).toEqual({ freqKhz: 9410, pick: true });
    expect(parseShareLink("?f=9410&pick=1&st=-bbc")).toEqual({ freqKhz: 9410, pick: true });
    expect(parseShareLink(`?f=9410&pick=1&st=${"a".repeat(89)}`)).toEqual({ freqKhz: 9410, pick: true });
    expect(parseShareLink(`?f=9410&pick=1&st=${"a".repeat(88)}`)?.station).toBe("a".repeat(88));
    expect(buildShareLink("/", { freqKhz: 9410, mode: "am", station: "bbc" })).toBe("/?f=9410&m=am");
    const url = buildShareLink("/", { freqKhz: 9410, mode: "am", pick: true, station: "bbc" });
    expect(url).toBe("/?f=9410&m=am&pick=1&st=bbc");
    expect(parseShareLink(url.slice(1))).toEqual({ freqKhz: 9410, mode: "am", pick: true, station: "bbc" });
  });

  // Value: protects=a link built with a station carries sig and reads back the same; fails_when=Copy link drops the station; why_new=#100 share links; seam=none; no_claim=none
  it("round-trips sig", () => {
    const url = buildShareLink("https://skywave.example/", { freqKhz: 4625, mode: "usb", signal: "uvb-76" });
    expect(url).toBe("https://skywave.example/?f=4625&m=usb&sig=uvb-76");
    expect(parseShareLink(new URL(url).search)).toEqual({ freqKhz: 4625, mode: "usb", signal: "uvb-76" });
  });
});

describe("tab links (#242)", () => {
  // Value: protects=&tab= names a tab of the panel (case-insensitive), a link with only a tab still counts, an unknown tab is dropped, and a built link carries it back; fails_when=a tab-only link reads as nothing, a junk tab is trusted, or buildShareLink drops it; why_new=new URL parameter; seam=parseShareLink/buildShareLink; no_claim=which tab the page opens (listen-tabs, page tests)
  it("reads and writes a tab", () => {
    expect(parseShareLink("?tab=Beacons")).toEqual({ tab: "beacons" });
    expect(parseShareLink("?f=9580&m=am&tab=saved")).toEqual({ freqKhz: 9580, mode: "am", tab: "saved" });
    expect(parseShareLink("?tab=presets")).toBeNull();
    expect(parseShareLink("?f=9580&tab=%3Cscript%3E")).toEqual({ freqKhz: 9580 });
    const url = buildShareLink("https://skywave.example/", { freqKhz: 9580, mode: "am", tab: "signal-stations" });
    expect(url).toBe("https://skywave.example/?f=9580&m=am&tab=signal-stations");
    expect(parseShareLink(new URL(url).search)).toEqual({ freqKhz: 9580, mode: "am", tab: "signal-stations" });
  });
});
