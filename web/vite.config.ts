import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Static site: data lives in public/studio (made by tools/export_web.py). Deployed on Vercel.
export default defineConfig({
  plugins: [react()],
  base: '/',
  server: { port: 5173 },
  build: { outDir: 'dist', chunkSizeWarningLimit: 1000 },
});
