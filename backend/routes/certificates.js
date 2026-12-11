// backend/routes/certificates.js
const express = require('express');
const router = express.Router();
const Certificate = require('../models/Certificate');
const Expenditure = require('../models/Expenditure');
const auth = require('../middleware/auth');
const validate = require('../middleware/validate');
const idempotency = require('../middleware/idempotency');
const asyncHandler = require('../utils/asyncHandler');
const { NotFoundError, ForbiddenError, BadRequestError, ConflictError } = require('../utils/errors');
const { executeInTransaction, withSession } = require('../utils/ledgerHelpers');
const {
  createSchema,
  updateSchema,
  withdrawSchema,
  payoutSchema,
  paramsSchema,
  listQuerySchema,
} = require('../validationSchemas/certificateSchemas');
const { getValidated, clampListLimit } = require('../utils/requestHelpers');
const { toPiastres } = require('../utils/currencyUtils');
const { invalidatePortfolioCache } = require('../utils/portfolioService');
const { logger } = require('../utils/logger');
const {
  createExpenditureFromCertificatePayout,
  createExpenditureFromCertificatePurchase,
  reverseIncomeExpenditure,
  syncCertificatePurchaseExpenditure,
  restoreLinkedBridgeExpenditure,
} = require('../utils/incomeBridge');
const {
  addMonthsClamped,
  calculateAccruedInterest,
  calculateNextPayoutDate,
  calculateTotalInterestEarned,
  generateAccrualTrajectory,
  deriveCertificateStatus,
} = require('../utils/interestAccrual');
const {
  calculatePeriodicInterest,
  calculateNextDuePayout,
  disburseCertificatePayout,
} = require('../jobs/certificatePayoutJob');

/**
 * Helper to enrich a certificate document with live on-demand accrual metrics.
 */
function enrichCertificate(certDoc) {
  const plain = certDoc.toObject ? certDoc.toObject() : { ...certDoc };
  const accrual = calculateAccruedInterest(plain);
  const nextPayout = calculateNextPayoutDate(plain);
  const totalEarned = calculateTotalInterestEarned(plain);
  const displayStatus = deriveCertificateStatus(plain);

  let maturity = plain.maturityDate ? new Date(plain.maturityDate) : null;
  if (!maturity && plain.startDate && plain.period) {
    maturity = addMonthsClamped(plain.startDate, Number(plain.period));
  }

  const now = new Date();
  const daysRemaining = maturity ? Math.ceil((maturity.getTime() - now.getTime()) / (1000 * 60 * 60 * 24)) : 0;

  const periodicInterest = calculatePeriodicInterest(plain);
  const { nextDue } = calculateNextDuePayout(plain);
  const isPayoutDue = Boolean(
    plain.status === 'active' &&
    !plain.autoReinvest &&
    nextDue &&
    nextDue <= now
  );

  return {
    ...plain,
    maturityDate: maturity,
    daysRemaining,
    displayStatus,
    accruedInterestInPiastres: accrual.accruedInterestInPiastres,
    accruedInterest: accrual.accruedInterest,
    daysElapsed: accrual.daysElapsed,
    dailyRate: accrual.dailyRate,
    nextPayoutDate: nextPayout,
    nextDuePayoutDate: nextDue,
    periodicInterest,
    isPayoutDue,
    totalInterestEarnedInPiastres: totalEarned.totalEarnedInPiastres,
    totalInterestEarned: totalEarned.totalEarned,
  };
}

// @route   GET api/certificates
// @desc    Get all active certificates enriched with live accrual and status
router.get('/', auth, validate({ query: listQuerySchema }), asyncHandler(async (req, res) => {
  const query = { user: req.effectiveUserId, deletedAt: null };
  const filterStatus = req.query.status;

  if (filterStatus && ['withdrawn'].includes(filterStatus)) {
    query.status = filterStatus;
  }

  const limit = clampListLimit(req.query.limit);
  const certificates = await Certificate.find(query).sort({ startDate: -1 }).limit(limit);
  let enrichedList = certificates.map(enrichCertificate);

  // If filtered by virtual or derived status
  if (filterStatus === 'maturing_soon') {
    enrichedList = enrichedList.filter((c) => c.displayStatus === 'maturing_soon');
  } else if (filterStatus === 'future') {
    enrichedList = enrichedList.filter((c) => c.displayStatus === 'future');
  } else if (filterStatus === 'matured') {
    enrichedList = enrichedList.filter((c) => c.displayStatus === 'matured');
  } else if (filterStatus === 'active') {
    enrichedList = enrichedList.filter((c) => c.displayStatus === 'active' || c.displayStatus === 'maturing_soon');
  }

  res.json(enrichedList);
}));

