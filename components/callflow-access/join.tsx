"use client";
import { useState, type FormEvent } from "react";
import { Brand, Identity } from "./forms";
import s from "./access.module.css";

export default function Join() {
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [done, setDone] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const input = Object.fromEntries(new FormData(event.currentTarget));
    if (input.password !== input.confirm) {
      setError("Passwords do not match.");
      return;
    }
    delete input.confirm;
    setBusy(true);
    setError("");
    try {
      const r = await fetch("/api/callflow/signup", {
        method: "POST",
        credentials: "omit",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      });
      const data = await r.json().catch(() => null);
      if (r.status !== 202 || data?.status !== "pending")
        throw new Error(data?.error || "Signup is currently unavailable. Try again.");
      setDone(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className={s.join}>
      <section>
        <Brand />
        {done ? (
          <div role="status">
            <h1>Request received</h1>
            <p>
              New team accounts need owner approval. Once approved, sign in to CallFlow with your mobile
              number and password. Existing logins stay unchanged.
            </p>
          </div>
        ) : (
          <>
            <h1>Join your team</h1>
            <p>
              Your owner will verify your request and assign your company. You can sign in after approval.
            </p>
            <form onSubmit={submit} className={s.form}>
              <Identity />
              <label>
                Confirm password
                <input
                  type="password"
                  name="confirm"
                  minLength={10}
                  maxLength={128}
                  autoComplete="new-password"
                  required
                />
              </label>
              {error && (
                <p role="alert" className={s.warning}>
                  {error}
                </p>
              )}
              <button disabled={busy} className={s.primary}>
                {busy ? "Sending…" : "Request access"}
              </button>
            </form>
          </>
        )}
      </section>
    </div>
  );
}
