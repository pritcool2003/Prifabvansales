'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { signIn } from '@/lib/auth';

export default function LoginPage() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);
    setError('');

    try {
      await signIn(email, password);
      window.location.href = '/dashboard';
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed. Please check your credentials.');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="vs-login-root">
      {/* Animated mesh background */}
      <div className="vs-login-bg">
        <div className="vs-orb vs-orb-1" />
        <div className="vs-orb vs-orb-2" />
        <div className="vs-orb vs-orb-3" />
        <div className="vs-grid-overlay" />
      </div>

      <div className="vs-login-layout">
        {/* Left panel - branding */}
        <div className="vs-login-hero">
          <div className="vs-hero-content">
            <div className="vs-brand-mark">
              <svg width="48" height="48" viewBox="0 0 48 48" fill="none">
                <rect width="48" height="48" rx="14" fill="url(#brandGrad)" />
                <path d="M10 30L16 18L22 26L28 20L38 30" stroke="white" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"/>
                <circle cx="38" cy="30" r="3" fill="white" />
                <defs>
                  <linearGradient id="brandGrad" x1="0" y1="0" x2="48" y2="48">
                    <stop offset="0%" stopColor="#6366F1" />
                    <stop offset="100%" stopColor="#3B82F6" />
                  </linearGradient>
                </defs>
              </svg>
            </div>

            <div className="vs-hero-badge">VanSales Platform v2.0</div>

            <h1 className="vs-hero-heading">
              Run your field sales<br />
              <span className="vs-hero-accent">at full throttle.</span>
            </h1>

            <p className="vs-hero-sub">
              Real-time tracking, intelligent routing, and seamless van operations — all in one command center.
            </p>

            <div className="vs-stat-pills">
              {[
                { value: '99.9%', label: 'Uptime' },
                { value: '< 50ms', label: 'API response' },
                { value: '256-bit', label: 'Encryption' },
              ].map(s => (
                <div key={s.label} className="vs-stat-pill">
                  <span className="vs-stat-value">{s.value}</span>
                  <span className="vs-stat-label">{s.label}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="vs-hero-card-stack">
            <div className="vs-mini-card vs-mini-card--1">
              <span className="vs-mini-dot vs-mini-dot--green" />
              <span className="vs-mini-text">8 vans active</span>
            </div>
            <div className="vs-mini-card vs-mini-card--2">
              <span className="vs-mini-dot vs-mini-dot--blue" />
              <span className="vs-mini-text">AED 47,820 today</span>
            </div>
            <div className="vs-mini-card vs-mini-card--3">
              <span className="vs-mini-dot vs-mini-dot--purple" />
              <span className="vs-mini-text">94.2% completion</span>
            </div>
          </div>
        </div>

        {/* Right panel - form */}
        <div className="vs-login-panel">
          <div className="vs-login-card">
            <div className="vs-card-header">
              <div className="vs-card-logo">
                <svg width="32" height="32" viewBox="0 0 48 48" fill="none">
                  <rect width="48" height="48" rx="14" fill="url(#cardGrad)" />
                  <path d="M10 30L16 18L22 26L28 20L38 30" stroke="white" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"/>
                  <circle cx="38" cy="30" r="3" fill="white" />
                  <defs>
                    <linearGradient id="cardGrad" x1="0" y1="0" x2="48" y2="48">
                      <stop offset="0%" stopColor="#6366F1" />
                      <stop offset="100%" stopColor="#3B82F6" />
                    </linearGradient>
                  </defs>
                </svg>
              </div>
              <div>
                <h2 className="vs-card-title">Welcome back</h2>
                <p className="vs-card-sub">Sign in to your VanSales account</p>
              </div>
            </div>

            <form onSubmit={handleSubmit} className="vs-form">
              <div className="vs-field">
                <label htmlFor="email" className="vs-label">Email address</label>
                <div className="vs-input-wrap">
                  <svg className="vs-input-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <rect x="2" y="4" width="20" height="16" rx="2" />
                    <path d="M2 8l10 6 10-6" />
                  </svg>
                  <input
                    id="email"
                    type="email"
                    value={email}
                    onChange={e => setEmail(e.target.value)}
                    placeholder="admin@vansales.com"
                    required
                    disabled={isLoading}
                    className="vs-input"
                    autoComplete="email"
                  />
                </div>
              </div>

              <div className="vs-field">
                <div className="vs-label-row">
                  <label htmlFor="password" className="vs-label">Password</label>
                  <a href="#" className="vs-forgot">Forgot password?</a>
                </div>
                <div className="vs-input-wrap">
                  <svg className="vs-input-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <rect x="3" y="11" width="18" height="11" rx="2" />
                    <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                  </svg>
                  <input
                    id="password"
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={e => setPassword(e.target.value)}
                    placeholder="••••••••"
                    required
                    disabled={isLoading}
                    className="vs-input vs-input--password"
                    autoComplete="current-password"
                  />
                  <button
                    type="button"
                    className="vs-eye-btn"
                    onClick={() => setShowPassword(v => !v)}
                    tabIndex={-1}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? (
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/>
                        <line x1="1" y1="1" x2="23" y2="23"/>
                      </svg>
                    ) : (
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/>
                        <circle cx="12" cy="12" r="3"/>
                      </svg>
                    )}
                  </button>
                </div>
              </div>

              {error && (
                <div className="vs-error" role="alert">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <circle cx="12" cy="12" r="10"/>
                    <line x1="12" y1="8" x2="12" y2="12"/>
                    <line x1="12" y1="16" x2="12.01" y2="16"/>
                  </svg>
                  {error}
                </div>
              )}

              <button type="submit" disabled={isLoading} className="vs-submit-btn">
                {isLoading ? (
                  <>
                    <span className="vs-spinner" />
                    Signing in…
                  </>
                ) : (
                  <>
                    Sign in to Dashboard
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M5 12h14M12 5l7 7-7 7"/>
                    </svg>
                  </>
                )}
              </button>
            </form>

            <p className="vs-footer-note">
              Secured with 256-bit TLS encryption
            </p>
          </div>
        </div>
      </div>

      <style>{`
        *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }

        .vs-login-root {
          min-height: 100vh;
          background: #0a0f1e;
          position: relative;
          overflow: hidden;
          display: flex;
          font-family: 'Inter', system-ui, -apple-system, sans-serif;
        }

        /* --- Background --- */
        .vs-login-bg { position: fixed; inset: 0; z-index: 0; }

        .vs-orb {
          position: absolute;
          border-radius: 50%;
          filter: blur(100px);
          opacity: 0.35;
          animation: orbPulse 8s ease-in-out infinite alternate;
        }
        .vs-orb-1 { width: 600px; height: 600px; background: radial-gradient(circle, #6366F1, transparent); top: -200px; left: -150px; }
        .vs-orb-2 { width: 500px; height: 500px; background: radial-gradient(circle, #3B82F6, transparent); bottom: -150px; right: -100px; animation-delay: 3s; }
        .vs-orb-3 { width: 300px; height: 300px; background: radial-gradient(circle, #8B5CF6, transparent); top: 40%; left: 40%; animation-delay: 6s; }

        @keyframes orbPulse {
          from { transform: scale(1); opacity: 0.3; }
          to   { transform: scale(1.15); opacity: 0.5; }
        }

        .vs-grid-overlay {
          position: absolute; inset: 0;
          background-image: linear-gradient(rgba(99,102,241,0.06) 1px, transparent 1px),
                            linear-gradient(90deg, rgba(99,102,241,0.06) 1px, transparent 1px);
          background-size: 40px 40px;
        }

        /* --- Layout --- */
        .vs-login-layout {
          position: relative; z-index: 1;
          display: flex; width: 100%; min-height: 100vh;
        }

        /* --- Hero panel (left) --- */
        .vs-login-hero {
          display: none;
          flex: 1;
          padding: 60px 56px;
          flex-direction: column;
          justify-content: space-between;
        }
        @media (min-width: 1024px) { .vs-login-hero { display: flex; } }

        .vs-hero-content { max-width: 500px; }

        .vs-brand-mark {
          display: inline-flex; margin-bottom: 32px;
          filter: drop-shadow(0 0 32px rgba(99,102,241,0.5));
        }

        .vs-hero-badge {
          display: inline-block;
          background: rgba(99,102,241,0.15);
          border: 1px solid rgba(99,102,241,0.35);
          color: #a5b4fc;
          font-size: 11px; font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase;
          padding: 5px 12px; border-radius: 100px; margin-bottom: 24px;
        }

        .vs-hero-heading {
          font-size: clamp(2rem, 3vw, 2.8rem);
          font-weight: 700; line-height: 1.15;
          color: #f1f5f9; margin-bottom: 18px;
        }
        .vs-hero-accent {
          background: linear-gradient(135deg, #818cf8, #60a5fa);
          -webkit-background-clip: text; -webkit-text-fill-color: transparent;
        }

        .vs-hero-sub {
          font-size: 15px; color: #94a3b8; line-height: 1.7; max-width: 420px; margin-bottom: 40px;
        }

        .vs-stat-pills { display: flex; gap: 12px; flex-wrap: wrap; }
        .vs-stat-pill {
          background: rgba(255,255,255,0.04);
          border: 1px solid rgba(255,255,255,0.1);
          padding: 10px 18px; border-radius: 12px;
          display: flex; flex-direction: column; gap: 3px;
        }
        .vs-stat-value { font-size: 16px; font-weight: 700; color: #e2e8f0; }
        .vs-stat-label { font-size: 11px; color: #64748b; }

        .vs-hero-card-stack { display: flex; flex-direction: column; gap: 10px; max-width: 240px; }
        .vs-mini-card {
          background: rgba(15,23,42,0.7);
          backdrop-filter: blur(12px);
          border: 1px solid rgba(255,255,255,0.1);
          border-radius: 12px; padding: 10px 16px;
          display: flex; align-items: center; gap: 10px;
          animation: slideInLeft 0.6s ease forwards;
        }
        .vs-mini-card--1 { animation-delay: 0.2s; opacity: 0; }
        .vs-mini-card--2 { animation-delay: 0.4s; opacity: 0; }
        .vs-mini-card--3 { animation-delay: 0.6s; opacity: 0; }
        @keyframes slideInLeft {
          from { transform: translateX(-20px); opacity: 0; }
          to   { transform: translateX(0); opacity: 1; }
        }
        .vs-mini-dot { width: 8px; height: 8px; border-radius: 50%; flex-shrink: 0; }
        .vs-mini-dot--green { background: #22c55e; box-shadow: 0 0 8px #22c55e; }
        .vs-mini-dot--blue  { background: #60a5fa; box-shadow: 0 0 8px #60a5fa; }
        .vs-mini-dot--purple { background: #a78bfa; box-shadow: 0 0 8px #a78bfa; }
        .vs-mini-text { font-size: 13px; color: #cbd5e1; font-weight: 500; }

        /* --- Login panel (right) --- */
        .vs-login-panel {
          display: flex; align-items: center; justify-content: center;
          flex: 1; padding: 32px 24px;
        }
        @media (min-width: 1024px) {
          .vs-login-panel { max-width: 520px; }
        }

        .vs-login-card {
          width: 100%; max-width: 440px;
          background: rgba(15, 23, 42, 0.8);
          backdrop-filter: blur(24px);
          border: 1px solid rgba(255,255,255,0.1);
          border-radius: 24px;
          padding: 40px;
          box-shadow: 0 32px 80px rgba(0,0,0,0.5), inset 0 1px 0 rgba(255,255,255,0.08);
          animation: fadeUp 0.5s ease forwards;
        }
        @keyframes fadeUp {
          from { transform: translateY(20px); opacity: 0; }
          to   { transform: translateY(0); opacity: 1; }
        }

        .vs-card-header {
          display: flex; align-items: center; gap: 14px; margin-bottom: 36px;
        }
        .vs-card-logo { filter: drop-shadow(0 0 16px rgba(99,102,241,0.5)); }
        .vs-card-title { font-size: 20px; font-weight: 700; color: #f1f5f9; }
        .vs-card-sub { font-size: 13px; color: #64748b; margin-top: 2px; }

        /* --- Form --- */
        .vs-form { display: flex; flex-direction: column; gap: 20px; }

        .vs-field { display: flex; flex-direction: column; gap: 7px; }
        .vs-label { font-size: 13px; font-weight: 500; color: #94a3b8; }
        .vs-label-row { display: flex; justify-content: space-between; align-items: center; }
        .vs-forgot { font-size: 12px; color: #818cf8; text-decoration: none; transition: color 0.2s; }
        .vs-forgot:hover { color: #a5b4fc; }

        .vs-input-wrap { position: relative; display: flex; align-items: center; }
        .vs-input-icon {
          position: absolute; left: 14px; color: #475569;
          pointer-events: none; flex-shrink: 0;
        }
        .vs-input {
          width: 100%; height: 46px;
          background: rgba(255,255,255,0.05);
          border: 1px solid rgba(255,255,255,0.1);
          border-radius: 12px;
          color: #e2e8f0; font-size: 14px;
          padding: 0 14px 0 42px;
          outline: none;
          transition: border-color 0.2s, background 0.2s, box-shadow 0.2s;
        }
        .vs-input::placeholder { color: #475569; }
        .vs-input:focus {
          border-color: rgba(99,102,241,0.6);
          background: rgba(99,102,241,0.08);
          box-shadow: 0 0 0 3px rgba(99,102,241,0.15);
        }
        .vs-input--password { padding-right: 44px; }
        .vs-eye-btn {
          position: absolute; right: 14px;
          background: none; border: none; cursor: pointer;
          color: #475569; padding: 4px;
          display: flex; align-items: center;
          transition: color 0.2s;
        }
        .vs-eye-btn:hover { color: #94a3b8; }

        .vs-error {
          display: flex; align-items: center; gap: 8px;
          background: rgba(239,68,68,0.12);
          border: 1px solid rgba(239,68,68,0.3);
          color: #fca5a5; font-size: 13px;
          padding: 10px 14px; border-radius: 10px;
        }

        .vs-submit-btn {
          display: flex; align-items: center; justify-content: center; gap: 8px;
          height: 48px; border-radius: 12px;
          background: linear-gradient(135deg, #6366F1, #3B82F6);
          color: white; font-size: 15px; font-weight: 600;
          border: none; cursor: pointer;
          box-shadow: 0 8px 24px rgba(99,102,241,0.35);
          transition: transform 0.15s, box-shadow 0.15s, opacity 0.15s;
        }
        .vs-submit-btn:hover:not(:disabled) {
          transform: translateY(-1px);
          box-shadow: 0 12px 32px rgba(99,102,241,0.45);
        }
        .vs-submit-btn:active:not(:disabled) { transform: translateY(0); }
        .vs-submit-btn:disabled { opacity: 0.65; cursor: not-allowed; }

        .vs-spinner {
          width: 16px; height: 16px;
          border: 2px solid rgba(255,255,255,0.3);
          border-top-color: white;
          border-radius: 50%;
          animation: spin 0.7s linear infinite;
        }
        @keyframes spin { to { transform: rotate(360deg); } }

        .vs-footer-note {
          text-align: center; font-size: 12px; color: #334155;
          margin-top: 24px;
          display: flex; align-items: center; justify-content: center; gap: 6px;
        }
        .vs-footer-note::before {
          content: '🔒'; font-size: 11px;
        }
      `}</style>
    </div>
  );
}