// @route   POST api/certificates
// @desc    Create a new certificate
router.post('/', auth, validate({ body: createSchema }), idempotency, asyncHandler(async (req, res) => {
  if (!req.canModify) {
    throw new ForbiddenError('Viewers have read-only access');
  }
  const validatedBody = getValidated(req, 'body');

  let maturityDate = validatedBody.maturityDate;
  let maturityDateDerived = false;
  if (!maturityDate && validatedBody.startDate && validatedBody.period) {
    maturityDate = addMonthsClamped(validatedBody.startDate, Number(validatedBody.period));
    maturityDateDerived = true;
  }

  const enriched = await executeInTransaction(async (session) => {
    const doc = new Certificate({
      ...validatedBody,
      maturityDate,
      maturityDateDerived,
      user: req.effectiveUserId,
      amountInPiastres: toPiastres(validatedBody.amount),
    });
    await doc.save({ session });
    await createExpenditureFromCertificatePurchase({
      certificate: doc,
      sourceAccount: validatedBody.sourceAccount,
      user: req.effectiveUserId,
      session,
    });
    const payload = enrichCertificate(doc);
    if (res.locals.completeIdempotency) {
      await res.locals.completeIdempotency(session, 201, payload);
    }
    return payload;
  }, { userId: req.effectiveUserId });

  invalidatePortfolioCache(req.effectiveUserId);
  res.status(201).json(enriched);
}));

// @route   POST api/certificates/payout-due
// @desc    Process all due interest payouts for the current user's active certificates
router.post('/payout-due', auth, idempotency, asyncHandler(async (req, res) => {
  if (!req.canModify) {
    throw new ForbiddenError('Viewers have read-only access');
  }

  const now = new Date();
  const endOfToday = new Date(now);
  endOfToday.setUTCHours(23, 59, 59, 999);

  const certificates = await Certificate.find({
    user: req.effectiveUserId,
    status: 'active',
    deletedAt: null,
    autoReinvest: { $ne: true },
  });

  const intervalMonthsMap = { monthly: 1, quarterly: 3, annually: 12 };
  let processedCount = 0;
  let totalDisbursedEgp = 0;
  const payouts = [];

  for (const cert of certificates) {
    try {
      const interval = (cert.payoutInterval || 'monthly').toLowerCase();
      const stepMonths = intervalMonthsMap[interval] || 1;
      const refDate = cert.lastPayoutDate ? new Date(cert.lastPayoutDate) : new Date(cert.startDate);
      let nextDue = addMonthsClamped(refDate, stepMonths);

      if (nextDue <= endOfToday) {
        const maturityDate = cert.maturityDate ? new Date(cert.maturityDate) : null;
        if (maturityDate && nextDue > maturityDate) {
          cert.status = 'matured';
          await cert.save();
          continue;
        }

        const payout = await disburseCertificatePayout(cert, { payoutDate: nextDue });
        if (payout && !payout.skipped) {
          processedCount += 1;
          totalDisbursedEgp = Number((totalDisbursedEgp + payout.amount).toFixed(2));
          payouts.push(payout);
        }
      }
    } catch (err) {
      logger.error({ module: 'certificates', certId: String(cert._id), err }, 'Error disbursing manual certificate payout');
    }
  }

  res.json({
    success: true,
    message: `Processed ${processedCount} due payout(s) totaling ${totalDisbursedEgp} EGP`,
    processedCount,
    totalDisbursedEgp,
    payouts,
  });
}));

// @route   GET api/certificates/:id
// @desc    Get a single certificate by ID enriched with live accrual and trajectory
router.get('/:id', auth, validate({ params: paramsSchema }), asyncHandler(async (req, res) => {
  const { id } = getValidated(req, 'params');
  const certificate = await Certificate.findOne({ _id: id, user: req.effectiveUserId, deletedAt: null });
  if (!certificate) {
    throw new NotFoundError('Certificate not found');
  }

  const enriched = enrichCertificate(certificate);
  const trajectory = generateAccrualTrajectory(certificate);

  res.json({
    ...enriched,
    trajectory,
  });
}));

