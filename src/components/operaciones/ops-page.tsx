"use client";

import type { ReactNode } from "react";
import { OIKOS_ENABLED } from "@/lib/oikos/casa";
import { OPS_ENABLED } from "@/lib/operaciones/cartera";

/** Shell for every operations module page: title, subtitle and the EBIA-only gate (`everyBrand` also opens it in Salud Digna). */
export function OpsPage({
  title,
  subtitle,
  everyBrand = false,
  children,
}: {
  title: string;
  subtitle?: string;
  everyBrand?: boolean;
  children: ReactNode;
}) {
  if (OIKOS_ENABLED || (!OPS_ENABLED && !everyBrand)) {
    return <p className="py-16 text-center text-sm text-muted-foreground">Este módulo no está disponible en este CRM.</p>;
  }
  return (
    <div className="mx-auto w-full max-w-6xl space-y-6 p-4 sm:p-6">
      <div>
        <h1 className="text-2xl font-bold text-foreground">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p>}
      </div>
      {children}
    </div>
  );
}
