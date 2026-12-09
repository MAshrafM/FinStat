// backend/routes/lendingPersons.js
const express = require('express');
const router = express.Router();
const mongoose = require('mongoose');
const Person = require('../models/Person');
const Loan = require('../models/Loan');
const { getPersonAggregate } = require('../services/lendingService');
const auth = require('../middleware/auth');
const validate = require('../middleware/validate');
const idempotency = require('../middleware/idempotency');
const asyncHandler = require('../utils/asyncHandler');
const { executeInTransaction } = require('../utils/ledgerHelpers');
const { NotFoundError, ForbiddenError, BadRequestError } = require('../utils/errors');
const { getValidated } = require('../utils/requestHelpers');
const { paramsIdSchema } = require('../validationSchemas/commonSchemas');
const {
  createPersonSchema,
  updatePersonSchema,
  queryPersonSchema,
} = require('../validationSchemas/lendingSchemas');

// Helper to check write permissions
const checkCanModify = (req) => {
  const role = req.user?.role || 'viewer';
  if (role === 'viewer') {
    throw new ForbiddenError('Viewers are not permitted to modify lending records');
  }
};

// @route   POST /api/lending/persons
// @desc    Create a new person for lending tracking
router.post(
  '/',
  auth,
  validate({ body: createPersonSchema }),
  idempotency,
  asyncHandler(async (req, res) => {
    checkCanModify(req);
    const body = getValidated(req, 'body');

    const person = await executeInTransaction(async (session) => {
      const [created] = await Person.create(
        [
          {
            user: req.effectiveUserId,
            name: body.name,
            note: body.note || '',
          },
        ],
        { session }
      );
      if (res.locals.completeIdempotency) {
        await res.locals.completeIdempotency(session, 201, { success: true, data: created });
      }
      return created;
    }, { userId: req.effectiveUserId, acquireLedgerLock: false });

    res.status(201).json({
      success: true,
      data: person,
    });
  })
);

// @route   GET /api/lending/persons
// @desc    List persons with computed active debt and loan count
router.get(
  '/',
  auth,
  validate({ query: queryPersonSchema }),
  asyncHandler(async (req, res) => {
    const { page, limit, sortBy, sortOrder, search } = getValidated(req, 'query');
    const userObjectId = new mongoose.Types.ObjectId(req.effectiveUserId);
    const matchFilter = { user: userObjectId, deletedAt: null };

    if (search) {
      matchFilter.name = { $regex: search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };
    }

    const dir = sortOrder === 'asc' ? 1 : -1;
    let sortStage;
    if (sortBy === 'totalOwed') {
      sortStage = { totalOwedInPiastres: dir, _id: 1 };
    } else if (sortBy === 'createdAt') {
      sortStage = { createdAt: dir, _id: 1 };
    } else {
      sortStage = { _sortName: dir, _id: 1 };
    }

    const skip = (page - 1) * limit;

    // Phase A2-4b (AUD2-DB-018): Single $lookup + $facet aggregation so pagination runs in MongoDB
    const [aggResult] = await Person.aggregate([
      { $match: matchFilter },
      {
        $lookup: {
          from: Loan.collection.name,
          let: { personId: '$_id' },
          pipeline: [
            {
              $match: {
                $expr: { $eq: ['$person', '$$personId'] },
                user: userObjectId,
                deletedAt: null,
              },
            },
            {
              $project: {
                status: 1,
                balanceInPiastres: {
                  $subtract: [
                    {
                      $sum: {
                        $map: {
                          input: {
                            $filter: {
                              input: { $ifNull: ['$transactions', []] },
                              as: 't',
                              cond: { $eq: ['$$t.type', 'borrow'] },
                            },
                          },
                          as: 'b',
                          in: { $ifNull: ['$$b.amountInPiastres', 0] },
                        },
                      },
                    },
                    {
                      $sum: {
                        $map: {
                          input: {
                            $filter: {
                              input: { $ifNull: ['$transactions', []] },
                              as: 't',
                              cond: { $eq: ['$$t.type', 'repay'] },
                            },
                          },
                          as: 'r',
                          in: { $ifNull: ['$$r.amountInPiastres', 0] },
                        },
                      },
                    },
                  ],
                },
              },
            },
          ],
          as: '_loans',
        },
      },
      {
        $addFields: {
          loanCount: { $size: '$_loans' },
          activeLoanCount: {
            $size: {
              $filter: {
                input: '$_loans',
                as: 'l',
                cond: {
                  $and: [
                    { $eq: ['$$l.status', 'Active'] },
                    { $gt: ['$$l.balanceInPiastres', 0] },
                  ],
                },
              },
            },
          },
          totalOwedInPiastres: {
            $sum: {
              $map: {
                input: {
                  $filter: {
                    input: '$_loans',
                    as: 'l',
                    cond: {
                      $and: [
                        { $eq: ['$$l.status', 'Active'] },
                        { $gt: ['$$l.balanceInPiastres', 0] },
                      ],
                    },
                  },
                },
                as: 'al',
                in: '$$al.balanceInPiastres',
              },
            },
          },
          _sortName: { $toLower: '$name' },
        },
      },
      { $sort: sortStage },
      { $project: { _loans: 0, _sortName: 0 } },
      {
        $facet: {
          metadata: [{ $count: 'total' }],
          data: [{ $skip: skip }, { $limit: limit }],
        },
      },
    ]);

    const total = aggResult?.metadata?.[0]?.total || 0;
    const paginated = aggResult?.data || [];

    res.status(200).json({
      success: true,
      data: paginated,
      pagination: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit) || 1,
      },
    });
  })
);

