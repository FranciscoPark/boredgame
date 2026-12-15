import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// `npm run dev` serves the client with hot reload; run the host next to it (PORT=5174 npm run serve)
// and the dev page talks to it through this proxy.
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/ws': { target: 'ws://localhost:5174', ws: true },
      '/info': 'http://localhost:5174',
    },
  },
  test: {
    include: ['src/**/*.test.ts', 'server/**/*.test.ts'],
    environment: 'node',
    testTimeout: 60000,
  },
} as any);
