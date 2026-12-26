// backend/server.js
const { validateEnv } = require('./config/envValidator');
// Validate startup environment variables
if (process.env.NODE_ENV !== 'test') {
  validateEnv();
}

// Import the Express library
const express = require('express');
const crypto = require('crypto');
const mongoose = require('mongoose');
const helmet = require('helmet');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const connectDB = require('./config/db'); // Import the DB connection function
const { verifyTransactionSupport } = require('./config/verifyTransactionSupport');
const errorHandler = require('./middleware/errorHandler');
const ensureDbConnection = require('./middleware/ensureDbConnection');
const { maintenanceWriteFreezeMiddleware } = require('./middleware/maintenanceMode');
const { globalApiRateLimiter } = require('./middleware/rateLimiter');
const { NotFoundError } = require('./utils/errors');
const { seedDefaultTaxAndInsurance } = require('./utils/seedTaxAndInsurance');
const { corsOptions } = require('./utils/originValidator');
const { logger } = require('./utils/logger');
const packageJson = require('./package.json');
const APP_VERSION = packageJson.version || '1.0.0';

// Create an instance of an Express application
const app = express();

// Trust reverse proxy (Vercel / Nginx) for accurate client IP resolution in rate limiting
app.set('trust proxy', 1);

// Mount Helmet security headers (disabling CORP to permit cross-origin assets if needed)
app.use(helmet({ crossOriginResourcePolicy: false }));

// Attach X-Request-Id for end-to-end log correlation
const SAFE_REQUEST_ID_REGEX = /^[A-Za-z0-9._-]{1,128}$/;
app.use((req, res, next) => {
  const incomingId = req.headers['x-request-id'];
  const requestId =
    typeof incomingId === 'string' && SAFE_REQUEST_ID_REGEX.test(incomingId.trim())
      ? incomingId.trim()
      : crypto.randomUUID();
  req.requestId = requestId;
  res.setHeader('X-Request-Id', requestId);

  const startTime = Date.now();
  res.on('finish', () => {
    const isAuthRoute = req.originalUrl && req.originalUrl.startsWith('/api/auth');
    if (isAuthRoute || res.statusCode >= 400) {
      const level = res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info';
      logger[level](
        {
          requestId,
          method: req.method,
          path: (req.originalUrl || req.path || '').split('?')[0],
          statusCode: res.statusCode,
          durationMs: Date.now() - startTime,
        },
        'HTTP request completed'
      );
    }
  });
  next();
});

// Strict CORS via shared origin validator (aligned with CSRF verifyRefreshOrigin)
app.use(cors(corsOptions));
// This allows us to accept JSON data in the body of requests
app.use(express.json());
// Parse cookies BEFORE route mounts so verifyRefreshOrigin & auth routes can inspect req.cookies
app.use(cookieParser());

// Define a simple test route
app.get('/', (req, res) => res.send('API Running'));

// Continuous maintenance write-freeze gate (must run BEFORE DB-backed rate limiters & routes — Audit v3 R6b-2)
app.use('/api', maintenanceWriteFreezeMiddleware);
// Ensure active MongoDB connection before executing /api/* routes (exempts /api/health)
app.use('/api', ensureDbConnection);
// Baseline global API rate limiter in production (exempts /api/health, fails open on store error)
app.use('/api', globalApiRateLimiter);

