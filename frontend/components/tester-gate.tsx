'use client';

import { useEffect, useState, type FormEvent, type ReactNode } from 'react';

export function TesterGate({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<string | null | undefined>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/session', { cache: 'no-store', signal: controller.signal })
      .then(async (response) => {
        if (response.status === 401) return null;
        if (!response.ok) throw new Error();
        return (await response.json()).user;
      })
      .then(setUser)
      .catch(() => {
        if (controller.signal.aborted) return;
        setError('Logowanie jest chwilowo niedostępne.');
        setUser(null);
      });
    return () => controller.abort();
  }, []);

  const login = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/session', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username: data.get('username'), password: data.get('password') }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      form.reset();
      setUser(result.user);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Logowanie nie powiodło się.');
    } finally {
      setBusy(false);
    }
  };

  const logout = async () => {
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/session', { method: 'DELETE' });
      if (!response.ok) throw new Error();
      setUser(null);
    } catch {
      setError('Nie udało się potwierdzić wylogowania. Spróbuj ponownie.');
    } finally {
      setBusy(false);
    }
  };

  if (user === undefined) return <p className="p-6">Sprawdzam sesję…</p>;
  if (user) {
    return (
      <div className="h-dvh flex flex-col">
        <div className="no-print flex items-center justify-between border-b border-border px-4 py-2 text-sm">
          <span>{user}</span>
          {error && <span role="alert">{error}</span>}
          <button type="button" onClick={logout} disabled={busy} className="underline">
            Wyloguj
          </button>
        </div>
        <div className="min-h-0 flex-1" key={user}>{children}</div>
      </div>
    );
  }
  return (
    <main className="grid min-h-dvh place-items-center p-6">
      <form className="grid w-full max-w-sm gap-4 rounded-xl border border-border bg-card p-6" onSubmit={login}>
        <h1 className="text-xl font-semibold">SmartOffer</h1>
        <label className="grid gap-1">
          Login
          <input name="username" required maxLength={40} autoComplete="username" className="rounded border border-border p-2" />
        </label>
        <label className="grid gap-1">
          Hasło
          <input name="password" type="password" required maxLength={128} autoComplete="current-password" className="rounded border border-border p-2" />
        </label>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <button className="rounded bg-primary p-2 text-primary-foreground" disabled={busy}>
          Zaloguj się
        </button>
      </form>
    </main>
  );
}
