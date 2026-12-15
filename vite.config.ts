import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { resolve } from 'path';

const previewHost = '127.0.0.1:4173';

export default defineConfig(({ mode }) => ({
  plugins: [react()],
  resolve: {
    alias: {
      '@': resolve(import.meta.dirname, 'src')
    }
  },
  build: {
    outDir: mode === 'warehouse-web' ? 'node_modules/.cache/markd-web' : 'dist/renderer',
    emptyOutDir: true,
    sourcemap: mode !== 'warehouse-web'
  },
  preview: mode === 'warehouse-web' ? {
    host: '127.0.0.1',
    port: 4173,
    strictPort: true,
    cors: false,
    headers: { 'X-Frame-Options': 'DENY', 'Cache-Control': 'no-store' },
    proxy: {
      '^/api/(login|logout|stock|history|offers/(history|lookup|reserve|KP-[0-9]{4}-[0-9]{6}/file)|discount-alerts(/[a-f0-9-]{36}/read)?|specifications(/[a-f0-9-]{36}/[a-f0-9]{64})?|products|staff|movements|reservations(/[a-f0-9-]{36}/(file|cancel))?)$': {
        target: 'http://127.0.0.1:18083',
        bypass(req) {
          if (req.headers.host !== previewHost || req.headers['x-markd-web'] !== '1' ||
              (req.headers.origin && req.headers.origin !== 'http://' + previewHost)) return false;
        }
      }
    }
  } : undefined,
  server: {
    host: '127.0.0.1',
    port: 40173,
    strictPort: true
  },
  test: {
    include: ['src/**/*.test.ts']
  }
}));
