import type { Metadata } from "next";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { OPS_ENABLED } from "@/lib/operaciones/cartera";

// The link's token is in the URL: never send it as a referrer or index it.
export const metadata: Metadata = {
  title: "Firma de contrato",
  referrer: "no-referrer",
  robots: { index: false, follow: false },
};

export default function FirmarLayout({ children }: { children: ReactNode }) {
  if (!OPS_ENABLED) notFound();
  return <main className="mx-auto min-h-screen w-full max-w-xl px-4 py-8">{children}</main>;
}
