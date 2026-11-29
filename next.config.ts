import type { NextConfig } from "next";

const config: NextConfig = {
  distDir: process.env.KIRANA_NETLIFY_BUILD_DIR || ".next",
  poweredByHeader: false,
  outputFileTracingRoot: process.cwd(),
  serverExternalPackages: ["@electric-sql/pglite", "pg"],
  outputFileTracingIncludes: { "/*": ["./certs/supabase-prod-ca-2021.crt", "./database/*.sql", "./data/catalog/*", "./scripts/catalog-import.mjs"] },
  outputFileTracingExcludes: { "/*": ["./.env*"] },
  async headers() {
    return [{
      source:"/sw.js",
      headers:[{ key:"Cache-Control",value:"no-cache, no-store, must-revalidate" },{ key:"Service-Worker-Allowed",value:"/" }],
    },{
      source:"/:path*",
      headers:[
        { key:"X-Content-Type-Options",value:"nosniff" },
        { key:"X-Frame-Options",value:"DENY" },
        { key:"Referrer-Policy",value:"strict-origin-when-cross-origin" },
        { key:"Permissions-Policy",value:"camera=(self), microphone=(), geolocation=(self)" },
        { key:"Content-Security-Policy",value:"frame-ancestors 'none'; object-src 'none'; base-uri 'self'" },
      ],
    }];
  },
};

export default config;
