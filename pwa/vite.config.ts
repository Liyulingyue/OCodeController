import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      manifest: {
        name: 'OCode Controller',
        short_name: 'OCode',
        description: 'OpenCode 远程控制客户端',
        lang: 'zh-CN',
        theme_color: '#07C160',
        background_color: '#F5F5F5',
        display: 'standalone',
        start_url: '/',
        icons: [
          { src: '/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
        ],
      },
      workbox: {
        navigateFallback: '/index.html',
        // 明确不配置 runtimeCaching：任何 API 响应都不进缓存（凭据与陈旧数据风险）
        globPatterns: ['**/*.{js,css,html,svg,woff2}'],
      },
    }),
  ],
});
