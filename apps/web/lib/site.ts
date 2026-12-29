/**
 * Public demo URL for the Vercel deployment.
 */
export const POC_DEMO_URL = "https://avax-indexer.vercel.app/";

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
