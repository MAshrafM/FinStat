// frontend/src/services/__tests__/smsIngestService.test.js
import apiClient, { clearApiCache } from '../apiClient';
import {
  listPendingSms,
  approvePendingSms,
  dismissPendingSms,
} from '../smsIngestService';

jest.mock('../apiClient', () => {
  const mock = {
    get: jest.fn(),
    post: jest.fn(),
    delete: jest.fn(),
  };
  return {
    __esModule: true,
    default: mock,
    clearApiCache: jest.fn(),
  };
});

describe('smsIngestService query serialization & cache invalidation', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('listPendingSms appends status and limit query parameters to URL', async () => {
    apiClient.get.mockResolvedValue({ data: { items: [] } });

    await listPendingSms({ status: 'approved', limit: 50 }, { suppressToast: true });
    expect(apiClient.get).toHaveBeenCalledWith(
      '/api/sms-ingest/pending?status=approved&limit=50',
      { suppressToast: true }
    );

    await listPendingSms({ status: 'dismissed', limit: 25 });
    expect(apiClient.get).toHaveBeenCalledWith(
      '/api/sms-ingest/pending?status=dismissed&limit=25',
      {}
    );
  });

  test('approvePendingSms and dismissPendingSms clear API cache so Approved/Dismissed tabs refresh immediately', async () => {
    apiClient.post.mockResolvedValue({ data: { ok: true } });

    await approvePendingSms('id1', { targetType: 'Expenditure' });
    expect(clearApiCache).toHaveBeenCalledTimes(1);

    await dismissPendingSms('id2');
    expect(clearApiCache).toHaveBeenCalledTimes(2);
  });
});
