import { BRAND } from "@/lib/brand";
import { cn } from "@/lib/utils";

/**
 * Wordmark of the active brand (see src/lib/brand.ts). Plain <img> on
 * purpose: it is a small static PNG and next/image would add a loader
 * round trip for no gain. Width follows from the height via the
 * asset's ratio. Brands without an asset yet render their name as text.
 */
export function BrandLogo({ className }: { className?: string }) {
  if (!BRAND.logo) {
    return (
      <span
        className={cn(
          "flex h-7 w-fit items-center text-xl font-semibold tracking-tight text-primary select-none",
          className,
        )}
      >
        {BRAND.name}
      </span>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={BRAND.logo.src}
      alt={BRAND.name}
      width={BRAND.logo.width}
      height={BRAND.logo.height}
      className={cn("h-7 w-auto select-none", className)}
      draggable={false}
    />
  );
}