// @route   GET api/certificates/:id/accrued-interest
// @desc    Get live accrued interest and next payout calculation
router.get('/:id/accrued-interest', auth, validate({ params: paramsSchema }), asyncHandler(async (req, res) => {
  const { id } = getValidated(req, 'params');
  const certificate = await Certificate.findOne({ _id: id, user: req.effectiveUserId, deletedAt: null });
  if (!certificate) {
    throw new NotFoundError('Certificate not found');
  }

  const accrual = calculateAccruedInterest(certificate);
  const nextPayout = calculateNextPayoutDate(certificate);
  const totalEarned = calculateTotalInterestEarned(certificate);
  const displayStatus = deriveCertificateStatus(certificate);

  res.json({
    certificateId: certificate._id,
    principal: certificate.amount,
    annualInterestRate: certificate.interest,
    status: certificate.status,
    displayStatus,
    ...accrual,
    nextPayoutDate: nextPayout,
    ...totalEarned,
  });
}));

// @route   POST api/certificates/:id/payout
// @desc    Manually process a periodic interest payout for a certificate
router.post('/:id/payout', auth, validate({ params: paramsSchema, body: payoutSchema }), idempotency, asyncHandler(async (req, res) => {
  if (!req.canModify) {
    throw new ForbiddenError('Viewers have read-only access');
  }
  const { id } = getValidated(req, 'params');
  const validatedBody = getValidated(req, 'body') || {};

  const certificate = await Certificate.findOne({ _id: id, user: req.effectiveUserId, deletedAt: null });
  if (!certificate) {
    throw new NotFoundError('Certificate not found');
  }

  if (certificate.status !== 'active') {
    throw new BadRequestError(`Cannot process payout for certificate with status "${certificate.status}"`);
  }

  if (certificate.autoReinvest) {
    throw new BadRequestError('Cannot process external payout for auto-reinvesting certificate');
  }

  const payout = await disburseCertificatePayout(certificate, {
    payoutDate: validatedBody.payoutDate,
    amount: validatedBody.amount,
    destinationAccount: validatedBody.destinationAccount || 'Bank',
    onBeforeCommit: res.locals.completeIdempotency
      ? async (session, payload) => {
          const responseBody = {
            success: true,
            message: `Interest payout of ${payload.amount} EGP processed successfully into ${payload.destinationAccount}`,
            payout: {
              certificateId: payload.certificateId,
              certificateName: payload.certificateName,
              amount: payload.amount,
              payoutDate: payload.payoutDate,
              destinationAccount: payload.destinationAccount,
              expenditureId: payload.expenditureId,
            },
            certificate: enrichCertificate(payload.certificate),
          };
          await res.locals.completeIdempotency(session, 200, responseBody);
        }
      : null,
  });

  if (payout && payout.skipped) {
    throw new ConflictError('Interest payout already disbursed for this cycle');
  }

  const updatedCert = payout.certificate || certificate;
  res.json({
    success: true,
    message: `Interest payout of ${payout.amount} EGP processed successfully into ${payout.destinationAccount}`,
    payout: {
      certificateId: payout.certificateId,
      certificateName: payout.certificateName,
      amount: payout.amount,
      payoutDate: payout.payoutDate,
      destinationAccount: payout.destinationAccount,
      expenditureId: payout.expenditureId,
    },
    certificate: enrichCertificate(updatedCert),
  });
}));

