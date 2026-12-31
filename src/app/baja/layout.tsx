import type { Metadata } from "next";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { PROSPECT_BRAND } from "@/lib/operaciones/prospectos-marca";

// The link's token is in the URL: never send it as a referrer or index it.
export const metadata: Metadata = {
  title: "Dejar de recibir mensajes",
  referrer: "no-referrer",
  robots: { index: false, follow: false },
};

export default function BajaLayout({ children }: { children: ReactNode }) {
  if (!PROSPECT_BRAND.company) notFound();
  return <main className="flex min-h-screen items-center justify-center bg-[#EEF3EF] px-4 py-10 text-[#26302A]">{children}</main>;
}
