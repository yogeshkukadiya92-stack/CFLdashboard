/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  devIndicators: false,
  output: "standalone",
  async headers() {
    return [{
      source: "/sw.js",
      headers: [
        { key: "Content-Type", value: "application/javascript; charset=utf-8" },
        { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
        { key: "Content-Security-Policy", value: "default-src 'self'; script-src 'self'" }
      ]
    }];
  },
  outputFileTracingIncludes: { "/api/public-registration-state": ["./database/registration_hot_path.sql"], "/api/admin/registration-waiting": ["./database/registration_hot_path.sql"], "/api/admin/registration-confirmations": ["./database/registration_hot_path.sql"], "/api/admin/registration-mfw": ["./database/registration_hot_path.sql"] },
  turbopack: {
    root: process.cwd()
  }
};

export default nextConfig;
