// frontend/src/components/Navbar.js
import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import { FaPlus } from 'react-icons/fa';
import { Eye, EyeOff, Search } from 'lucide-react';
import { useCanModify } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import ProtectedAction from './common/ProtectedAction';
import NotificationBell from './common/NotificationBell';
import './Navbar.css';

const addLogRoutes = [
  'paycheck-log',
  'expenditures',
  'trades',
  'mutual-funds',
  'gold-wallet',
  'certificates',
  'currency',
];
const Navbar = ({ onOpenCommandPalette }) => {
  const location = useLocation();
  const currentPath = location.pathname.replace(/^\//, '');
  const { isViewer } = useCanModify();
  const { privacyMode, togglePrivacyMode } = useTheme();

  return (
    <nav className="navbar">
      {/* Navbar brand or title */}
      <div className="navbar-brand">
        <Link to="/dashboard">FinStat</Link>
        {isViewer && <span className="role-badge role-badge-viewer">Read-Only</span>}
      </div>
      <div className="navbar-links">
        {typeof onOpenCommandPalette === 'function' && (
          <button
            type="button"
            className="nav-cmdk-btn"
            data-testid="command-palette-trigger"
            aria-label="Open quick navigation palette (Ctrl+K)"
            onClick={onOpenCommandPalette}
          >
            <Search size={15} aria-hidden="true" />
            <span className="nav-cmdk-text">Quick Jump</span>
            <kbd className="nav-cmdk-kbd">Ctrl K</kbd>
          </button>
        )}
        <NotificationBell />
        <button
          type="button"
          className={`nav-privacy-btn ${privacyMode ? 'active' : ''}`}
          data-testid="privacy-mode-toggle"
          aria-pressed={privacyMode}
          aria-label={privacyMode ? 'Disable privacy mode (show balances)' : 'Enable privacy mode (hide balances)'}
          title={privacyMode ? 'Privacy Mode On — click to show balances' : 'Privacy Mode Off — click to mask balances'}
          onClick={togglePrivacyMode}
        >
          {privacyMode ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
          <span className="nav-privacy-label">{privacyMode ? 'Hidden' : 'Privacy'}</span>
        </button>
        {addLogRoutes.map((route) =>
          currentPath === route ? (
            <ProtectedAction key={route} hide={true}>
              <Link to={`/${route}/new`} className="nav-button">
                <FaPlus /> <span className="nav-button-text">Add New Log</span>
              </Link>
            </ProtectedAction>
          ) : null
        )}
      </div>
    </nav>
  );
};

export default Navbar;
