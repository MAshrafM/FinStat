// backend/tests/unit/ledgerHelpers.test.js
const mongoose = require('mongoose');
const User = require('../../models/User');
const { logger } = require('../../utils/logger');
const {
  normalizeAccount,
  mapAccountFields,
  calculateSignedDelta,
  calculateSignedDeltas,
  acquireUserLedgerLock,
  executeInTransaction,
} = require('../../utils/ledgerHelpers');
const { BadRequestError } = require('../../utils/errors');

describe('Ledger Helpers (Unit Tests)', () => {
  describe('normalizeAccount', () => {
    it('should normalize valid account names regardless of case', () => {
      expect(normalizeAccount('Bank')).toBe('bank');
      expect(normalizeAccount('CASH')).toBe('cash');
      expect(normalizeAccount('prepaid')).toBe('prepaid');
      expect(normalizeAccount('  Bank  ')).toBe('bank');
    });

    it('should throw BadRequestError for invalid account names', () => {
      expect(() => normalizeAccount('Crypto')).toThrow(BadRequestError);
      expect(() => normalizeAccount('')).toThrow(BadRequestError);
      expect(() => normalizeAccount(null)).toThrow(BadRequestError);
    });
  });

  describe('mapAccountFields', () => {
    it('should assign value to bank and zero out cash and prepaid', () => {
      const result = mapAccountFields('Bank', 1500);
      expect(result).toEqual({ bank: 1500, cash: 0, prepaid: 0 });
    });

    it('should assign value to cash and zero out bank and prepaid', () => {
      const result = mapAccountFields('Cash', 400);
      expect(result).toEqual({ bank: 0, cash: 400, prepaid: 0 });
    });

    it('should assign value to prepaid and zero out bank and cash', () => {
      const result = mapAccountFields('Prepaid', 250);
      expect(result).toEqual({ bank: 0, cash: 0, prepaid: 250 });
    });
  });

  describe('calculateSignedDeltas', () => {
    it('should calculate inter-account transfer deltas using logBankOp and logCashOp', () => {
      const result = calculateSignedDeltas({
        transactionType: 'na',
        transactionValue: 500,
        logBankOp: '-',
        logCashOp: '+',
        logPrepaidOp: 'none',
      });
      expect(result).toEqual([
        { account: 'bank', delta: -500, deltaInPiastres: -50000 },
        { account: 'cash', delta: 500, deltaInPiastres: 50000 },
      ]);
    });

    it('should calculate transfer deltas using fromAccount and toAccount', () => {
      const result = calculateSignedDeltas({
        transactionType: 'na',
        transactionValue: 300,
        fromAccount: 'Bank',
        toAccount: 'Prepaid',
      });
      expect(result).toEqual([
        { account: 'bank', delta: -300, deltaInPiastres: -30000, leg: 'source' },
        { account: 'prepaid', delta: 300, deltaInPiastres: 30000, leg: 'destination' },
      ]);
    });

    it('should calculate single account delta for Topup', () => {
      const result = calculateSignedDeltas({
        transactionType: 'T',
        paymentMethod: 'Bank',
        transactionValue: 1000,
      });
      expect(result).toEqual([{ account: 'bank', delta: 1000, deltaInPiastres: 100000 }]);
    });

    it('should return empty deltas for Credit Card purchases', () => {
      const result = calculateSignedDeltas({
        transactionType: 'W',
        paymentMethod: 'Credit Card',
        transactionValue: 750,
      });
      expect(result).toEqual([]);

      const singleDelta = calculateSignedDelta('Credit Card', 'W', 750);
      expect(singleDelta.delta).toBe(0);
      expect(singleDelta.value).toBe(750);
    });
  });

  describe('acquireUserLedgerLock & executeInTransaction', () => {
    afterEach(() => {
      jest.restoreAllMocks();
    });

    it('acquires per-user ledger lock via $inc ledgerVersion inside session', async () => {
      const spy = jest.spyOn(User, 'findOneAndUpdate').mockResolvedValue({ _id: 'u1', ledgerVersion: 2 });
      const fakeSession = { id: 'sess-1' };

      await acquireUserLedgerLock('u1', fakeSession);

      expect(spy).toHaveBeenCalledWith(
        { _id: 'u1' },
        { $inc: { ledgerVersion: 1 } },
        { session: fakeSession, new: true, projection: { _id: 1, ledgerVersion: 1 } }
      );
    });

    it('uses session.withTransaction with snapshot/majority, captures return value, and acquires user lock', async () => {
      const userLockSpy = jest.spyOn(User, 'findOneAndUpdate').mockResolvedValue({ _id: 'u1', ledgerVersion: 1 });
      const endSession = jest.fn().mockResolvedValue(undefined);
      const withTransaction = jest.fn(async (cb) => {
        await cb();
        return undefined; // Simulate driver returning undefined from withTransaction
      });
      jest.spyOn(mongoose, 'startSession').mockResolvedValue({ withTransaction, endSession });

      const result = await executeInTransaction(async (session) => {
        expect(session).toBeTruthy();
        return { ok: 42 };
      }, { userId: 'u1' });

      expect(result).toEqual({ ok: 42 });
      expect(userLockSpy).toHaveBeenCalledTimes(1);
      expect(withTransaction).toHaveBeenCalledWith(expect.any(Function), {
        readConcern: { level: 'snapshot' },
        writeConcern: { w: 'majority' },
        readPreference: 'primary',
      });
      expect(endSession).toHaveBeenCalledTimes(1);
    });

    it('logs warning on retry and fails closed on standalone topology error (code 20)', async () => {
      const warnSpy = jest.spyOn(logger, 'warn').mockImplementation(() => {});
      const errSpy = jest.spyOn(logger, 'error').mockImplementation(() => {});
      const userLockSpy = jest.spyOn(User, 'findOneAndUpdate').mockResolvedValue({ _id: 'u1', ledgerVersion: 1 });
      const endSession = jest.fn().mockResolvedValue(undefined);
      const withTransaction = jest.fn(async (cb) => {
        // Attempt 1 throws transient, Attempt 2 throws standalone topology error
        try {
          await cb();
        } catch (_e) {
          // retry
        }
        await cb();
      });
      jest.spyOn(mongoose, 'startSession').mockResolvedValue({ withTransaction, endSession });

      const topoErr = new Error('Transaction numbers are only allowed on a replica set member');
      topoErr.code = 20;
      const workFn = jest
        .fn()
        .mockRejectedValueOnce(new Error('TransientConflict'))
        .mockRejectedValueOnce(topoErr);

      await expect(executeInTransaction(workFn, { userId: 'u1' })).rejects.toThrow(
        'Transaction numbers are only allowed on a replica set member'
      );

      expect(workFn).toHaveBeenCalledTimes(2);
      expect(userLockSpy).toHaveBeenCalledTimes(2);
      expect(warnSpy).toHaveBeenCalledTimes(1);
      expect(errSpy).toHaveBeenCalledTimes(1);
      expect(endSession).toHaveBeenCalledTimes(1);
    });
  });
});

