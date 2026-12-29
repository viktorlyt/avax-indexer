/**
 * Public demo URL. Replace POC_DEMO_URL after the first Vercel deploy.
 * README uses the same placeholder so the live link can be updated in one place.
 */
export const POC_DEMO_URL = "POC_DEMO_URL";

export const GITHUB_URL = "https://github.com/viktorlyt/avax-indexer";

export function getMetadataBase(): URL {
  const explicit = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (explicit) {
    return new URL(explicit);
  }
  const vercel = process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim();
  if (vercel) {
    return new URL(`https://${vercel}`);
  }
  return new URL("http://localhost:3000");
}
