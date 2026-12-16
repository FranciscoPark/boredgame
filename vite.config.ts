import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// `npm run dev` serves the client with hot reload; run the host next to it (PORT=5274 npm run serve)
// and the dev page talks to it through this proxy.
export default defineConfig({
  plugins: [react()],
  server: {
    // 5273, not Vite's default 5173, so dev runs next to other local Vite projects (it moves up if busy).
    port: 5273,
    proxy: {
      '/ws': { target: 'ws://localhost:5274', ws: true },
      '/info': 'http://localhost:5274',
    },
  },
  test: {
    include: ['src/**/*.test.ts', 'server/**/*.test.ts'],
    environment: 'node',
    testTimeout: 60000,
  },
} as any);
