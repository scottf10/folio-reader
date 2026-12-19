import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// GitHub Pages serves the site from /folio-reader/; the Android app serves from /.
export default defineConfig({
  base: process.env.GITHUB_PAGES ? '/folio-reader/' : './',
  plugins: [react()],
  // Shown in the error log, so a report says which version it came from.
  define: {
    __BUILD__: JSON.stringify(
      `${process.env.GITHUB_RUN_NUMBER ? `0.1.${100 + Number(process.env.GITHUB_RUN_NUMBER)} ` : ''}${(process.env.GITHUB_SHA ?? 'local').slice(0, 7)} (${new Date().toISOString().slice(0, 10)})`,
    ),
  },
});
