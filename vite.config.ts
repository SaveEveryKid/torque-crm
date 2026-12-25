/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Inventory comes from Torque's own server (worker/dealer.ts): use `npm run dev:cloud` to see it on your computer.
export default defineConfig({
  plugins: [react()],
  // Check for replies reads your exported Inbox (.pst) in the browser: pst-extractor's Node imports get browser stand-ins.
  resolve: { alias: { fs: '/src/shims/fs.ts' } },
  worker: { format: 'es' },
  // Always the same address: your data is saved per address (http://localhost:5180).
  server: { port: 5180, strictPort: true },
  preview: { port: 5180, strictPort: true },
  test: { environment: 'node' },
});
