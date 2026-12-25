import { useEffect, useState } from 'react';
import { LogIn, UserPlus, X, Lock, User as UserIcon, Loader2 } from 'lucide-react';
import {
  loginWithUsernamePassword,
  registerWithUsernamePassword,
  type CustomUser,
} from '../utils/authManager';
import { validateAuthCredentials } from '../utils/authValidation';

interface AuthModalProps {
  open: boolean;
  onClose: () => void;
  onSuccess: (user: CustomUser) => void;
}

export function AuthModal({ open, onClose, onSuccess }: AuthModalProps) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [offerQuickCreate, setOfferQuickCreate] = useState(false);

  useEffect(() => {
    if (open) {
      setError(null);
      setOfferQuickCreate(false);
      setSubmitting(false);
    }
  }, [open]);

  if (!open) return null;

  const isRegister = mode === 'register';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const checked = validateAuthCredentials(username, password);
    if (!checked.valid) {
      setError(checked.error || 'Enter a valid username and password.');
      setOfferQuickCreate(false);
      return;
    }

    setSubmitting(true);
    setError(null);
    setOfferQuickCreate(false);

    try {
      const user = isRegister
        ? await registerWithUsernamePassword(username, password, username.trim())
        : await loginWithUsernamePassword(username, password);
      setPassword('');
      onSuccess(user);
      onClose();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sign in failed.';
      const code = (err as Error & { code?: string })?.code;
      setError(msg);
      if (!isRegister && code === 'USER_NOT_FOUND') {
        setOfferQuickCreate(true);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleQuickCreate = async () => {
    setSubmitting(true);
    setError(null);
    setOfferQuickCreate(false);
    try {
      const user = await registerWithUsernamePassword(username, password, username.trim());
      setPassword('');
      onSuccess(user);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create account.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
      onClick={() => {
        if (!submitting) onClose();
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md overflow-hidden rounded-3xl border border-white/20 bg-[#121212] p-6 shadow-2xl"
      >
        <div className="mb-5 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-white text-black">
              {isRegister ? (
                <UserPlus className="h-5 w-5" aria-hidden="true" />
              ) : (
                <LogIn className="h-5 w-5" aria-hidden="true" />
              )}
            </div>
            <div>
              <h2 id="auth-modal-title" className="text-lg font-bold text-white">
                {isRegister ? 'Create Onshort Account' : 'Sign In to Onshort'}
              </h2>
              <p className="text-xs text-white/60">
                Username &amp; password account (no popup required)
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            aria-label="Close sign in dialog"
            className="flex h-8 w-8 items-center justify-center rounded-full border border-white/15 text-white/70 hover:bg-white hover:text-black disabled:opacity-40"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Mode Switcher */}
        <div role="tablist" aria-label="Authentication mode" className="mb-4 grid grid-cols-2 gap-1.5 rounded-xl bg-[#090909] p-1">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'login'}
            onClick={() => {
              setMode('login');
              setError(null);
              setOfferQuickCreate(false);
            }}
            className={`h-9 rounded-lg text-xs font-semibold transition-colors ${
              mode === 'login' ? 'bg-white text-black' : 'text-white/65 hover:text-white'
            }`}
          >
            Sign In
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'register'}
            onClick={() => {
              setMode('register');
              setError(null);
              setOfferQuickCreate(false);
            }}
            className={`h-9 rounded-lg text-xs font-semibold transition-colors ${
              mode === 'register' ? 'bg-white text-black' : 'text-white/65 hover:text-white'
            }`}
          >
            New User (Sign Up)
          </button>
        </div>

        {error && (
          <div role="alert" className="mb-4 space-y-2 rounded-xl border border-red-500/40 bg-red-950/40 px-3 py-2.5 text-xs text-red-200">
            <p>{error}</p>
            {offerQuickCreate && (
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleQuickCreate()}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-white px-3 text-xs font-bold text-black hover:bg-white/90"
              >
                <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
                Create account for @{username.trim().toLowerCase()}
              </button>
            )}
          </div>
        )}

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          <div>
            <label htmlFor="auth-username" className="mb-1.5 block text-xs font-semibold text-white/80">
              Username
            </label>
            <div className="relative">
              <UserIcon
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-white/40"
                aria-hidden="true"
              />
              <input
                id="auth-username"
                type="text"
                required
                autoFocus
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="e.g. alex_creator"
                className="h-11 w-full rounded-xl border border-white/20 bg-[#0B0B0B] pl-9 pr-3 text-sm text-white placeholder-white/30 focus:border-white focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label htmlFor="auth-password" className="mb-1.5 block text-xs font-semibold text-white/80">
              Password
            </label>
            <div className="relative">
              <Lock
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-white/40"
                aria-hidden="true"
              />
              <input
                id="auth-password"
                type="password"
                required
                autoComplete={isRegister ? 'new-password' : 'current-password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="At least 4 characters"
                className="h-11 w-full rounded-xl border border-white/20 bg-[#0B0B0B] pl-9 pr-3 text-sm text-white placeholder-white/30 focus:border-white focus:outline-none"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-white text-sm font-bold text-black hover:bg-white/90 disabled:opacity-50"
          >
            {submitting ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : isRegister ? (
              <UserPlus className="h-4 w-4" aria-hidden="true" />
            ) : (
              <LogIn className="h-4 w-4" aria-hidden="true" />
            )}
            {submitting
              ? isRegister
                ? 'Creating account…'
                : 'Signing in…'
              : isRegister
              ? 'Create Account & Sign In'
              : 'Sign In'}
          </button>
        </form>
      </div>
    </div>
  );
}
