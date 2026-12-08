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

  if (user === undefined) {
    return <p className="grid min-h-dvh place-items-center p-6 text-sm text-muted-foreground">Sprawdzam sesję…</p>;
  }
  if (user) {
    return (
      <div className="h-dvh flex flex-col bg-background">
        <div className="no-print flex items-center justify-between gap-3 border-b border-border bg-card px-4 py-2 text-sm shrink-0">
          <span className="font-medium text-foreground truncate">{user}</span>
          {error ? <span role="alert" className="text-destructive truncate">{error}</span> : <span />}
          <button
            type="button"
            onClick={logout}
            disabled={busy}
            className="rounded-md border border-border px-2.5 py-1 text-xs font-semibold text-secondary hover:bg-muted disabled:opacity-50"
          >
            Log out
          </button>
        </div>
        <div className="min-h-0 flex-1" key={user}>{children}</div>
      </div>
    );
  }
  return (
    <main className="grid min-h-dvh place-items-center p-6 bg-background">
      <form className="grid w-full max-w-sm gap-4 rounded-2xl border border-border bg-card p-6 shadow-sm" onSubmit={login}>
        <h1 className="text-xl font-semibold tracking-tight">SmartOffer</h1>
        <label className="grid gap-1.5 text-sm">
          Login
          <input
            name="username"
            required
            maxLength={40}
            autoComplete="username"
            className="rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-secondary/50 focus:ring-2 focus:ring-secondary/15"
          />
        </label>
        <label className="grid gap-1.5 text-sm">
          Hasło
          <input
            name="password"
            type="password"
            required
            maxLength={128}
            autoComplete="current-password"
            className="rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-secondary/50 focus:ring-2 focus:ring-secondary/15"
          />
        </label>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <button
          className="rounded-lg bg-primary px-3 py-2.5 text-sm font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-50"
          disabled={busy}
        >
          Zaloguj się
        </button>
      </form>
    </main>
  );
}
