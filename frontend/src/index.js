import React from 'react';
import ReactDOM from 'react-dom/client';
import './index.css';
import './styles/tokens.css';
import './styles/theme.css';
import './styles/themes-glass.css';
import App from './App';
import './styles/theme-print.css';
import reportWebVitals from './reportWebVitals';
import { registerServiceWorker } from './utils/registerServiceWorker';

const root = ReactDOM.createRoot(document.getElementById('root'));
root.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);

// Register PWA Phase 1 Service Worker in production only (FEAT2-011)
registerServiceWorker();

// Optional production Web Vitals hook (Phase A2-5a: AUD2-OBS-005)
reportWebVitals((metric) => {
  if (typeof window !== 'undefined' && typeof window.__FINSTAT_VITALS_HOOK__ === 'function') {
    window.__FINSTAT_VITALS_HOOK__(metric);
  }
});
