"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { Loader2, ShieldAlert } from "lucide-react";
import { cn } from "@/lib/utils";
import { FV_ENABLED, STATUS_LABEL, STATUS_TONE, type Option, type SgSystem } from "@/lib/fv/constants";

export const fieldClass =
  "h-9 w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-60 dark:bg-input/30";

export function Field({
  label,
  required,
  hint,
  children,
  className,
}: {
  label: string;
  required?: boolean;
  hint?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <label className={cn("flex flex-col gap-1.5", className)}>
      <span className="text-xs font-medium text-muted-foreground">
        {label}
        {required && <span className="ml-0.5 text-destructive">*</span>}
      </span>
      {children}
      {hint && <span className="text-[11px] text-muted-foreground/80">{hint}</span>}
    </label>
  );
}

export function NativeSelect({
  value,
  onChange,
  options,
  placeholder = "Seleccionar…",
  disabled,
  required,
}: {
  value: string | null | undefined;
  onChange: (v: string) => void;
  options: Option[];
  placeholder?: string;
  disabled?: boolean;
  required?: boolean;
}) {
  return (
    <select
      className={fieldClass}
      value={value ?? ""}
      onChange={(e) => onChange(e.target.value)}
      disabled={disabled}
      required={required}
    >
      <option value="">{placeholder}</option>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

export function YesNo({
  value,
  onChange,
  disabled,
}: {
  value: boolean | null | undefined;
  onChange: (v: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <div className="flex gap-2">
      {[true, false].map((v) => (
        <button
          key={String(v)}
          type="button"
          disabled={disabled}
          onClick={() => onChange(v)}
          className={cn(
            "h-9 flex-1 rounded-lg border text-sm transition-colors disabled:opacity-60",
            value === v
              ? v
                ? "border-emerald-500/50 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                : "border-red-500/50 bg-red-500/10 text-red-700 dark:text-red-300"
              : "border-border hover:bg-muted",
          )}
        >
          {v ? "Sí" : "No"}
        </button>
      ))}
    </div>
  );
}

export function StatusBadge({ status, labels = STATUS_LABEL }: { status: string; labels?: Record<string, string> }) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium whitespace-nowrap",
        STATUS_TONE[status] ?? "border-border bg-muted",
      )}
    >
      {labels[status] ?? status}
    </span>
  );
}

export function Section({
  step,
  title,
  description,
  actions,
  children,
  muted,
}: {
  step?: string;
  title: string;
  description?: string;
  actions?: ReactNode;
  children: ReactNode;
  muted?: boolean;
}) {
  return (
    <section className={cn("rounded-xl border border-border bg-card p-5", muted && "opacity-70")}>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-foreground">
            {step && <span className="mr-2 font-mono text-xs text-primary">{step}</span>}
            {title}
          </h2>
          {description && <p className="mt-1 text-xs text-muted-foreground">{description}</p>}
        </div>
        {actions}
      </div>
      {children}
    </section>
  );
}

export function Grid({ children, cols = 3 }: { children: ReactNode; cols?: 2 | 3 | 4 }) {
  return (
    <div
      className={cn(
        "grid gap-4",
        cols === 2 && "sm:grid-cols-2",
        cols === 3 && "sm:grid-cols-2 lg:grid-cols-3",
        cols === 4 && "sm:grid-cols-2 lg:grid-cols-4",
      )}
    >
      {children}
    </div>
  );
}

export function ReadValue({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] font-medium text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 text-sm break-words text-foreground">{children || "—"}</dd>
    </div>
  );
}

export function Notice({ tone = "info", children }: { tone?: "info" | "warn" | "danger"; children: ReactNode }) {
  return (
    <div
      className={cn(
        "rounded-lg border px-3 py-2 text-xs leading-relaxed",
        tone === "info" && "border-primary/30 bg-primary/5 text-foreground",
        tone === "warn" && "border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-200",
        tone === "danger" && "border-red-500/40 bg-red-500/10 text-red-800 dark:text-red-200",
      )}
    >
      {children}
    </div>
  );
}

