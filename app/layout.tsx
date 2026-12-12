import type { Metadata } from "next";
import "./globals.css";
import { PRODUCT_NAME } from "./lib/ui/product";

export const metadata: Metadata = {
  title: PRODUCT_NAME,
  description: `${PRODUCT_NAME}: simulazione di bollette elettriche e gas con dati autorizzati dal server.`,
  applicationName: PRODUCT_NAME,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="it" className="h-full antialiased">
      <body className="min-h-full flex flex-col">{children}<small className="app-build" aria-label="Versione">Versione {(process.env.VERCEL_GIT_COMMIT_SHA ?? "locale").slice(0, 7)}</small></body>
    </html>
  );
}
