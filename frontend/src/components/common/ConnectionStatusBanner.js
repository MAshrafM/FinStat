// frontend/src/components/common/ConnectionStatusBanner.js
import React from 'react';
import { WifiOff, RefreshCw, CheckCircle2 } from 'lucide-react';
import { useConnection } from '../../context/ConnectionContext';
import './ConnectionStatusBanner.css';

const ConnectionStatusBanner = () => {
  const { status, isProbing, showRestored, retryNow } = useConnection();

  if (status === 'online' && !showRestored) {
    return null;
  }

  if (status === 'online' && showRestored) {
    return (
      <div
        className="connection-status-banner connection-status-banner--restored"
        role="status"
        aria-live="polite"
        data-testid="connection-status-banner"
      >
        <div className="connection-status-banner__content">
          <CheckCircle2 size={16} aria-hidden="true" />
          <span>Connection restored</span>
        </div>
      </div>
    );
  }

  return (
    <div
      className="connection-status-banner connection-status-banner--offline"
      role="status"
      aria-live="polite"
      data-testid="connection-status-banner"
    >
      <div className="connection-status-banner__content">
        <WifiOff size={16} aria-hidden="true" />
        <span>
          {isProbing
            ? 'Reconnecting to FinStat server…'
            : 'Unable to reach FinStat server. Retrying automatically…'}
        </span>
      </div>
      <button
        type="button"
        className="connection-status-banner__retry-btn"
        onClick={retryNow}
        disabled={isProbing}
      >
        <RefreshCw size={14} aria-hidden="true" />
        <span>{isProbing ? 'Retrying…' : 'Retry Now'}</span>
      </button>
    </div>
  );
};

export default ConnectionStatusBanner;
