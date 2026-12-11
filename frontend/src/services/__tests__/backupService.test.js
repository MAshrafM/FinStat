// frontend/src/services/__tests__/backupService.test.js
import { exportBackup, importBackup } from '../backupService';

describe('Phase A2-6a [AUD2-ERR-005]: backupService apiClient migration (FormData & Blob)', () => {
  const originalFetch = global.fetch;
  const originalCreateObjectURL = window.URL.createObjectURL;
  const originalRevokeObjectURL = window.URL.revokeObjectURL;

  beforeEach(() => {
    jest.clearAllMocks();
    localStorage.clear();
    localStorage.setItem('token', 'valid-jwt-token');
    document.cookie = 'csrfToken=csrf-abc-123; path=/';

    window.URL.createObjectURL = jest.fn(() => 'blob:mock-download-url');
    window.URL.revokeObjectURL = jest.fn();
  });

  afterAll(() => {
    global.fetch = originalFetch;
    window.URL.createObjectURL = originalCreateObjectURL;
    window.URL.revokeObjectURL = originalRevokeObjectURL;
  });

  test('T4a: exportBackup routes via apiClient blob mode, extracts Content-Disposition filename, and triggers download', async () => {
    const mockBlob = new Blob(['xlsx-bytes'], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });

    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: {
        get: (name) => {
          const lower = name.toLowerCase();
          if (lower === 'content-disposition') return 'attachment; filename="finstat-2026-12-11.xlsx"';
          if (lower === 'content-type') return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
          return null;
        },
      },
      blob: jest.fn().mockResolvedValue(mockBlob),
    });

    const clickSpy = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    const result = await exportBackup('xlsx');

    expect(result).toEqual({ success: true, filename: 'finstat-2026-12-11.xlsx' });
    expect(global.fetch).toHaveBeenCalledTimes(1);
    const [calledUrl, calledOpts] = global.fetch.mock.calls[0];
    expect(calledUrl).toContain('/admin/backup/export?format=xlsx');
    expect(calledOpts.headers['x-auth-token']).toBe('valid-jwt-token');
    expect(calledOpts.credentials).toBe('include');
    expect(window.URL.createObjectURL).toHaveBeenCalledWith(mockBlob);
    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(window.URL.revokeObjectURL).toHaveBeenCalledWith('blob:mock-download-url');

    clickSpy.mockRestore();
  });

  test('T4b: importBackup sends FormData via apiClient without Content-Type: application/json and attaches CSRF header', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: {
        get: (name) => (name.toLowerCase() === 'content-type' ? 'application/json' : null),
      },
      json: jest.fn().mockResolvedValue({ dryRun: true, collections: { expenditures: { willInsert: 5 } } }),
    });

    const mockFile = new File(['{"version":"1.0","data":{}}'], 'backup.json', {
      type: 'application/json',
    });

    const res = await importBackup(mockFile, { dryRun: true, allowUsers: true });

    expect(res).toEqual({ dryRun: true, collections: { expenditures: { willInsert: 5 } } });
    expect(global.fetch).toHaveBeenCalledTimes(1);

    const [calledUrl, calledOpts] = global.fetch.mock.calls[0];
    expect(calledUrl).toContain('/admin/backup/import?dryRun=true&allowUsers=true');
    expect(calledOpts.method).toBe('POST');
    expect(calledOpts.body).toBeInstanceOf(FormData);
    expect(calledOpts.headers['Content-Type']).toBeUndefined();
    expect(calledOpts.headers['x-csrf-token']).toBe('csrf-abc-123');
    expect(calledOpts.headers['x-auth-token']).toBe('valid-jwt-token');
  });

  test('T4c: exportBackup inherits apiClient 401 token refresh retry on expired access token', async () => {
    const mockBlob = new Blob(['{"version":"1.0"}'], { type: 'application/json' });

    global.fetch = jest
      .fn()
      // 1st attempt: 401 expired token
      .mockResolvedValueOnce({
        ok: false,
        status: 401,
        headers: { get: () => 'application/json' },
        json: jest.fn().mockResolvedValue({ message: 'Token expired' }),
      })
      // 2nd call: /auth/refresh succeeds
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: { get: () => 'application/json' },
        json: jest.fn().mockResolvedValue({ token: 'refreshed-jwt-token' }),
      })
      // 3rd call: retried blob download succeeds
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: {
          get: (name) =>
            name.toLowerCase() === 'content-disposition'
              ? 'attachment; filename="refreshed-backup.json"'
              : 'application/json',
        },
        blob: jest.fn().mockResolvedValue(mockBlob),
      });

    const clickSpy = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    const result = await exportBackup('json');

    expect(result).toEqual({ success: true, filename: 'refreshed-backup.json' });
    expect(global.fetch).toHaveBeenCalledTimes(3);
    expect(localStorage.getItem('token')).toBe('refreshed-jwt-token');

    clickSpy.mockRestore();
  });
});
