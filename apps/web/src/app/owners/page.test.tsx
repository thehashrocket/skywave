// @vitest-environment jsdom
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import OwnersPage from "./page";

// A path, not new URL(…, import.meta.url): under jsdom Vite rewrites that into a dev-server URL.
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../..");

afterEach(cleanup);

describe("/owners", () => {
  // Value: protects=an owner's opt-out link opens the repo's opt-out issue form; fails_when=the form file is renamed or moved, or the link's template= drifts from it (GitHub then shows a blank issue); why_new=new page and form; seam=none; no_claim=that GitHub renders the form or the repo is public
  it("links owners to the opt-out issue form that exists in the repo", () => {
    render(<OwnersPage />);
    const link = screen.getByRole("link", { name: "Open an opt-out request" });
    const template = new URL(link.getAttribute("href")!).searchParams.get("template");
    expect(template).toBeTruthy();
    expect(existsSync(resolve(REPO_ROOT, ".github/ISSUE_TEMPLATE", template!))).toBe(true);
  });

  // Value: protects=the page names both identities owners see in their user list: the service's own and a named listener's "skywave <name>"; fails_when=the heading, the skywavehf.com name or the named-listener form is dropped from the lede; why_new=new page, and named listeners (#108); seam=none; no_claim=what KIWI_IDENT is set to in production
  it("names the identities owners see in their Kiwi's user list", () => {
    const { container } = render(<OwnersPage />);
    expect(screen.getByRole("heading", { level: 1, name: "For KiwiSDR owners" })).toBeTruthy();
    expect(screen.getByText("skywavehf.com")).toBeTruthy();
    const lede = container.querySelector(".owners-lede")?.textContent?.replace(/\s+/g, " ");
    expect(lede).toContain("shows as skywave followed by it, like “skywave N0CALL”");
  });

  // Value: protects=owners are told what the radio service's receiver log keeps about their receiver, that nothing about listeners is written, and its size bound (#144, owner D8); fails_when=the bullet is dropped or loses the no-listener or 25 MB statements; why_new=the receiver log is new in this release; seam=none; no_claim=that the log's contents match (radio tests)
  it("tells owners what the receiver log keeps", () => {
    const { container } = render(<OwnersPage />);
    const text = container.querySelector("#owners-what")?.parentElement?.textContent?.replace(/\s+/g, " ");
    expect(text).toContain("keeps a short log of each receiver’s answers");
    expect(text).toContain("Nothing about who was listening is written.");
    expect(text).toContain("25 MB at most");
  });

  // Value: protects=owners, listed or not, are told that skywave's public /held shows whether a skywave listener is on their receiver now (any receiver asked about, not only listed ones), that anyone can ask, and that it says nothing about who (#155 follow-up, owner D8); fails_when=the bullet is dropped or loses the anyone-can-ask or nothing-about-who statements; why_new=/held shipped in v0.63.0.0 without telling owners; seam=none; no_claim=what /held actually answers (test_held.py)
  it("tells owners that anyone can see whether a skywave listener is on their receiver", () => {
    const { container } = render(<OwnersPage />);
    const text = container.querySelector("#owners-what")?.parentElement?.textContent?.replace(/\s+/g, " ");
    expect(text).toContain("for any receiver it is asked about (listed, or reached by typing its address)");
    expect(text).toContain("whether a skywave listener is on it now");
    expect(text).toContain("Anyone can ask.");
    expect(text).toContain("It says nothing about who is listening.");
  });

  // Value: protects=owners behind kiwisdr.com's proxy learn why their Kiwi isn't listed and how to change that, and the list's "Why" link lands there (#278); fails_when=the #proxy section or its port-forward advice is dropped; why_new=Skywave stopped using the proxy (#277); seam=none; no_claim=the proxy operator's policy itself
  it("explains receivers behind kiwisdr.com's proxy at #proxy", () => {
    const { container } = render(<OwnersPage />);
    const text = container.querySelector("#proxy")?.textContent?.replace(/\s+/g, " ");
    expect(text).toContain("doesn’t list it and never connects to it");
    expect(text).toContain("forward port 8073");
  });
});