// @route   POST api/certificates/:id/withdraw
// @desc    Mark certificate as withdrawn with live payout impact recorded
router.post('/:id/withdraw', auth, validate({ params: paramsSchema, body: withdrawSchema }), idempotency, asyncHandler(async (req, res) => {
  if (!req.canModify) {
    throw new ForbiddenError('Viewers have read-only access');
  }
  const { id } = getValidated(req, 'params');
  const validatedBody = getValidated(req, 'body');

  const responseBody = await executeInTransaction(async (session) => {
    const doc = await withSession(Certificate.findOne({ _id: id, user: req.effectiveUserId, deletedAt: null }), session);
    if (!doc) {
      throw new NotFoundError('Certificate not found');
    }

    const withdrawalDate = validatedBody.withdrawalDate ? new Date(validatedBody.withdrawalDate) : new Date();
    const accrual = calculateAccruedInterest(doc, withdrawalDate);

    doc.status = 'withdrawn';
    doc.withdrawalDate = withdrawalDate;
    if (validatedBody.withdrawalReason) {
      doc.withdrawalReason = validatedBody.withdrawalReason;
    }

    await doc.save({ session });

    const principalInPiastres = doc.amountInPiastres || toPiastres(doc.amount);
    const earnedInterestInPiastres = accrual?.accruedInterestInPiastres || toPiastres(accrual?.accruedInterest || 0);
    const totalPayoutInPiastres = principalInPiastres + earnedInterestInPiastres;

    await createExpenditureFromCertificatePayout(
      doc,
      totalPayoutInPiastres,
      validatedBody.destinationAccount,
      req.effectiveUserId,
      session
    );

    const payload = {
      msg: 'Certificate marked as withdrawn',
      certificate: enrichCertificate(doc),
      accrualAtWithdrawal: accrual,
    };
    if (res.locals.completeIdempotency) {
      await res.locals.completeIdempotency(session, 200, payload);
    }
    return payload;
  }, { userId: req.effectiveUserId });

  invalidatePortfolioCache(req.effectiveUserId);

  res.json(responseBody);
}));

// @route   PUT api/certificates/:id
// @desc    Update a certificate
router.put('/:id', auth, validate({ params: paramsSchema, body: updateSchema }), asyncHandler(async (req, res) => {
  if (!req.canModify) {
    throw new ForbiddenError('Viewers have read-only access');
  }
  const { id } = getValidated(req, 'params');
  const validatedBody = getValidated(req, 'body');

  const certificate = await executeInTransaction(async (session) => {
    const existing = await withSession(Certificate.findOne({ _id: id, user: req.effectiveUserId, deletedAt: null }), session);
    if (!existing) {
      throw new NotFoundError('Certificate not found');
    }

    const updateData = { ...validatedBody };
    if (validatedBody.amount !== undefined) {
      updateData.amountInPiastres = toPiastres(validatedBody.amount);
    }
    if (validatedBody.maturityDate !== undefined) {
      updateData.maturityDateDerived = false;
    } else if (validatedBody.startDate !== undefined || validatedBody.period !== undefined) {
      const targetStartDate = validatedBody.startDate !== undefined ? validatedBody.startDate : existing.startDate;
      const targetPeriod = validatedBody.period !== undefined ? validatedBody.period : existing.period;
      if (existing.maturityDateDerived !== false) {
        updateData.maturityDate = addMonthsClamped(targetStartDate, Number(targetPeriod));
        updateData.maturityDateDerived = true;
      }
    }

    const updated = await Certificate.findOneAndUpdate(
      { _id: id, user: req.effectiveUserId, deletedAt: null },
      updateData,
      { new: true, runValidators: true, session }
    );
    if (updated.linkedPurchaseExpenditureId) {
      await syncCertificatePurchaseExpenditure({
        certificate: updated,
        updateData: validatedBody,
        user: req.effectiveUserId,
        session,
      });
    }

    return updated;
  }, { userId: req.effectiveUserId });

  invalidatePortfolioCache(req.effectiveUserId);
  res.json(enrichCertificate(certificate));
}));

