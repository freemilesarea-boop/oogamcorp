'use client';
import { Lock } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

/** 비밀번호로 보호된 공개 페이지: 확인되면 열람 증명 쿠키(HttpOnly, 이 링크 경로 한정)를 받고 새로 고친다 */
export function SharePasswordForm({ token }: { token: string }) {
  const router = useRouter();
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password || busy) return;
    setBusy(true);
    setError('');
    try {
      const res = await fetch(`/api/v1/share/${encodeURIComponent(token)}/unlock`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
        credentials: 'same-origin',
      });
      if (res.ok) {
        router.refresh();
        return;
      }
      setError(res.status === 429 ? '시도가 너무 많습니다. 잠시 후 다시 시도하세요.' : res.status === 404 ? '페이지를 찾을 수 없거나 공개가 중지되었습니다.' : '비밀번호가 올바르지 않습니다.');
    } catch {
      setError('연결하지 못했습니다. 잠시 후 다시 시도하세요.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} className="mx-auto mt-24 w-full max-w-sm rounded-xl border border-gray-200 p-6 shadow-sm">
      <div className="mb-4 flex items-center gap-2"><Lock className="size-5" aria-hidden /><h1 className="text-lg font-semibold">비밀번호가 필요한 페이지</h1></div>
      <label htmlFor="share-pw" className="mb-1 block text-sm text-gray-600">공유받은 비밀번호를 입력하세요.</label>
      <input
        id="share-pw"
        type="password"
        autoFocus
        autoComplete="current-password"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        aria-invalid={!!error}
        aria-describedby={error ? 'share-pw-err' : undefined}
        className="block w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-gray-900 focus:outline-none"
      />
      {error && <p id="share-pw-err" role="alert" className="mt-2 text-sm text-red-600">{error}</p>}
      <button type="submit" disabled={busy || !password} className="mt-4 w-full rounded-md bg-gray-900 px-3 py-2 text-sm font-medium text-white disabled:opacity-50">
        {busy ? '확인 중…' : '열기'}
      </button>
    </form>
  );
}
