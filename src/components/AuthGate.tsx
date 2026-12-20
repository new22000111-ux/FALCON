import { useState, type FormEvent } from 'react';
import { FALCON_ASCII_ART } from '../shared/ascii';
import { api, setSessionToken } from '../api/client';
import type { AuthStatus } from '../shared/types';

interface AuthGateProps {
  authStatus: AuthStatus;
  onAuthenticated: () => void;
}

export function AuthGate({ authStatus, onAuthenticated }: AuthGateProps) {
  const [password, setPassword] = useState('');
  const [deviceLabel, setDeviceLabel] = useState(
    authStatus.setupRequired ? 'Admin Device' : 'Remote Device'
  );
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!password.trim()) {
      setError('كلمة المرور مطلوبة');
      return;
    }
    setSubmitting(true);
    try {
      const result = authStatus.setupRequired
        ? await api.setupAdmin(password, deviceLabel)
        : await api.login(password, deviceLabel);
      setSessionToken(result.token);
      onAuthenticated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشلت المصادقة');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#0a0a0a] text-[#e5e5e5] flex items-center justify-center px-6 py-10">
      <div className="w-full max-w-5xl grid grid-cols-1 lg:grid-cols-12 border border-[#262626] bg-[#0f0f0f]">
        <div className="lg:col-span-7 p-6 sm:p-8 border-b lg:border-b-0 lg:border-l border-[#262626] bg-[#050505] flex flex-col items-center justify-center gap-5 overflow-x-auto">
          <pre
            dir="ltr"
            aria-label="falcon Agent ASCII emblem"
            className="font-mono text-[8px] sm:text-[10px] leading-[1.05] text-[#f5f5f5] select-none text-left whitespace-pre"
          >
            {FALCON_ASCII_ART}
          </pre>
          <h1 dir="ltr" className="text-lg font-semibold tracking-tight text-white">
            falcon Agent
          </h1>
        </div>

        <div className="lg:col-span-5 p-8 flex flex-col justify-center">
          <h2 className="text-base font-medium text-white mb-5">
            {authStatus.setupRequired ? 'إعداد كلمة المرور' : 'تسجيل الدخول'}
          </h2>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label htmlFor="falcon-device-label" className="block text-xs text-[#a3a3a3] mb-1.5">
                اسم الجهاز
              </label>
              <input
                id="falcon-device-label"
                type="text"
                value={deviceLabel}
                onChange={(e) => setDeviceLabel(e.target.value)}
                className="w-full px-3 py-2 bg-[#0a0a0a] border border-[#303030] text-sm text-white focus:border-[#a3a3a3] focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="falcon-password" className="block text-xs text-[#a3a3a3] mb-1.5">
                كلمة المرور
              </label>
              <input
                id="falcon-password"
                type="password"
                dir="ltr"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete={authStatus.setupRequired ? 'new-password' : 'current-password'}
                placeholder="••••••••"
                className="w-full px-3 py-2 bg-[#0a0a0a] border border-[#303030] text-sm text-white placeholder-[#525252] focus:border-[#a3a3a3] focus:outline-none font-mono"
              />
            </div>

            {error && (
              <div role="alert" className="px-3 py-2 border border-[#737373] bg-[#141414] text-xs text-white">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-2.5 px-4 bg-white text-[#0a0a0a] text-sm font-medium border border-white hover:bg-[#e5e5e5] disabled:bg-[#525252] cursor-pointer"
            >
              {submitting ? '...' : authStatus.setupRequired ? 'حفظ والدخول' : 'دخول'}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
