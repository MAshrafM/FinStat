// frontend/src/context/AuthContext.js
import React, { createContext, useContext, useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { logoutUser as apiLogoutUser } from '../services/authService';
import { switchAccountApi } from '../services/userService';
import { clearMFPriceCache } from './MFContext';

const clearUserScopedCaches = () => {
  clearMFPriceCache();
  if (typeof window !== 'undefined' && window.sessionStorage) {
    try {
      window.sessionStorage.clear();
    } catch {
      // Ignore storage access errors in restricted contexts
    }
  }
};

const AUTH_CHANGE_EVENT = 'app:auth-change';

export const AuthContext = createContext(null);

/**
 * Safely parses the stored user object from localStorage.
 */
export const getStoredUser = () => {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const raw = localStorage.getItem('user');
    return raw ? JSON.parse(raw) : null;
  } catch (err) {
    console.error('[AuthContext] Failed to parse stored user:', err);
    return null;
  }
};

/**
 * Safely reads the access token from localStorage.
 */
export const getStoredToken = () => {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  return localStorage.getItem('token') || null;
};

/**
 * Dispatches an in-tab auth change notification event.
 */
export const dispatchAuthChange = (user) => {
  if (typeof window !== 'undefined' && window.dispatchEvent) {
    window.dispatchEvent(new CustomEvent(AUTH_CHANGE_EVENT, { detail: { user } }));
  }
};

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(getStoredUser);
  const [token, setToken] = useState(getStoredToken);

  // Fail-closed role diagnostics & computation
  if (user && !user.role) {
    console.warn('[AuthContext] User has no role — defaulting to viewer. This may indicate corrupted localStorage.');
  }

  const role = user?.role || 'viewer';
  const canModify = role === 'admin' || role === 'manager';
  const isViewer = role === 'viewer';
  const isAdmin = role === 'admin';
  const isManager = role === 'manager';
  const isAuthenticated = Boolean(token && user);

  // FEAT-009 Delegated account switching state
  const isDelegatedSession = Boolean(user?.isDelegatedSession || user?.delegatedFrom);
  const originalUser = user?.delegatedFrom || null;

  const prevUserIdRef = useRef(user?.id || user?._id || null);

  // Login handler
  const login = useCallback((newToken, newUser) => {
    const nextUserId = newUser?.id || newUser?._id || null;
    if (prevUserIdRef.current && prevUserIdRef.current !== nextUserId) {
      clearUserScopedCaches();
    }
    prevUserIdRef.current = nextUserId;
    if (typeof window !== 'undefined' && window.localStorage) {
      if (newToken) localStorage.setItem('token', newToken);
      if (newUser) localStorage.setItem('user', JSON.stringify(newUser));
    }
    setToken(newToken || null);
    setUser(newUser || null);
    dispatchAuthChange(newUser || null);
  }, []);

  // Switch account context (FEAT-009)
  const switchAccount = useCallback(async (targetUserId) => {
    const res = await switchAccountApi(targetUserId);
    if (res && res.token && res.user) {
      login(res.token, res.user);
      return res;
    }
    return res;
  }, [login]);

  // Switch back to primary account (FEAT-009)
  const switchBackToPrimary = useCallback(async () => {
    if (!originalUser) {
      throw new Error('No active delegated session to return from');
    }
    return switchAccount(originalUser);
  }, [originalUser, switchAccount]);

  // Logout handler
  const logout = useCallback(async () => {
    try {
      await apiLogoutUser();
    } catch (e) {
      // Ignore API logout failures during client cleanup
    } finally {
      clearUserScopedCaches();
      prevUserIdRef.current = null;
      if (typeof window !== 'undefined' && window.localStorage) {
        localStorage.removeItem('token');
        localStorage.removeItem('user');
        localStorage.removeItem('refreshToken');
      }
      setToken(null);
      setUser(null);
      dispatchAuthChange(null);
    }
  }, []);

  // Profile / user update handler
  const updateUser = useCallback((userData) => {
    setUser((prev) => {
      const merged = { ...(prev || {}), ...userData };
      if (typeof window !== 'undefined' && window.localStorage) {
        localStorage.setItem('user', JSON.stringify(merged));
      }
      dispatchAuthChange(merged);
      return merged;
    });
  }, []);

  // Synchronize with cross-tab (storage) and in-tab (app:auth-change) events
  useEffect(() => {
    const handleStorage = (event) => {
      if (event.key === 'user' || event.key === 'token' || event.key === null) {
        setUser(getStoredUser());
        setToken(getStoredToken());
      }
    };

    const handleAuthChange = (event) => {
      if (event.detail && event.detail.user !== undefined) {
        if (event.detail.user === null) {
          clearUserScopedCaches();
          prevUserIdRef.current = null;
          setUser(null);
          setToken(null);
        } else {
          const nextUserId = event.detail.user?.id || event.detail.user?._id || null;
          if (prevUserIdRef.current && prevUserIdRef.current !== nextUserId) {
            clearUserScopedCaches();
          }
          prevUserIdRef.current = nextUserId;
          setUser(event.detail.user);
          setToken(getStoredToken());
        }
      }
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('storage', handleStorage);
      window.addEventListener(AUTH_CHANGE_EVENT, handleAuthChange);
      return () => {
        window.removeEventListener('storage', handleStorage);
        window.removeEventListener(AUTH_CHANGE_EVENT, handleAuthChange);
      };
    }
  }, []);

  const value = useMemo(
    () => ({
      user,
      token,
      role,
      canModify,
      isViewer,
      isAdmin,
      isManager,
      isAuthenticated,
      isDelegatedSession,
      originalUser,
      login,
      logout,
      updateUser,
      switchAccount,
      switchBackToPrimary,
    }),
    [
      user,
      token,
      role,
      canModify,
      isViewer,
      isAdmin,
      isManager,
      isAuthenticated,
      isDelegatedSession,
      originalUser,
      login,
      logout,
      updateUser,
      switchAccount,
      switchBackToPrimary,
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

/**
 * Hook to access the full authentication context.
 */
export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};

/**
 * Lightweight hook returning permission booleans and role.
 * Includes graceful fallback to localStorage when rendered outside AuthProvider.
 */
export const useCanModify = () => {
  const context = useContext(AuthContext);
  if (context) {
    return {
      canModify: context.canModify,
      isViewer: context.isViewer,
      isAdmin: context.isAdmin,
      isManager: context.isManager,
      role: context.role,
    };
  }

  // Graceful fallback for components rendered outside AuthProvider (e.g. unit tests)
  const user = getStoredUser();
  if (user && !user.role) {
    console.warn('[AuthContext] User has no role — defaulting to viewer. This may indicate corrupted localStorage.');
  }
  const role = user?.role || 'viewer';
  return {
    canModify: role === 'admin' || role === 'manager',
    isViewer: role === 'viewer',
    isAdmin: role === 'admin',
    isManager: role === 'manager',
    role,
  };
};

export default AuthContext;
