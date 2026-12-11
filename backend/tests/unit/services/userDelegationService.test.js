// backend/tests/unit/services/userDelegationService.test.js
jest.mock('../../../models/User', () => ({
  findById: jest.fn(),
  findOne: jest.fn(),
  find: jest.fn(),
}));
jest.mock('../../../models/AccountDelegation', () => ({
  find: jest.fn(),
  findOne: jest.fn(),
  create: jest.fn(),
}));
jest.mock('../../../utils/auditLogger', () => ({
  logAudit: jest.fn(),
}));
jest.mock('../../../utils/tokenUtils', () => ({
  generateAccessToken: jest.fn(() => 'mock-jwt-token'),
}));
jest.mock('../../../utils/portfolioService', () => ({
  getPortfolioSummary: jest.fn(),
}));
jest.mock('../../../services/netWorthService', () => ({
  computeCanonicalNetWorth: jest.fn(),
}));

const User = require('../../../models/User');
const AccountDelegation = require('../../../models/AccountDelegation');
const { logAudit } = require('../../../utils/auditLogger');
const portfolioService = require('../../../utils/portfolioService');
const netWorthService = require('../../../services/netWorthService');
const userDelegationService = require('../../../services/userDelegationService');

const mockSelect = (val) => ({ select: jest.fn().mockResolvedValue(val) });
const mockPopulate = (val) => ({ populate: jest.fn().mockResolvedValue(val) });

describe('Phase A2-7a [AUD2-BE-004]: userDelegationService Unit Tests', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('getSwitchableAccounts returns self, managed dependents, and active delegations', async () => {
    User.findById.mockReturnValue(
      mockSelect({ _id: 'u1', username: 'owner', fullName: 'Owner Name', role: 'admin' })
    );
    User.find.mockReturnValue(
      mockSelect([{ _id: 'u2', username: 'dep1', fullName: 'Dep One', role: 'viewer' }])
    );
    AccountDelegation.find.mockReturnValue(
      mockPopulate([
        {
          _id: 'del-1',
          permissions: 'view_only',
          relationship: 'spouse',
          delegator: { _id: 'u3', username: 'spouse1', fullName: 'Spouse', role: 'manager' },
        },
      ])
    );

    const res = await userDelegationService.getSwitchableAccounts({ id: 'u1' });
    expect(res.success).toBe(true);
    expect(res.accounts).toHaveLength(3);
    expect(res.accounts[0]).toEqual(expect.objectContaining({ id: 'u1', isSelf: true }));
    expect(res.accounts[1]).toEqual(expect.objectContaining({ id: 'u2', isManaged: true }));
    expect(res.accounts[2]).toEqual(expect.objectContaining({ id: 'u3', isDelegated: true, role: 'viewer' }));
  });

  test('switchAccount blocks delegation hopping when already in delegated session', async () => {
    await expect(
      userDelegationService.switchAccount({
        reqUser: { id: 'u2', isDelegatedSession: true, delegatedFrom: 'u1' },
        targetUserId: 'u3',
      })
    ).rejects.toThrow(/Delegated sessions may only return to the primary account/);
  });

  test('createDelegation rejects self-delegation and duplicate delegations, logs audit on success', async () => {
    User.findOne.mockResolvedValueOnce({ _id: 'u1', username: 'owner' });
    await expect(
      userDelegationService.createDelegation({
        reqUser: { id: 'u1' },
        payload: { targetUsername: 'owner' },
      })
    ).rejects.toThrow(/Self-delegation is not allowed/);

    User.findOne.mockResolvedValueOnce({ _id: 'u2', username: 'delegate1' });
    AccountDelegation.findOne.mockResolvedValueOnce(null);
    AccountDelegation.create.mockResolvedValueOnce({ _id: 'd1', delegator: 'u1', delegate: 'u2', status: 'active' });

    const created = await userDelegationService.createDelegation({
      reqUser: { id: 'u1' },
      payload: { targetUsername: 'delegate1', permissions: 'view_only' },
      reqMeta: { ip: '127.0.0.1', userAgent: 'jest' },
    });
    expect(created.success).toBe(true);
    expect(logAudit).toHaveBeenCalledWith(expect.objectContaining({ action: 'create_delegation' }));
  });

  test('revokeDelegation updates status to revoked and logs audit', async () => {
    const save = jest.fn().mockResolvedValue(undefined);
    AccountDelegation.findOne.mockResolvedValueOnce({ _id: 'd1', delegator: 'u1', delegate: 'u2', status: 'active', save });

    const res = await userDelegationService.revokeDelegation({
      reqUser: { id: 'u1' },
      delegationId: 'd1',
      reqMeta: { ip: '127.0.0.1' },
    });
    expect(res.success).toBe(true);
    expect(res.delegation.status).toBe('revoked');
    expect(save).toHaveBeenCalledTimes(1);
    expect(logAudit).toHaveBeenCalledWith(expect.objectContaining({ action: 'revoke_delegation' }));
  });

  test('getFamilyRollup aggregates canonical assets, liabilities, and net worth in parallel', async () => {
    User.findById.mockReturnValue(
      mockSelect({ _id: 'u1', username: 'owner', fullName: 'Owner', role: 'admin' })
    );
    User.find.mockReturnValue(mockSelect([]));
    AccountDelegation.find.mockReturnValue(mockPopulate([]));
    portfolioService.getPortfolioSummary.mockResolvedValue({ holdingsCount: 4 });
    netWorthService.computeCanonicalNetWorth.mockResolvedValue({
      totalAssets: 500000,
      totalLiabilities: 25000,
      netWorth: 475000,
    });

    const rollup = await userDelegationService.getFamilyRollup({ id: 'u1' });
    expect(rollup.success).toBe(true);
    expect(rollup.consolidatedAssets).toBe(500000);
    expect(rollup.consolidatedDebts).toBe(25000);
    expect(rollup.consolidatedNetWorth).toBe(475000);
    expect(rollup.rollupCount).toBe(1);
  });
});
