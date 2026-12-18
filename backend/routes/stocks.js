// backend/routes/stocks.js
const express = require('express');
const router = express.Router();
const auth = require('../middleware/auth');
const validate = require('../middleware/validate');
const idempotency = require('../middleware/idempotency');
const asyncHandler = require('../utils/asyncHandler');
const { getValidated } = require('../utils/requestHelpers');
const { tickerParamsSchema, watchlistAddBodySchema } = require('../validationSchemas/stockSchemas');
const {
  getWatchlist,
  addWatchlistTicker,
  removeWatchlistTicker,
  getStockTrendsOverview,
  getStockTickerDetail,
} = require('../services/stockAnalyticsService');

router.use(auth);

// Static routes MUST be mounted before /:ticker/history
router.get(
  '/trends',
  asyncHandler(async (req, res) => {
    const data = await getStockTrendsOverview(req.effectiveUserId);
    res.json(data);
  })
);

router.get(
  '/watchlist',
  asyncHandler(async (req, res) => {
    const items = await getWatchlist(req.effectiveUserId);
    res.json({ data: items });
  })
);

router.post(
  '/watchlist',
  validate({ body: watchlistAddBodySchema }),
  idempotency,
  asyncHandler(async (req, res) => {
    const body = getValidated(req, 'body');
    const item = await addWatchlistTicker({
      userId: req.effectiveUserId,
      ticker: body.ticker,
      notes: body.notes,
      canModify: req.canModify,
    });
    res.status(201).json({ data: item });
  })
);

router.delete(
  '/watchlist/:ticker',
  validate({ params: tickerParamsSchema }),
  asyncHandler(async (req, res) => {
    const { ticker } = getValidated(req, 'params');
    await removeWatchlistTicker({
      userId: req.effectiveUserId,
      ticker,
      canModify: req.canModify,
    });
    res.json({ success: true });
  })
);

router.get(
  '/:ticker/history',
  validate({ params: tickerParamsSchema }),
  asyncHandler(async (req, res) => {
    const { ticker } = getValidated(req, 'params');
    const data = await getStockTickerDetail(req.effectiveUserId, ticker);
    res.json(data);
  })
);

module.exports = router;
