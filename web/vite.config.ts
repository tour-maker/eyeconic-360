import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// In development the FastAPI server (port 7860) serves the studio data and API.
export default defineConfig({
  plugins: [react()],
  base: './',
  server: { port: 5173, proxy: { '/studio': 'http://127.0.0.1:7860', '/api': 'http://127.0.0.1:7860' } },
  build: { outDir: 'dist', chunkSizeWarningLimit: 1000 },
});
