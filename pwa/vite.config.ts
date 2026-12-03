import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

/**
 * zustand store 热替换会产生"双实例"：模块被替换后旧引用指向的 store 缺少新导出的方法，
 * 表现为白屏（#root 为空）且难以定位。store 文件变更时直接整页刷新，根除这类问题。
 */
function fullReloadOnStoreChange(): Plugin {
  return {
    name: 'ocode-full-reload-on-store-change',
    handleHotUpdate(ctx) {
      if (/src[\\/]stores[\\/].+\.ts$/.test(ctx.file)) {
        ctx.server.ws.send({ type: 'full-reload' });
        return [];
      }
      return undefined;
    },
  };
}

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    fullReloadOnStoreChange(),
    VitePWA({
      registerType: 'autoUpdate',
      manifest: {
        name: 'OCode Controller',
        short_name: 'OCode',
        description: 'OpenCode 远程控制客户端',
        lang: 'zh-CN',
        theme_color: '#111111',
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
