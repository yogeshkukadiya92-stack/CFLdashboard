"use client";

import { useState, type FormEvent } from "react";
import { ArrowRight, Loader2, MessagesSquare } from "lucide-react";

export function CompanyLogin() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    const data = new FormData(event.currentTarget);
    try {
      const response = await fetch("/api/company/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ identity: data.get("identity"), password: data.get("password") })
      });
      if (response.ok) {
        window.location.replace("/company/whatsapp");
        return;
      }
      const body = await response.json().catch(() => null);
      setError(body?.message || "Could not sign in. Try again.");
    } catch {
      setError("Connection failed. Check your network and try again.");
    }
    setBusy(false);
  }

  const inputStyle = "mt-2 w-full rounded-xl border border-slate-300 px-4 py-3 text-base outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-100";
  return (
    <main className="grid min-h-dvh place-items-center bg-slate-100 px-4 py-12 text-slate-900">
      <form method="post" onSubmit={submit} className="w-full max-w-md rounded-3xl border border-slate-200 bg-white p-6 shadow-sm sm:p-9">
        <div className="mb-8 flex items-center gap-3 font-semibold text-emerald-800">
          <span className="rounded-xl bg-emerald-50 p-2.5"><MessagesSquare aria-hidden size={24}/></span>
          CallFlow
        </div>
        <h1 className="text-3xl font-bold tracking-tight">Company sign in</h1>
        <p className="mt-2 text-sm leading-6 text-slate-600">Use your manager or viewer account to open the shared WhatsApp inbox.</p>
        <label htmlFor="company-identity" className="mt-7 block text-sm font-semibold">Email or mobile number</label>
        <input id="company-identity" name="identity" required maxLength={254} autoComplete="username" autoCapitalize="none" spellCheck={false} className={inputStyle}/>
        <label htmlFor="company-password" className="mt-5 block text-sm font-semibold">Password</label>
        <input id="company-password" name="password" type="password" required maxLength={256} autoComplete="current-password" className={inputStyle}/>
        {error && <p role="alert" className="mt-4 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}
        <button type="submit" disabled={busy} className="mt-7 flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-700 px-4 py-3 font-semibold text-white hover:bg-emerald-800 disabled:opacity-60">
          {busy ? "Signing in…" : "Sign in"}
          {busy ? <Loader2 aria-hidden size={18} className="animate-spin"/> : <ArrowRight aria-hidden size={18}/>}
        </button>
      </form>
    </main>
  );
}
