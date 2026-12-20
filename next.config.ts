import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  reactCompiler: true,
  // 输出独立产物：CI 构建后只需上传 .next/standalone，服务器无需 node_modules
  output: "standalone",
  serverExternalPackages: ["@ffmpeg-installer/ffmpeg"],

  allowedDevOrigins: ["192.168.10.21", "100.123.230.22"],

  images: {
    // 允许从腾讯云 CDN 加载图片
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'cdn.zyg2024.top',
        port: '',
        pathname: '/**',
      },
    ],
  },

  async headers() {
    if (process.env.NODE_ENV === "development") {
      return [];
    }

    return [
      {
        source: '/:path*',
        headers: [
          {
            key: 'X-DNS-Prefetch-Control',
            value: 'on'
          },
          {
            key: 'Strict-Transport-Security',
            value: 'max-age=63072000; includeSubDomains; preload'
          },
          {
            key: 'X-Frame-Options',
            value: 'SAMEORIGIN'
          },
          {
            key: 'X-Content-Type-Options',
            value: 'nosniff'
          },
          {
            key: 'X-XSS-Protection',
            value: '1; mode=block'
          },
          {
            key: 'Referrer-Policy',
            value: 'strict-origin-when-cross-origin'
          },
          {
            key: 'Content-Security-Policy',
            // 注意：不要加 upgrade-insecure-requests。
            // 通过 http://IP:3000 直接访问时，浏览器会把 CSS/JS/图片请求全部升级为 https，
            // 而该端口没有 HTTPS，导致整页样式和脚本加载失败（只剩 HTML 骨架）。
            // 正式环境走 Nginx 的 HTTPS 域名后，由 HSTS + Nginx 的 http→https 跳转保证强制 HTTPS。
            value: "default-src 'self'; img-src 'self' data: blob: https://*.githubusercontent.com https://cdn.zyg2024.top https://cdn.jsdelivr.net; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-eval' 'unsafe-inline'; connect-src 'self' https:; font-src 'self' data:; media-src 'self' blob: https://cdn.zyg2024.top; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none';"
          }
        ],
      },
    ];
  },

  async rewrites() {
    return [
      {
        source: "/video-proxy/:path*",
        destination: "https://cdn.zyg2024.top/:path*",
      },
    ];
  },
};

export default nextConfig;
