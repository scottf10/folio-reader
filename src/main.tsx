import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/literata/400.css';
import '@fontsource/literata/400-italic.css';
import '@fontsource/literata/600.css';
import '@fontsource/eb-garamond/400.css';
import '@fontsource/eb-garamond/400-italic.css';
import '@fontsource/eb-garamond/600.css';
import '@fontsource/atkinson-hyperlegible/400.css';
import '@fontsource/atkinson-hyperlegible/400-italic.css';
import '@fontsource/atkinson-hyperlegible/700.css';
import App from './App';
import { CrashScreen } from './diag/CrashScreen';
import { startDiagnostics } from './diag/log';
import { initAppTheme } from './theme';
import './styles.css';
import './reader/reader.css';

// The saved theme goes on before the first paint, so the app never flashes the default colours.
initAppTheme();
// Start the error log before anything else can go wrong.
startDiagnostics();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <CrashScreen>
      <App />
    </CrashScreen>
  </StrictMode>,
);
