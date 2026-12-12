// node-postgres 8 treats sslmode=prefer, require and verify-ca as verify-full,
// and warns once per process that pg 9 will switch them to libpq's weaker
// meanings. Neon's pooled DATABASE_URL arrives with sslmode=require and the
// Vercel integration owns that variable, so pin the mode here instead:
// verify-full is what those modes already do today, so nothing changes on the
// wire, the warning goes away, and pg 9 can't quietly weaken it. A URL with no
// sslmode (local Postgres), disable, verify-full or uselibpqcompat is left as is.
const ALIASED_TO_VERIFY_FULL = new Set(["prefer", "require", "verify-ca"]);

export function pinSslMode(connectionString: string): string {
  let url: URL;
  try {
    url = new URL(connectionString);
  } catch {
    return connectionString;
  }
  if (url.searchParams.get("uselibpqcompat") === "true") return connectionString;
  const mode = url.searchParams.get("sslmode");
  if (mode === null || !ALIASED_TO_VERIFY_FULL.has(mode)) return connectionString;
  url.searchParams.set("sslmode", "verify-full");
  return url.toString();
}
