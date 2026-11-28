"use client";

import { Download, WifiOff, X } from "lucide-react";
import { useEffect, useState } from "react";

type InstallPrompt = Event & {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

/** Installability without caching customer records or authenticated HTML. */
export function MobileAppSupport() {
  const [offline, setOffline] = useState(false);
  const [prompt, setPrompt] = useState<InstallPrompt | null>(null);
  const [dismissed, setDismissed] = useState(true);
  const [installing, setInstalling] = useState(false);

  useEffect(() => {
    try { setDismissed(window.sessionStorage.getItem("cfl-install-dismissed") === "1"); }
    catch { setDismissed(false); }
    const update = () => setOffline(!navigator.onLine);
    const onInstall = (event: Event) => {
      event.preventDefault();
      setPrompt(event as InstallPrompt);
    };
    const installed = () => setPrompt(null);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    window.addEventListener("beforeinstallprompt", onInstall);
    window.addEventListener("appinstalled", installed);
    if ("serviceWorker" in navigator) {
      void navigator.serviceWorker.register("/sw.js").catch(() => {
        // The dashboard remains usable when installation is unavailable.
      });
    }
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
      window.removeEventListener("beforeinstallprompt", onInstall);
      window.removeEventListener("appinstalled", installed);
    };
  }, []);

  async function install() {
    if (!prompt || installing) return;
    setInstalling(true);
    try {
      await prompt.prompt();
      await prompt.userChoice;
    } catch {
      // Browser policy may refuse a prompt; installation is always optional.
    } finally {
      setPrompt(null);
      setInstalling(false);
    }
  }

  return <>
    {offline ? <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800" role="status"><WifiOff aria-hidden="true" className="mt-0.5 size-4 shrink-0" /><p>You&apos;re offline. Reconnect before saving changes or refreshing data.</p></div> : null}
    {prompt && !dismissed ? <div className="flex items-center gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-3">
      <div className="min-w-0 flex-1"><p className="text-sm font-bold text-emerald-800">CFL on your home screen</p><p className="text-xs text-emerald-700">Open your dashboard like an app.</p></div>
      <button className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-3 py-2 text-sm font-bold text-white" disabled={installing} onClick={() => void install()} type="button"><Download aria-hidden="true" className="size-4" />Install</button>
      <button aria-label="Dismiss install suggestion" className="grid size-9 shrink-0 place-items-center rounded-lg text-emerald-800" onClick={() => { setDismissed(true); try { window.sessionStorage.setItem("cfl-install-dismissed", "1"); } catch { /* Optional preference. */ } }} type="button"><X className="size-4" /></button>
    </div> : null}
  </>;
}
