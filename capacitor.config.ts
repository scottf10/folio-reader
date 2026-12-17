import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.scottf10.folio',
  appName: 'Folio',
  webDir: 'dist',
  plugins: {
    SystemBars: {
      // Keep the web view full-screen and expose the bar sizes as CSS variables,
      // so hiding the status bar while reading doesn't reflow the book.
      insetsHandling: 'css',
      initialViewportFitValueHint: 'cover',
    },
  },
};

export default config;
