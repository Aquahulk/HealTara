import type { MetadataRoute } from "next";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: [
        "/api/",
        "/admin-panel/",
        "/admin-secure-panel-7x9y2z-2024/",
        "/dashboard/",
        "/hospital-admin/",
        "/slot-admin/",
        "/login",
        "/register",
        "/staff-register",
        "/saved",
      ],
    },
    sitemap: "https://healtara.com/sitemap.xml",
  };
}
