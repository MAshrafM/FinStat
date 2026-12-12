// backend/routes/notifications.js
const express = require('express');
const router = express.Router();
const auth = require('../middleware/auth');
const validate = require('../middleware/validate');
const asyncHandler = require('../utils/asyncHandler');
const { upcomingNotificationsQuerySchema } = require('../validationSchemas/goalSchemas');
const { getUpcomingNotifications } = require('../services/notificationService');

// GET /api/notifications/upcoming?days=7
router.get(
  '/upcoming',
  auth,
  validate({ query: upcomingNotificationsQuerySchema }),
  asyncHandler(async (req, res) => {
    const days = req.query.days;
    const data = await getUpcomingNotifications(req.effectiveUserId, days);
    res.json({ success: true, data });
  })
);

module.exports = router;
