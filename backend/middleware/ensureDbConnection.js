// backend/middleware/ensureDbConnection.js
const mongoose = require('mongoose');
const connectDB = require('../config/db');
const { logger } = require('../utils/logger');

/**
 * Ensures an active MongoDB connection before executing `/api/*` route handlers
 * (critical for Vercel serverless cold starts and idle socket reclamation).
 * Exempts `/health` so `GET /api/health` owns its own liveness/ping response.
 */
const ensureDbConnection = async (req, res, next) => {
  if (/^\/health\/?$/.test(req.path)) {
    return next();
  }

  if (mongoose.connection && mongoose.connection.readyState === 1) {
    return next();
  }

  try {
    await connectDB();
    return next();
  } catch (err) {
    logger.error(
      { err, requestId: req.requestId, path: req.originalUrl },
      'Database connection unavailable'
    );
    return res.status(503).json({
      success: false,
      message: 'Database temporarily unavailable',
      msg: 'Database temporarily unavailable',
      statusCode: 503,
    });
  }
};

module.exports = ensureDbConnection;
