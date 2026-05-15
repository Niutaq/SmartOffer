/** @type {import('next').NextConfig} */
const nextConfig = {
  async rewrites() {
    return [
      {
        source: '/api/db/:path*',
        destination: 'http://api:3000/:path*',
      },
    ];
  },
};
export default nextConfig;
