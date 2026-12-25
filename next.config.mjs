/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  experimental: {
    // the optional receipt of "Paguei" (image or PDF, up to 4 MB) goes through a server action
    serverActions: { bodySizeLimit: '6mb' },
    serverComponentsExternalPackages: ['web-push'],
  },
};

export default nextConfig;