// @route   DELETE api/certificates/:id
// @desc    Soft delete a certificate
router.delete('/:id', auth, validate({ params: paramsSchema }), asyncHandler(async (req, res) => {
  if (!req.canModify) {
    throw new ForbiddenError('Viewers have read-only access');
  }
  const { id } = getValidated(req, 'params');

  await executeInTransaction(async (session) => {
    const certificate = await withSession(Certificate.findOne({ _id: id, user: req.effectiveUserId, deletedAt: null }), session);
    if (!certificate) {
      throw new NotFoundError('Certificate not found');
    }
    // AUD2-FUNC-012: Reverse purchase, withdrawal, AND all periodic interest payout expenditures
    const reversedIds = new Set();
    if (certificate.linkedPurchaseExpenditureId) {
      reversedIds.add(certificate.linkedPurchaseExpenditureId.toString());
      await reverseIncomeExpenditure(certificate.linkedPurchaseExpenditureId, req.effectiveUserId, session);
    }
    if (certificate.linkedExpenditureId) {
      reversedIds.add(certificate.linkedExpenditureId.toString());
      await reverseIncomeExpenditure(certificate.linkedExpenditureId, req.effectiveUserId, session);
    }
    const linkedExps = await withSession(
      Expenditure.find({
        user: req.effectiveUserId,
        linkedCertificateId: certificate._id,
        deletedAt: null,
      }).sort({ date: -1, _id: -1 }),
      session
    );
    if (Array.isArray(linkedExps)) {
      for (const exp of linkedExps) {
        if (!reversedIds.has(exp._id.toString())) {
          reversedIds.add(exp._id.toString());
          await reverseIncomeExpenditure(exp._id, req.effectiveUserId, session);
        }
      }
    }
    await certificate.softDelete(session);
  }, { userId: req.effectiveUserId });

  invalidatePortfolioCache(req.effectiveUserId);
  res.json({ msg: 'Certificate deleted successfully' });
}));

// @route   POST api/certificates/:id/restore
// @desc    Restore a soft-deleted certificate
router.post('/:id/restore', auth, validate({ params: paramsSchema }), asyncHandler(async (req, res) => {
  if (!req.canModify) {
    throw new ForbiddenError('Viewers have read-only access');
  }
  const { id } = getValidated(req, 'params');

  const certificate = await executeInTransaction(async (session) => {
    const doc = await withSession(Certificate.findOne({ _id: id, user: req.effectiveUserId, deletedAt: { $ne: null } }), session);
    if (!doc) {
      throw new NotFoundError('Soft-deleted certificate not found');
    }
    const prevPurchaseId = doc.linkedPurchaseExpenditureId;
    const prevWithdrawalId = doc.linkedExpenditureId;

    doc.linkedPurchaseExpenditureId = null;
    if (doc.status === 'withdrawn') {
      doc.linkedExpenditureId = null;
    }
    await doc.restore(session);

    // 1. Recreate purchase outflow expenditure
    await createExpenditureFromCertificatePurchase({
      certificate: doc,
      sourceAccount: doc.sourceAccount,
      user: req.effectiveUserId,
      session,
    });

    // 2. AUD2-FUNC-012: Restore all soft-deleted periodic interest payout expenditures chronologically (preserving payoutKey)
    const excludedIds = [prevPurchaseId, prevWithdrawalId].filter(Boolean);
    const interestFilter = {
      user: req.effectiveUserId,
      linkedCertificateId: doc._id,
      deletedAt: { $ne: null },
      ...(excludedIds.length > 0 ? { _id: { $nin: excludedIds } } : {}),
    };
    const deletedInterestExps = await withSession(
      Expenditure.find(interestFilter).sort({ date: 1, _id: 1 }),
      session
    );
    if (Array.isArray(deletedInterestExps)) {
      for (const exp of deletedInterestExps) {
        await restoreLinkedBridgeExpenditure(exp, req.effectiveUserId, session);
      }
    }

    // 3. AUD2-FUNC-012: Recreate withdrawal payout if restoring a withdrawn certificate
    if (doc.status === 'withdrawn') {
      let payoutPiastres = doc.amountInPiastres || toPiastres(doc.amount);
      let destinationAccount = 'Bank';
      if (prevWithdrawalId) {
        const prevWithdrawal = await withSession(
          Expenditure.findOne({ _id: prevWithdrawalId, user: req.effectiveUserId, deletedAt: { $ne: null } }),
          session
        );
        if (prevWithdrawal) {
          payoutPiastres = prevWithdrawal.transactionValueInPiastres || toPiastres(prevWithdrawal.transactionValue) || payoutPiastres;
          destinationAccount = prevWithdrawal.paymentMethod || destinationAccount;
        }
      }
      await createExpenditureFromCertificatePayout(
        doc,
        payoutPiastres,
        destinationAccount,
        req.effectiveUserId,
        session
      );
    }

    return doc;
  }, { userId: req.effectiveUserId });

  invalidatePortfolioCache(req.effectiveUserId);
  res.json({ msg: 'Certificate restored successfully', certificate: enrichCertificate(certificate) });
}));

module.exports = router;
