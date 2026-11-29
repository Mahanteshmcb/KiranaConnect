"use client";

import Link from "next/link";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { ArrowLeft, Check, Download, Ellipsis, Globe, Share, Smartphone, WifiOff } from "lucide-react";

interface InstallEvent extends Event {
  prompt():Promise<void>;
  userChoice:Promise<{ outcome:"accepted" | "dismissed" }>;
}
const AppContext = createContext<{
  online:boolean; installed:boolean; platform:"ios"|"android"|"other"; prompt?:InstallEvent; consume:()=>void;
}>({ online:true,installed:false,platform:"other",consume:()=>{} });

export function MobileAppProvider({ children }:{ children:ReactNode }) {
  const [online,setOnline] = useState(true);
  const [installed,setInstalled] = useState(false);
  const [platform,setPlatform] = useState<"ios"|"android"|"other">("other");
  const [prompt,setPrompt] = useState<InstallEvent>();
  useEffect(() => {
    const standalone = window.matchMedia("(display-mode: standalone)");
    const state = navigator as Navigator & { standalone?:boolean };
    const updateDisplay = () => setInstalled(standalone.matches || !!state.standalone);
    const updateOnline = () => setOnline(navigator.onLine);
    const capture = (event:Event) => { event.preventDefault();setPrompt(event as InstallEvent); };
    const appInstalled = () => { setInstalled(true);setPrompt(undefined); };
    window.addEventListener("beforeinstallprompt",capture);
    window.addEventListener("appinstalled",appInstalled);
    window.addEventListener("online",updateOnline);
    window.addEventListener("offline",updateOnline);
    standalone.addEventListener("change",updateDisplay);
    const agent = navigator.userAgent;
    setPlatform(/iPad|iPhone|iPod/.test(agent) || (navigator.platform==="MacIntel" && navigator.maxTouchPoints>1)
      ? "ios" : /Android/i.test(agent) ? "android" : "other");
    updateDisplay();updateOnline();
    if (process.env.NODE_ENV === "production" && window.isSecureContext && "serviceWorker" in navigator) {
      void navigator.serviceWorker.register("/sw.js",{ scope:"/",updateViaCache:"none" }).catch(() => {
        // The website remains available if browser policy prevents registration.
      });
    }
    return () => {
      window.removeEventListener("beforeinstallprompt",capture);
      window.removeEventListener("appinstalled",appInstalled);
      window.removeEventListener("online",updateOnline);
      window.removeEventListener("offline",updateOnline);
      standalone.removeEventListener("change",updateDisplay);
    };
  },[]);
  return <AppContext value={{ online,installed,platform,prompt,consume:()=>setPrompt(undefined) }}>{children}</AppContext>;
}

export function useMobileApp() { return useContext(AppContext); }

export function OfflineNotice() {
  return <div className="offline-notice" role="status"><WifiOff size={17} />
    <span>You’re offline. Reconnect to see current stock and place orders.</span></div>;
}

export function AppInstallPage() {
  const { installed,platform,prompt,consume } = useMobileApp();
  const [result,setResult] = useState("");
  async function install() {
    if (!prompt) return;
    try {
      await prompt.prompt();
      const choice = await prompt.userChoice;
      setResult(choice.outcome==="accepted" ? "Installation started. Open KiranaConnect from your home screen." : "Install any time from your browser menu.");
    } catch { setResult("Use your browser menu to add KiranaConnect."); }
    finally { consume(); }
  }
  return <main className="wrap app-install">
    <Link href="/" className="quiet-button"><ArrowLeft size={17} /> Back to KiranaConnect</Link>
    <section className="panel install-panel">
      <img src="/app-icons/kirana-192.png" alt="" width={70} height={70} />
      <h1>{installed ? "KiranaConnect is installed" : "Install KiranaConnect"}</h1>
      <p>Open your neighbourhood grocery shop from your home screen.</p>
      {installed ? <Link href="/" className="button"><Check size={17} /> Open KiranaConnect</Link>
        : <>{prompt && <button type="button" className="button" onClick={() => void install()}><Download size={17} /> Install app</button>}
          {result && <p role="status">{result}</p>}
          {platform !== "ios" && <section>
            <h2><Smartphone size={18} /> Android</h2>
            <ol><li>Open KiranaConnect in Chrome or your regular browser.</li><li>Open the browser menu <Ellipsis size={16} aria-label="Menu" />.</li>
              <li>Choose <strong>Install app</strong> or <strong>Add to Home screen</strong>.</li></ol>
          </section>}
          {platform !== "android" && <section>
            <h2><Share size={18} /> iPhone and iPad</h2>
            <ol><li>Open KiranaConnect in Safari.</li><li>Tap <strong>Share</strong>.</li>
              <li>Choose <strong>Add to Home Screen</strong>, then tap <strong>Add</strong>.</li></ol>
          </section>}
          {!prompt && platform==="other" && <p><Globe size={17} /> On desktop, use the install option in a supported browser.</p>}
        </>}
    </section>
  </main>;
}