// ROUTES
app.use('/api/users', require('./routes/users'));
app.use('/api/paychecks', require('./routes/paychecks'));
app.use('/api/salary-profiles', require('./routes/salaryProfiles'));
app.use('/api/salary-profile', require('./routes/salaryProfiles')); // backward compatible route
app.use('/api/social-insurance', require('./routes/socialInsurance'));
app.use('/api/tax-brackets', require('./routes/taxBrackets'));
app.use('/api/expenditures', require('./routes/expenditures'));
app.use('/api/trades', require('./routes/trade'));
app.use('/api/corporate-actions', require('./routes/corporateActions'));
app.use('/api/mutual-funds', require('./routes/mutualFundTrades'));
app.use('/api/golds', require('./routes/golds'));
app.use('/api/certificates', require('./routes/certificates'));
app.use('/api/auth', require('./routes/auth'));
app.use('/api/currency', require('./routes/currency'));
app.use('/api/credit-cards', require('./routes/creditCards'));
app.use('/api/admin', require('./routes/admin'));
app.use('/api/admin/backup', require('./routes/backup'));
app.use('/api/export', require('./routes/export'));
app.use('/api/portfolio', require('./routes/portfolio'));
app.use('/api/real-estates', require('./routes/realEstates'));
app.use('/api/categorization-rules', require('./routes/categorizationRules'));
app.use('/api/recurring-suggestions', require('./routes/recurringSuggestions'));
app.use('/api/budgets', require('./routes/budgets'));
app.use('/api/categories', require('./routes/categories'));
app.use('/api/debt-payoff', require('./routes/debtPayoff'));
app.use('/api/jobs', require('./routes/jobs'));
app.use('/api/reports', require('./routes/reports'));
app.use('/api/lending/persons', require('./routes/lendingPersons'));
app.use('/api/lending', require('./routes/lendingLoans'));
app.use('/api/dashboard', require('./routes/dashboard'));
app.use('/api/notifications', require('./routes/notifications'));
app.use('/api/goals', require('./routes/goals'));
app.use('/api/fractional-real-estate', require('./routes/fractionalRealEstate'));
app.use('/api/bank-accounts', require('./routes/bankAccounts'));
app.use('/api/analytics', require('./routes/analytics'));
app.use('/api/stocks', require('./routes/stocks'));
app.use('/api/sms-ingest', require('./routes/smsIngest'));


let serverInstance = null;
let isShuttingDown = false;

const HEALTH_PING_TIMEOUT_MS = 2000;

