// frontend/src/pages/NotFoundPage.js
import React from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Home, ArrowLeft, Compass } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import './NotFoundPage.css';

const NotFoundPage = () => {
  const { token } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const isAuthenticated = Boolean(token);

  return (
    <main className="not-found-page" data-testid="not-found-page">
      <section className="not-found-card" aria-labelledby="not-found-heading">
        <span className="not-found-code fs-num" aria-hidden="true">
          404
        </span>
        <h1 id="not-found-heading">Page Not Found</h1>
        <p className="not-found-copy">
          We couldn&apos;t find a page matching{' '}
          <code className="not-found-path">{location.pathname}</code>.
        </p>

        <div className="not-found-actions">
          {isAuthenticated ? (
            <>
              <Link to="/dashboard" className="fs-btn fs-btn-primary">
                <Compass size={16} aria-hidden="true" />
                Return to Dashboard
              </Link>
              <button
                type="button"
                className="fs-btn fs-btn-secondary"
                onClick={() => navigate(-1)}
              >
                <ArrowLeft size={16} aria-hidden="true" />
                Go Back
              </button>
            </>
          ) : (
            <Link to="/" className="fs-btn fs-btn-primary">
              <Home size={16} aria-hidden="true" />
              Go to Home
            </Link>
          )}
        </div>
      </section>
    </main>
  );
};

export default NotFoundPage;
