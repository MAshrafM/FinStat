// frontend/src/config/env.js
// Dual-compatible environment shim for Vite (import.meta.env) and standalone Jest (process.env).

const DEFAULT_API_URL = 'http://localhost:5000/api';

export const getImportMetaEnv = () => {
  try {
    return typeof import.meta !== 'undefined' && import.meta.env ? import.meta.env : {};
  } catch {
    return {};
  }
};

export const getApiBaseUrl = (overrides = null) => {
  const metaEnv = overrides?.metaEnv ?? getImportMetaEnv();
  const nodeEnv =
    overrides?.processEnv ?? (typeof process !== 'undefined' && process.env ? process.env : {});

  return (
    metaEnv.VITE_API_URL ||
    metaEnv.REACT_APP_API_URL ||
    nodeEnv.VITE_API_URL ||
    nodeEnv.REACT_APP_API_URL ||
    DEFAULT_API_URL
  );
};

export const getNodeEnv = () => {
  const metaEnv = getImportMetaEnv();
  if (typeof process !== 'undefined' && process.env?.NODE_ENV) {
    return process.env.NODE_ENV;
  }
  return metaEnv.MODE || 'production';
};
