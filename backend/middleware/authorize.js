// backend/middleware/authorize.js

/**
 * Middleware to block delegated sessions from account-level security,
 * profile, delegation-management, or administrative mutations.
 */
const blockDelegatedSession = (req, res, next) => {
  if (req.user?.isDelegatedSession === true) {
    return res.status(403).json({
      success: false,
      message: 'Delegated sessions cannot perform account security or profile mutations',
      msg: 'Delegated sessions cannot perform account security or profile mutations',
    });
  }
  next();
};

/**
 * Middleware to enforce Role-Based Access Control (RBAC).
 *
 * @param {string[]|string} roles - Array of allowed role strings or single role string
 */
const authorize = (roles = []) => {
  const allowedRoles = Array.isArray(roles) ? roles : [roles];

  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        message: 'Unauthorized',
        msg: 'Unauthorized',
      });
    }

    if (allowedRoles.includes('admin') && req.user.isDelegatedSession === true) {
      return res.status(403).json({
        success: false,
        message: 'Forbidden: Delegated sessions cannot access admin endpoints',
        msg: 'Forbidden: Delegated sessions cannot access admin endpoints',
      });
    }

    if (allowedRoles.length > 0 && !allowedRoles.includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        message: 'Forbidden: Insufficient permissions',
        msg: 'Forbidden: Insufficient permissions',
      });
    }

    next();
  };
};

authorize.blockDelegatedSession = blockDelegatedSession;
authorize.authorize = authorize;

module.exports = authorize;