// @route   GET /api/lending/persons/:id
// @desc    Get person detail with associated loans and debt aggregation
router.get(
  '/:id',
  auth,
  validate({ params: paramsIdSchema }),
  asyncHandler(async (req, res) => {
    const { id } = getValidated(req, 'params');
    const person = await Person.findOne({
      _id: id,
      user: req.effectiveUserId,
      deletedAt: null,
    }).lean();

    if (!person) {
      throw new NotFoundError('Person not found');
    }

    const loans = await Loan.find({
      user: req.effectiveUserId,
      person: id,
      deletedAt: null,
    })
      .sort({ createdAt: -1 })
      .lean();

    const aggregate = await getPersonAggregate(req.effectiveUserId, id);

    res.status(200).json({
      success: true,
      data: {
        person,
        loans,
        aggregate,
      },
    });
  })
);

// @route   PUT /api/lending/persons/:id
// @desc    Update person name and note
router.put(
  '/:id',
  auth,
  validate({ params: paramsIdSchema, body: updatePersonSchema }),
  asyncHandler(async (req, res) => {
    checkCanModify(req);
    const { id } = getValidated(req, 'params');
    const body = getValidated(req, 'body');

    const person = await Person.findOne({
      _id: id,
      user: req.effectiveUserId,
      deletedAt: null,
    });

    if (!person) {
      throw new NotFoundError('Person not found');
    }

    if (body.name !== undefined) person.name = body.name;
    if (body.note !== undefined) person.note = body.note;

    await person.save();

    res.status(200).json({
      success: true,
      data: person,
    });
  })
);

// @route   DELETE /api/lending/persons/:id
// @desc    Soft delete person (blocks if active loan has positive balance)
router.delete(
  '/:id',
  auth,
  validate({ params: paramsIdSchema }),
  asyncHandler(async (req, res) => {
    checkCanModify(req);
    const { id } = getValidated(req, 'params');

    // AUD2-DB-009: Atomically block positive-balance loans and cascade soft-delete settled/zero-balance loans
    await executeInTransaction(async (session) => {
      const person = await Person.findOne({
        _id: id,
        user: req.effectiveUserId,
        deletedAt: null,
      }).session(session);

      if (!person) {
        throw new NotFoundError('Person not found');
      }

      const personLoans = await Loan.find({
        user: req.effectiveUserId,
        person: id,
        deletedAt: null,
      }).session(session);

      for (const l of personLoans) {
        if (l.status === 'Active') {
          const borrowed = (l.transactions || [])
            .filter((t) => t.type === 'borrow')
            .reduce((sum, t) => sum + (t.amountInPiastres || 0), 0);
          const repaid = (l.transactions || [])
            .filter((t) => t.type === 'repay')
            .reduce((sum, t) => sum + (t.amountInPiastres || 0), 0);
          if (borrowed - repaid > 0) {
            throw new BadRequestError('Cannot delete person with active outstanding balance');
          }
        }
      }

      for (const l of personLoans) {
        await l.softDelete(session);
      }

      await person.softDelete(session);
    }, { userId: req.effectiveUserId });

    res.status(200).json({
      success: true,
      message: 'Person deleted successfully',
    });
  })
);

module.exports = router;
