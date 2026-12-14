// frontend/src/components/common/ErrorBoundary.js
import React from 'react';
import { AlertOctagon, RotateCcw, Home } from 'lucide-react';
import './ErrorBoundary.css';

export function isChunkLoadError(error) {
  if (!error) return false;
  const name = error.name || '';
  const message = error.message || String(error);
  return (
    name === 'ChunkLoadError' ||
    /Loading chunk [\w-]+ failed|Failed to fetch dynamically imported module|Importing a module script failed/i.test(
      message
    )
  );
}

class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidUpdate(prevProps) {
    if (
      this.state.hasError &&
      this.props.resetKey !== undefined &&
      prevProps.resetKey !== this.props.resetKey
    ) {
      this.setState({ hasError: false, error: null });
    }
  }

  componentDidCatch(error, errorInfo) {
    console.error('UI Crash Caught by ErrorBoundary:', error, errorInfo);
  }

  handleReload = () => {
    window.location.reload();
  };

  handleRetryRender = () => {
    this.setState({ hasError: false, error: null });
  };

  handleGoHome = () => {
    window.location.href = '/dashboard';
  };

  render() {
    if (this.state.hasError) {
      const chunkError = isChunkLoadError(this.state.error);
      const isRouteVariant = this.props.variant === 'route';

      return (
        <div
          className={`error-boundary-wrapper ${isRouteVariant ? 'error-boundary-wrapper--route' : ''}`}
          role="alert"
        >
          <div className="error-boundary-card">
            <div className="error-boundary-icon-badge">
              <AlertOctagon size={48} className="error-boundary-icon" />
            </div>
            <h2 className="error-boundary-title">
              {chunkError ? 'App update available' : 'Something went wrong'}
            </h2>
            <p className="error-boundary-desc">
              {chunkError
                ? 'A page module failed to load, usually because a newer version of FinStat was deployed or your connection dropped. Reload to fetch the latest version.'
                : 'An unexpected UI error occurred while rendering this page. You can try again, reload, or navigate back to the dashboard.'}
            </p>
            {process.env.NODE_ENV === 'development' && this.state.error && (
              <pre className="error-boundary-debug">
                {this.state.error.toString()}
              </pre>
            )}
            <div className="error-boundary-actions">
              <button
                type="button"
                className="fs-btn fs-btn-primary error-boundary-btn error-boundary-btn-primary"
                onClick={this.handleReload}
              >
                <RotateCcw size={16} />
                Reload Page
              </button>
              {!chunkError && isRouteVariant && (
                <button
                  type="button"
                  className="fs-btn fs-btn-secondary error-boundary-btn error-boundary-btn-secondary"
                  onClick={this.handleRetryRender}
                >
                  Try Again
                </button>
              )}
              <button
                type="button"
                className="fs-btn fs-btn-secondary error-boundary-btn error-boundary-btn-secondary"
                onClick={this.handleGoHome}
              >
                <Home size={16} />
                Go to Dashboard
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

export default ErrorBoundary;
