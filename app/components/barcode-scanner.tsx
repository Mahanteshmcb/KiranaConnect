"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { IScannerControls } from "@zxing/browser";
import { ScanBarcode, Video } from "lucide-react";
import { ErrorNote, Sheet } from "./ui";

export function BarcodeButton({ onCode,label="Scan barcode" }:{ onCode:(code:string) => void;label?:string }) {
  const [open,setOpen] = useState(false);
  return <><button type="button" className="quiet-button" aria-label={label} onClick={() => setOpen(true)}><ScanBarcode size={17} /> {label}</button>
    {open && createPortal(<Scanner onClose={() => setOpen(false)} onCode={code => { setOpen(false);onCode(code); }} />,document.body)}</>;
}

function Scanner({ onClose,onCode }:{ onClose:()=>void;onCode:(code:string)=>void }) {
  const [error,setError] = useState("");
  const [mode,setMode] = useState<"idle"|"starting"|"camera"|"image">("idle");
  const [manual,setManual] = useState("");
  const video = useRef<HTMLVideoElement>(null);
  const controls = useRef<IScannerControls>(undefined);
  const active = useRef(true);
  const delivered = useRef(false);
  useEffect(() => {
    active.current = true;
    return () => { active.current=false; controls.current?.stop(); };
  },[]);
  function finish(value:string) {
    const code = value.trim();
    if (!code || code.length > 60) {
      setError("Use a product barcode or SKU of up to 60 characters.");
      return false;
    }
    if (!active.current || delivered.current) return true;
    delivered.current = true;
    controls.current?.stop();
    onCode(code);
    return true;
  }
  async function startCamera() {
    setError("");setMode("starting");
    if (!navigator.mediaDevices?.getUserMedia) {
      setError("Camera access needs HTTPS or localhost. You can use a barcode photo or enter the printed code.");
      setMode("idle");
      return;
    }
    try {
      const { BrowserMultiFormatReader } = await import("@zxing/browser");
      if (!active.current || !video.current) return;
      const reader = new BrowserMultiFormatReader();
      const result = await reader.decodeFromConstraints({ audio:false,video:{ facingMode:{ ideal:"environment" } } },video.current,(value,_error,stream) => {
        if (value && finish(value.getText())) stream.stop();
      });
      if (!active.current || delivered.current) result.stop();
      else { controls.current = result;setMode("camera"); }
    } catch {
      if (!active.current) return;
      setError("The camera could not start. Check browser camera permissions or choose a barcode photo.");
      setMode("idle");
    }
  }
  async function fromPhoto(file:File) {
    if (!file.type.startsWith("image/") || file.size > 15*1024*1024) {
      setError("Choose an image of the barcode up to 15 MB.");
      return;
    }
    controls.current?.stop();setMode("image");setError("");
    const url = URL.createObjectURL(file);
    try {
      const { BrowserMultiFormatReader } = await import("@zxing/browser");
      const result = await new BrowserMultiFormatReader().decodeFromImageUrl(url);
      finish(result.getText());
    } catch { if (active.current) setError("No barcode was found. Try a sharp, well-lit photo of the code."); }
    finally { URL.revokeObjectURL(url);if (active.current && !delivered.current) setMode("idle"); }
  }
  return <Sheet title="Scan a product barcode" onClose={onClose}>
    <div className="form-stack">
      <p className="subtle">Point your camera at the printed barcode or use a barcode scanner that types into the code field.</p>
      {error && <ErrorNote>{error}</ErrorNote>}
      <video ref={video} muted playsInline autoPlay className={`barcode-preview ${mode==="camera" || mode==="starting" ? "" : "barcode-hidden"}`} aria-label="Product barcode camera preview" />
      <button type="button" className="button small" disabled={mode!=="idle"} onClick={() => void startCamera()}><Video size={17} /> {mode==="starting" ? "Starting camera…" : "Open camera"}</button>
      <label className="field">Use a barcode photo<input type="file" accept="image/*" capture="environment" disabled={mode==="image" || mode==="starting"} onChange={event => {
        const file = event.currentTarget.files?.[0];
        if (file) void fromPhoto(file);
        event.currentTarget.value = "";
      }}/></label>
      <form className="form-stack" onSubmit={event => { event.preventDefault();event.stopPropagation();finish(manual); }}>
        <label className="field">Barcode or SKU<input value={manual} maxLength={60} required onChange={event => setManual(event.target.value)} /></label>
        <button type="submit" className="button outline small">Use code</button>
      </form>
    </div>
  </Sheet>;
}