async function pingDatabase(timeoutMs = HEALTH_PING_TIMEOUT_MS) {
  let timer = null;
  try {
    const pingPromise = mongoose.connection.db.admin().ping();
    const timeoutPromise = new Promise((_, reject) => {
      timer = setTimeout(() => {
        reject(new Error(`Database ping timed out after ${timeoutMs}ms`));
      }, timeoutMs);
      if (typeof timer.unref === 'function') timer.unref();
    });
    await Promise.race([pingPromise, timeoutPromise]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// Deep health check endpoint for uptime monitors and load balancers (unauthenticated)
app.get('/api/health', async (req, res) => {
  const basePayload = {
    uptime: process.uptime(),
    timestamp: new Date().toISOString(),
    version: APP_VERSION,
  };

  if (isShuttingDown) {
    return res.status(503).json({
      status: 'DOWN',
      db: 'disconnected',
      reason: 'shutting_down',
      ...basePayload,
    });
  }

  if (mongoose.connection.readyState !== 1) {
    // On a cold Vercel serverless worker, establish the cached connection before pinging.
    if (process.env.VERCEL && process.env.NODE_ENV !== 'test') {
      try {
        await connectDB();
      } catch (err) {
        return res.status(503).json({
          status: 'DOWN',
          db: 'disconnected',
          reason: err.message || 'connect_failed',
          ...basePayload,
        });
      }
    } else {
      return res.status(503).json({
        status: 'DOWN',
        db: 'disconnected',
        reason: 'not_connected',
        ...basePayload,
      });
    }
  }

  if (mongoose.connection.readyState !== 1 || !mongoose.connection.db) {
    return res.status(503).json({
      status: 'DOWN',
      db: 'disconnected',
      reason: 'not_connected',
      ...basePayload,
    });
  }

  try {
    await pingDatabase(HEALTH_PING_TIMEOUT_MS);
    return res.status(200).json({
      status: 'UP',
      db: 'connected',
      ...basePayload,
    });
  } catch (err) {
    logger.warn({ err, requestId: req.requestId }, 'Health check database ping failed');
    return res.status(503).json({
      status: 'DOWN',
      db: 'disconnected',
      reason: err.message || 'ping_failed',
      ...basePayload,
    });
  }
});

// 404 handler specifically scoped to unmatched /api routes
app.use('/api', (req, res, next) => {
  next(new NotFoundError(`API endpoint ${req.originalUrl} not found`));
});

// Centralized error handling middleware (must be registered after all routes)
app.use(errorHandler);

/**
 * Graceful process shutdown handler
 * Closes active HTTP server connections and Mongoose database connection cleanly within timeout boundary
 */
async function gracefulShutdown(signal, options = {}) {
  const {
    server = serverInstance,
    mongooseInstance = mongoose,
    timeoutMs = 5000,
    exitProcess = true,
    onTimeout = null,
  } = options;

  isShuttingDown = true;
  logger.info({ signal }, 'Initiating graceful shutdown');

  let timerHandle = null;
  let timedOut = false;

  const timeoutPromise = new Promise((resolve) => {
    timerHandle = setTimeout(() => {
      timedOut = true;
      logger.error({ timeoutMs }, 'Graceful shutdown timed out; forcing exit');
      if (typeof onTimeout === 'function') onTimeout();
      if (exitProcess) {
        process.exit(1);
      } else {
        resolve({ timedOut: true });
      }
    }, timeoutMs);
    timerHandle.unref();
  });

  const shutdownActions = async () => {
    try {
      if (server && typeof server.close === 'function') {
        await new Promise((resolve, reject) => {
          server.close((err) => (err ? reject(err) : resolve()));
        });
        logger.info('HTTP server closed successfully');
      }

      if (mongooseInstance && mongooseInstance.connection.readyState !== 0) {
        await mongooseInstance.connection.close(false);
        logger.info('MongoDB connection closed cleanly');
      }
      return { timedOut: false };
    } catch (err) {
      logger.error({ err }, 'Error during graceful shutdown');
      throw err;
    }
  };

  try {
    const outcome = await Promise.race([shutdownActions(), timeoutPromise]);
    if (timerHandle) clearTimeout(timerHandle);

    if (outcome && outcome.timedOut) {
      return outcome;
    }

    if (!timedOut && exitProcess) {
      process.exit(0);
    }
    if (!exitProcess) {
      isShuttingDown = false;
    }
    return outcome;
  } catch (err) {
    if (timerHandle) clearTimeout(timerHandle);
    if (!exitProcess) {
      isShuttingDown = false;
    }
    if (exitProcess) process.exit(1);
    throw err;
  }
}

// Attach process signal and uncaught error listeners (Phase A2-5a: AUD2-BE-003)
if (process.env.NODE_ENV !== 'test') {
  process.on('unhandledRejection', (reason) => {
    logger.error({ err: reason }, 'Unhandled Promise Rejection');
  });
  process.on('uncaughtException', (err) => {
    logger.fatal({ err }, 'Uncaught Exception');
    if (!process.env.VERCEL) {
      process.exit(1);
    }
  });
}

if (require.main === module && process.env.NODE_ENV !== 'test') {
  process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
  process.on('SIGINT', () => gracefulShutdown('SIGINT'));
}

// Server startup orchestration (standalone mode only; serverless connects lazily via ensureDbConnection)
async function startServer() {
  try {
    await connectDB();
    await verifyTransactionSupport(mongoose, { allowTransientFailure: true });
    await seedDefaultTaxAndInsurance();
    const categoriesRouter = require('./routes/categories');
    if (categoriesRouter.seedSystemCategories) {
      await categoriesRouter.seedSystemCategories();
    }

    if (require.main === module) {
      const { initRecurringCron } = require('./jobs/recurringJob');
      initRecurringCron();

      const PORT = process.env.PORT || 5000;
      serverInstance = app.listen(PORT, () => {
        logger.info({ port: Number(PORT) }, 'Server listening');
      });
    }
  } catch (err) {
    logger.error({ err }, 'Database connection or startup verification failed');
    if (require.main === module && process.env.NODE_ENV !== 'test' && !process.env.VERCEL) {
      process.exit(1);
    }
    throw err;
  }
}

if (require.main === module && process.env.NODE_ENV !== 'test' && !process.env.VERCEL) {
  startServer();
}

app.gracefulShutdown = gracefulShutdown;
app.startServer = startServer;
app.getServer = () => serverInstance;

module.exports = app;
module.exports.startServer = startServer;
module.exports.gracefulShutdown = gracefulShutdown;
module.exports.getServer = () => serverInstance;
