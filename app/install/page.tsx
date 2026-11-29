import type { Metadata } from "next";
import { AppInstallPage } from "../components/mobile-app";

export const metadata:Metadata = { title:"Install KiranaConnect" };
export default function Install() { return <AppInstallPage />; }
