// Set the canonical origin on production. Previews and local test servers
// return to their own origin and use that project's redirect allowlist.
export const siteOrigin = new URL(
  import.meta.env.VITE_SITE_URL || location.origin,
).origin;
