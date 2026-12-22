import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { getCurrentBuildId, performCacheBustedReload } from './utils/liveSync';
import { applyTheme, getStoredTheme } from './utils/theme';

applyTheme(getStoredTheme(), false);

if (typeof window !== 'undefined') {
  window.addEventListener('vite:preloadError', (event) => {
    event.preventDefault();
    performCacheBustedReload(`preload-${getCurrentBuildId()}`);
  });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
