import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// Dev: proxy API + WebSocket sang server AirBridge chung cổng 8765.
// Production: server 8765 tự phục vụ dist/ (mobile tại /, desktop tại /desktop).
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: true,
    proxy: {
      '/api': 'http://localhost:8765',
      '/ws': { target: 'ws://localhost:8765', ws: true },
    },
  },
  preview: {
    host: true,
    proxy: {
      '/api': 'http://localhost:8765',
      '/ws': { target: 'ws://localhost:8765', ws: true },
    },
  },
  // reportCompressedSize tắt: khỏi nén gzip chỉ để in báo cáo kích thước.
  // react-vendor tách riêng: hash không đổi khi code app đổi, nên cache
  // immutable phía server (staticCacheControl) giữ được qua các bản cập nhật.
  build: {
    outDir: 'dist',
    reportCompressedSize: false,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (/node_modules\/(react|react-dom|scheduler)\//.test(id)) return 'react-vendor';
          return undefined;
        },
      },
    },
  },
});
