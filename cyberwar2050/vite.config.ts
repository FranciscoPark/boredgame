import { defineConfig } from 'vite';

// Client lives in client/; build output goes to dist/ which the Node server serves.
export default defineConfig({
  root: 'client',
  publicDir: false,
  build: { outDir: '../dist', emptyOutDir: true, chunkSizeWarningLimit: 2000 },
  server: {
    port: 5173,
    host: true,
    proxy: { '/ws': { target: 'ws://localhost:2050', ws: true } },
  },
});
