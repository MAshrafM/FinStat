// frontend/src/pages/LandingPage.js
import React, { useState, useEffect, useLayoutEffect, useRef } from 'react';
import {
  ChevronRight,
  DollarSign,
  TrendingUp,
  Shield,
  Smartphone,
  Eye,
  EyeOff,
  KeyRound,
  ArrowLeft,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { loginUser, login2FA } from '../services/authService';
import { useAuth } from '../context/AuthContext';
import { Badge, Loading } from '../components/ui';
import './LandingPage.css';

const FEATURES = [
  {
    icon: TrendingUp,
    title: 'Smart Analytics',
    desc: 'Portfolio, payroll, and cash-flow intelligence in one disciplined ledger.',
  },
  {
    icon: Shield,
    title: 'Bank-Level Security',
    desc: 'TOTP two-factor authentication, encrypted secrets, and strict role-based access.',
  },
  {
    icon: Smartphone,
    title: 'Mobile First',
    desc: 'Fast, responsive workflows engineered for desktop precision and phone ergonomics.',
  },
];

const LandingPage = () => {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [isLoading, setIsLoading] = useState(false);

  // 2FA state
  const [require2FA, setRequire2FA] = useState(false);
  const [tempToken, setTempToken] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [isBackupCodeMode, setIsBackupCodeMode] = useState(false);
  const [backupCode, setBackupCode] = useState('');

  const totpInputRef = useRef(null);
  const backupInputRef = useRef(null);

  const navigate = useNavigate();
  const { login, token: authToken } = useAuth();

  // Synchronous D22 theme gate — LandingPage sits outside ProtectedRoute (§6.15:2000)
  useLayoutEffect(() => {
    document.documentElement.dataset.fsTheme = 'dark';
    return () => {
      delete document.documentElement.dataset.fsTheme;
    };
  }, []);

  useEffect(() => {
    if (authToken) {
      navigate('/dashboard', { replace: true });
    }
  }, [authToken, navigate]);

  // Programmatic focus for 2FA / backup code input (replaces autoFocus for a11y)
  useEffect(() => {
    if (!require2FA) return;
    if (isBackupCodeMode) {
      backupInputRef.current?.focus();
    } else {
      totpInputRef.current?.focus();
    }
  }, [require2FA, isBackupCodeMode]);

  const completeLogin = (data) => {
    login(data.token, data.user);
    setIsLoading(false);
    navigate('/dashboard', { replace: true });
  };

  const handleInitialLogin = async (e) => {
    e.preventDefault();
    if (!username.trim() || !password.trim()) {
      setError('Please enter both username and password.');
      return;
    }

    setError('');
    setIsLoading(true);

    try {
      const data = await loginUser(username, password, { suppressToast: true });
      if (data.require2FA) {
        setRequire2FA(true);
        setTempToken(data.tempToken);
        setIsLoading(false);
      } else if (data.token) {
        completeLogin(data);
      }
    } catch (err) {
      setError(err.message || 'Login failed. Please check your credentials.');
      setIsLoading(false);
    }
  };

  const handle2FASubmit = async (e) => {
    e.preventDefault();
    setError('');

    if (isBackupCodeMode && !backupCode.trim()) {
      setError('Please enter your backup code.');
      return;
    }
    if (!isBackupCodeMode && (!totpCode.trim() || totpCode.trim().length < 6)) {
      setError('Please enter the 6-digit authentication code.');
      return;
    }

    setIsLoading(true);

    try {
      const payload = {
        tempToken,
        ...(isBackupCodeMode ? { backupCode: backupCode.trim() } : { code: totpCode.trim() }),
      };

      const data = await login2FA(payload, { suppressToast: true });
      if (data.token) {
        completeLogin(data);
      }
    } catch (err) {
      setError(err.message || 'Verification failed. Please try again.');
      setIsLoading(false);
    }
  };

  const handleBackToLogin = () => {
    setRequire2FA(false);
    setTempToken('');
    setTotpCode('');
    setBackupCode('');
    setIsBackupCodeMode(false);
    setError('');
  };

  return (
    <div className="fs-page landing-container">
      <main className="landing-shell" id="main-content">
        {/* Editorial Brand Header */}
        <header className="landing-brand-block">
          <div className="landing-brand-row">
            <div className="landing-brand-mark" aria-hidden="true">
              <DollarSign size={20} />
            </div>
            <h1 className="landing-brand-name">Finance Stat</h1>
            <Badge>Personal Finance Terminal</Badge>
          </div>

          <h2 className="landing-hero-title">
            Your Money,
            <span className="landing-hero-sub">Simplified.</span>
          </h2>

          <p className="landing-hero-desc">
            Take control of your financial future with intelligent tracking, smart budgeting, and
            enterprise-grade security.
          </p>
        </header>

        {/* Architectural Divider (desktop) */}
        <div className="landing-divider" aria-hidden="true" />

        {/* Capabilities Column */}
        <section className="landing-features-block" aria-label="Platform capabilities">
          <ul className="landing-features-list">
            {FEATURES.map((feature) => {
              const Icon = feature.icon;
              return (
                <li key={feature.title} className="landing-feature-card">
                  <div className="landing-feature-icon" aria-hidden="true">
                    <Icon size={18} />
                  </div>
                  <div className="landing-feature-copy">
                    <h3 className="landing-feature-title">{feature.title}</h3>
                    <p className="landing-feature-desc">{feature.desc}</p>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>

        {/* Auth Card Column (Frame 02 Variant B) */}
        <section className="landing-auth-block" aria-label="Account authentication">
          <div className="landing-auth-card">
            {!require2FA ? (
              <>
                <div className="landing-auth-header">
                  <h2 className="landing-auth-title">Welcome Back</h2>
                  <p className="landing-auth-subtitle">Sign in to your workspace</p>
                </div>

                <form onSubmit={handleInitialLogin} className="landing-form" noValidate>
                  <div className="landing-field">
                    <label htmlFor="login-username" className="landing-label">
                      Username
                    </label>
                    <input
                      id="login-username"
                      type="text"
                      placeholder="Username"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      className="landing-input"
                      autoComplete="username"
                      required
                    />
                  </div>

                  <div className="landing-field">
                    <label htmlFor="login-password" className="landing-label">
                      Password
                    </label>
                    <div className="landing-password-wrap">
                      <input
                        id="login-password"
                        type={showPassword ? 'text' : 'password'}
                        placeholder="Password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        className="landing-input landing-input-password"
                        autoComplete="current-password"
                        required
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword(!showPassword)}
                        className="landing-password-toggle"
                        aria-label="Toggle password visibility"
                        aria-pressed={showPassword}
                      >
                        {showPassword ? (
                          <EyeOff size={18} aria-hidden="true" />
                        ) : (
                          <Eye size={18} aria-hidden="true" />
                        )}
                      </button>
                    </div>
                  </div>

                  {error && (
                    <div className="landing-error-banner" role="alert">
                      <Badge tone="negative">Error</Badge>
                      <span>{error}</span>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={isLoading}
                    className="fs-btn fs-btn-primary landing-submit-btn"
                  >
                    {isLoading ? (
                      <Loading variant="inline" text="Signing in..." />
                    ) : (
                      <>
                        <span>Sign In</span>
                        <ChevronRight size={16} aria-hidden="true" />
                      </>
                    )}
                  </button>
                </form>
              </>
            ) : (
              <>
                <div className="landing-auth-header landing-auth-header-2fa">
                  <div className="landing-2fa-emblem" aria-hidden="true">
                    <KeyRound size={22} />
                  </div>
                  <h2 className="landing-auth-title">Two-Factor Authentication</h2>
                  <p className="landing-auth-subtitle">
                    {isBackupCodeMode
                      ? 'Enter an 8-character backup code'
                      : 'Enter the 6-digit code from your authenticator app'}
                  </p>
                </div>

                <form onSubmit={handle2FASubmit} className="landing-form" noValidate>
                  {!isBackupCodeMode ? (
                    <div className="landing-field">
                      <label htmlFor="login-totp-code" className="landing-label">
                        6-Digit Authentication Code
                      </label>
                      <input
                        id="login-totp-code"
                        ref={totpInputRef}
                        type="text"
                        inputMode="numeric"
                        pattern="[0-9]*"
                        maxLength={6}
                        placeholder="000000"
                        value={totpCode}
                        onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, ''))}
                        className="landing-input landing-code-input fs-mono"
                        autoComplete="one-time-code"
                        required
                      />
                    </div>
                  ) : (
                    <div className="landing-field">
                      <label htmlFor="login-backup-code" className="landing-label">
                        8-Character Backup Code
                      </label>
                      <input
                        id="login-backup-code"
                        ref={backupInputRef}
                        type="text"
                        maxLength={8}
                        placeholder="XXXXXXXX"
                        value={backupCode}
                        onChange={(e) => setBackupCode(e.target.value.toUpperCase())}
                        className="landing-input landing-code-input landing-backup-input fs-mono"
                        autoComplete="off"
                        required
                      />
                    </div>
                  )}

                  {error && (
                    <div className="landing-error-banner" role="alert">
                      <Badge tone="negative">Error</Badge>
                      <span>{error}</span>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={isLoading}
                    className="fs-btn fs-btn-primary landing-submit-btn"
                  >
                    {isLoading ? (
                      <Loading variant="inline" text="Verifying..." />
                    ) : (
                      <>
                        <span>Verify &amp; Continue</span>
                        <ChevronRight size={16} aria-hidden="true" />
                      </>
                    )}
                  </button>

                  <div className="landing-2fa-actions">
                    <button
                      type="button"
                      onClick={handleBackToLogin}
                      className="fs-btn fs-btn-ghost landing-link-btn"
                    >
                      <ArrowLeft size={14} aria-hidden="true" />
                      <span>Back</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setIsBackupCodeMode(!isBackupCodeMode);
                        setError('');
                      }}
                      className="fs-btn fs-btn-ghost landing-link-btn"
                    >
                      {isBackupCodeMode ? 'Use Authenticator App' : 'Use Backup Code'}
                    </button>
                  </div>
                </form>
              </>
            )}

            <div className="landing-auth-footer">
              <p className="landing-footer-text">
                Enterprise Financial Intelligence &bull; Secured with RBAC &amp; 2FA
              </p>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
};

export default LandingPage;
