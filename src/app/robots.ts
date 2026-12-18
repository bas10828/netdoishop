import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/seo";

// Render per request: the Docker build has no .env, so a prerendered
// robots.txt would bake in the localhost fallback of SITE_URL.
export const dynamic = "force-dynamic";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      // admin + auth + API are not for search engines
      disallow: ["/catalog", "/login", "/api/"],
    },
    sitemap: `${SITE_URL}/sitemap.xml`,
  };
}
