// frontend/src/config/__tests__/env.test.js
import { getApiBaseUrl, getNodeEnv } from '../env';

describe('Phase A2-7b: env.js dual Vite/Jest shim', () => {
  test('prefers VITE_API_URL over REACT_APP_API_URL and default fallback', () => {
    expect(
      getApiBaseUrl({
        metaEnv: { VITE_API_URL: 'https://vite.api.test/api', REACT_APP_API_URL: 'https://cra.api.test/api' },
        processEnv: {},
      })
    ).toBe('https://vite.api.test/api');

    expect(
      getApiBaseUrl({
        metaEnv: { REACT_APP_API_URL: 'https://cra.api.test/api' },
        processEnv: {},
      })
    ).toBe('https://cra.api.test/api');

    expect(
      getApiBaseUrl({
        metaEnv: {},
        processEnv: { REACT_APP_API_URL: 'https://proc.api.test/api' },
      })
    ).toBe('https://proc.api.test/api');

    expect(getApiBaseUrl({ metaEnv: {}, processEnv: {} })).toBe('http://localhost:5000/api');
  });

  test('getNodeEnv returns test under Jest', () => {
    expect(getNodeEnv()).toBe('test');
  });
});
