import type { MetadataRoute } from "next";
import { fetchJson } from "@/lib/server-api";

// ISR sitemap including public doctor/hospital microsites.
export const revalidate = 3600;

function slugify(input: string): string {
  return (input || "")
    .toLowerCase()
    .trim()
    .replace(/[^\w\s-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const base = "https://healtara.com";
  const staticPaths = ["", "/doctors", "/hospitals", "/search", "/about", "/contact", "/terms", "/privacy"];
  const entries: MetadataRoute.Sitemap = staticPaths.map((path) => ({
    url: `${base}${path}`,
    lastModified: new Date(),
  }));

  const [hospitals, doctors] = await Promise.all([
    fetchJson<{ data: any[] }>("/api/hospitals?limit=all", { revalidate: 3600, timeoutMs: 10000, retries: 0 }),
    fetchJson<{ data: any[] }>("/api/doctors?page=1&pageSize=100", { revalidate: 3600, timeoutMs: 10000, retries: 0 }),
  ]);

  if (hospitals.ok) {
    for (const h of hospitals.data.data || []) {
      const slug = slugify(h?.name || "");
      if (slug) entries.push({ url: `${base}/site/${slug}`, lastModified: new Date() });
    }
  }
  if (doctors.ok) {
    for (const d of doctors.data.data || []) {
      const slug = d?.doctorProfile?.slug;
      if (slug) entries.push({ url: `${base}/doctor-site/${slug}`, lastModified: new Date() });
    }
  }
  return entries;
}
