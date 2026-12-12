// ADR-0003 / NFR-007: static export only. No rewrites, redirects, headers or server features here.
/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'export',
  images: { unoptimized: true },
  trailingSlash: false,
};

export default nextConfig;