const NAV: Record<SgSystem, { href: string; label: string }[]> = {
  fv: [
    { href: "/farmacovigilancia", label: "Registro maestro" },
    { href: "/farmacovigilancia/nuevo", label: "Nuevo caso" },
    { href: "/farmacovigilancia/psur", label: "PSUR / PBRER" },
    { href: "/farmacovigilancia/beneficio-riesgo", label: "Beneficio-riesgo" },
    { href: "/farmacovigilancia/auditorias", label: "Auditorías y CAPA" },
    { href: "/farmacovigilancia/capacitacion", label: "Capacitación" },
    { href: "/farmacovigilancia/documentos", label: "Documentos" },
    { href: "/farmacovigilancia/cumplimiento", label: "Reinspección" },
    { href: "/farmacovigilancia/configuracion", label: "Organización" },
  ],
  tv: [
    { href: "/tecnovigilancia", label: "Registro maestro" },
    { href: "/tecnovigilancia/nuevo", label: "Nuevo reporte" },
    { href: "/tecnovigilancia/alertas", label: "Alertas, FSCA y retiros" },
    { href: "/tecnovigilancia/auditorias", label: "Auditorías y CAPA" },
    { href: "/tecnovigilancia/capacitacion", label: "Capacitación" },
    { href: "/tecnovigilancia/documentos", label: "Documentos" },
    { href: "/tecnovigilancia/configuracion", label: "Organización" },
  ],
};

export function FvHeader({
  title,
  subtitle,
  actions,
  system = "fv",
}: {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
  system?: SgSystem;
}) {
  const pathname = usePathname();
  const items = NAV[system];
  const root = items[0].href;
  const subPaths = items.slice(1).map((i) => i.href);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-medium tracking-wide text-primary uppercase">
            {system === "fv" ? "Farmacovigilancia · SGFV" : "Tecnovigilancia · SGTV"}
          </p>
          <h1 className="mt-1 text-2xl font-bold text-foreground">{title}</h1>
          {subtitle && <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p>}
        </div>
        {actions}
      </div>
      <nav className="flex gap-1 overflow-x-auto border-b border-border">
        {items.map((item) => {
          const active =
            item.href === root
              ? pathname === root || (pathname.startsWith(`${root}/`) && !subPaths.some((sp) => pathname.startsWith(sp)))
              : pathname.startsWith(item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              className={cn(
                "-mb-px border-b-2 px-3 py-2 text-sm whitespace-nowrap transition-colors",
                active
                  ? "border-primary font-medium text-foreground"
                  : "border-transparent text-muted-foreground hover:text-foreground",
              )}
            >
              {item.label}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}

export function Loading() {
  return (
    <div className="flex h-64 items-center justify-center">
      <Loader2 className="h-6 w-6 animate-spin text-primary" />
    </div>
  );
}

/** Corta el acceso fuera del CRM de EBIA. */
export function FvBrandGate({ children }: { children: ReactNode }) {
  if (!FV_ENABLED) {
    return (
      <div className="flex h-64 flex-col items-center justify-center gap-2 text-center">
        <ShieldAlert className="h-6 w-6 text-muted-foreground" />
        <p className="text-sm text-muted-foreground">Este módulo no está disponible en este CRM.</p>
      </div>
    );
  }
  return <>{children}</>;
}

export function NotAuthorized({ isAdmin, system = "fv" }: { isAdmin: boolean; system?: SgSystem }) {
  return (
    <div className="rounded-xl border border-dashed border-border bg-muted/30 p-8 text-center">
      <ShieldAlert className="mx-auto h-6 w-6 text-muted-foreground" />
      <p className="mt-3 text-sm font-medium text-foreground">
        Acceso restringido al personal del {system === "fv" ? "SGFV" : "SGTV"}
      </p>
      <p className="mx-auto mt-1 max-w-md text-xs text-muted-foreground">
        Por confidencialidad del paciente y del notificador, solo las personas designadas en el Sistema de{" "}
        {system === "fv" ? "Farmacovigilancia" : "Tecnovigilancia"} pueden ver los casos y registros. Puedes registrar un
        reporte nuevo desde la pestaña correspondiente.
        {isAdmin && " Como administrador, designa al Responsable y su equipo en “Organización”."}
      </p>
    </div>
  );
}
