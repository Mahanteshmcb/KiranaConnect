import type { Metadata, Viewport } from "next";
import "@fontsource-variable/dm-sans";
import "@fontsource/playfair-display/500.css";
import "@fontsource/playfair-display/600.css";
import "./styles.css";
import { MobileAppProvider } from "./components/mobile-app";
import "./mobile.css";

export const metadata: Metadata = {
  title:"KiranaConnect | Your neighbourhood kirana",
  description:"Shop fresh produce and pantry staples from neighbourhood kirana stores.",
  manifest:"/manifest.webmanifest",
  appleWebApp:{ capable:true,title:"KiranaConnect",statusBarStyle:"default" },
  icons:{ icon:"/app-icons/kirana-192.png",apple:"/app-icons/kirana-180.png" },
};

export const viewport:Viewport = { themeColor:"#17483a",viewportFit:"cover" };

export default function Layout({ children }: Readonly<{ children:React.ReactNode }>) {
  return <html lang="en-IN"><body><MobileAppProvider>{children}</MobileAppProvider></body></html>;
}
