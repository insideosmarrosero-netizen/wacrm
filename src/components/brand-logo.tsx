import { BRAND } from "@/lib/brand";
import { cn } from "@/lib/utils";

/**
 * Wordmark of the active brand (see src/lib/brand.ts). Plain <img> on
 * purpose: it is a small static PNG and next/image would add a loader
 * round trip for no gain. Width follows from the height via the
 * asset's ratio. Brands without an asset yet render their name as text.
 *
 * When the brand has a dark-mode variant, both images are rendered and
 * CSS keyed on <html data-mode> shows the right one, so there is no
 * flash or hydration mismatch when the boot script switches the mode.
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
  const { logo, logoDark } = BRAND;
  return (
    <>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={logo.src}
        alt={BRAND.name}
        width={logo.width}
        height={logo.height}
        className={cn(
          "h-7 w-auto select-none",
          logoDark && "[[data-mode=dark]_&]:hidden",
          className,
        )}
        draggable={false}
      />
      {logoDark && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={logoDark.src}
          alt={BRAND.name}
          width={logoDark.width}
          height={logoDark.height}
          className={cn(
            "hidden h-7 w-auto select-none [[data-mode=dark]_&]:block",
            className,
          )}
          draggable={false}
        />
      )}
    </>
  );
}
