import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// GitHub Pages serves the site from /folio-reader/; the Android app serves from /.
export default defineConfig({
  base: process.env.GITHUB_PAGES ? '/folio-reader/' : './',
  plugins: [react()],
});
