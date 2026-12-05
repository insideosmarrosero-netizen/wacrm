import { cn } from "@/lib/utils";

/**
 * Salud Digna wordmark (same asset as Salud Digna OS:
 * apps/operativo/public/logo-salud-digna.png). Plain <img> on purpose:
 * it is a small static PNG and next/image would add a loader round trip
 * for no gain. Width follows from the height via the PNG's 690×193 ratio.
 */
export function BrandLogo({ className }: { className?: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src="/brand/logo-salud-digna.png"
      alt="Salud Digna"
      width={690}
      height={193}
      className={cn("h-7 w-auto select-none", className)}
      draggable={false}
    />
  );
}
