import { BRAND } from "@/lib/brand";
import { cn } from "@/lib/utils";

/**
 * Logo of this deployment's brand (src/lib/brand.ts). Plain <img> on
 * purpose: small static file, next/image would add a loader round trip.
 * Brands without a logo file yet show their name as a text wordmark
 * in the accent color, sized to the same height.
 */
export function BrandLogo({ className }: { className?: string }) {
  if (!BRAND.logo) {
    return (
      <span
        className={cn(
          "flex h-7 w-fit items-center text-2xl font-bold lowercase leading-none tracking-tight text-primary select-none",
          className
        )}
      >
        {BRAND.name}
      </span>
    );
  }
  const img = (src: string, extra: string, alt: string) => (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt={alt}
      width={BRAND.logo!.width}
      height={BRAND.logo!.height}
      className={cn("h-7 w-auto select-none", className, extra)}
      draggable={false}
    />
  );
  if (!BRAND.logoDark) return img(BRAND.logo.src, "", BRAND.name);
  return (
    <>
      {img(BRAND.logo.src, "[html[data-mode=dark]_&]:hidden", BRAND.name)}
      {img(BRAND.logoDark, "hidden [html[data-mode=dark]_&]:block", "")}
    </>
  );
}
