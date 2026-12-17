import type { Metadata } from "next";
import Link from "next/link";
import { SiteFooter } from "@/components/SiteFooter";
import { NewLabel, WhatsNewLabels } from "@/components/WhatsNewLabels";
import { entryDate, WHATS_NEW } from "@/lib/whats-new";

const ISSUES = "https://github.com/thehashrocket/skywave/issues";

export const metadata: Metadata = {
  title: "What’s new · skywave",
  description: "Recent changes you can see and hear on skywave, newest first.",
  alternates: { canonical: "/whats-new" },
};

/** Recent listener-facing changes (#225), in the /owners page's frame; the list is lib/whats-new.ts. */
export default function WhatsNewPage() {
  return (
    <main className="console">
      <header className="console-header">
        <Link href="/" className="wordmark owners-wordmark">
          skywave
        </Link>
      </header>

      <article className="owners-body">
        <h1 className="owners-title">What&rsquo;s new</h1>
        <p className="owners-lede">Recent changes you can see and hear on skywave, newest first.</p>
        <WhatsNewLabels>
          <ol className="whats-new-list">
            {WHATS_NEW.map((entry) => (
              <li key={entry.version} className="whats-new-entry">
                <h2>{entry.title}</h2>
                <p className="whats-new-date">
                  <time dateTime={entry.date}>{entryDate(entry.date)}</time>
                  <NewLabel version={entry.version} />
                </p>
                <p>{entry.body}</p>
                {entry.issue !== undefined && (
                  <p>
                    <a
                      href={`${ISSUES}/${entry.issue}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`Details: ${entry.title} (GitHub issue, opens in a new tab)`}
                    >
                      Details
                    </a>
                  </p>
                )}
              </li>
            ))}
          </ol>
        </WhatsNewLabels>
      </article>

      <SiteFooter />
    </main>
  );
}
