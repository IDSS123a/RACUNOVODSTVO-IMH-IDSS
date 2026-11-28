import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

/**
 * Vite configuration for the Tauri desktop shell.
 * - `@/` resolves to `src/` (mirrors tsconfig paths).
 * - Fixed port 5173 because tauri.conf.json `devUrl` points to it.
 * - Vitest runs domain unit tests in a Node environment.
 */
export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  // the institutions' Word letterheads, inlined with `?inline` (src/features/settings/letterheads.ts)
  assetsInclude: ['**/*.dotx'],
  clearScreen: false,
  // documents and the Rust backend never reload the running screen (Director, 2026-11-28: a reload in the middle of his
  // check); tauri dev rebuilds the backend on its own
  server: { port: 5173, strictPort: true, watch: { ignored: ['**/*.md', '**/src-tauri/**', '**/sprints/**', '**/specs/**'] } },
  // Desktop app loads assets from disk, so one larger bundle is fine.
  build: { chunkSizeWarningLimit: 1500 },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
