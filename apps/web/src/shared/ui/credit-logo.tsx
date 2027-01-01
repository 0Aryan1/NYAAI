/**
 * A logo a source's terms require beside its credit, by the name stored with the terms (`library_terms.credit_logo`,
 * migration 0041). Indian Kanoon's terms: the "powered by IKanoon" logo, "full and clearly visible, never altered,
 * resized or partially covered", with its own image for phones. So each image is shown at its own size (max-w-none
 * keeps a narrow column from shrinking it), and the phone image below the `sm` width.
 */
import { cn } from '@/shared/lib/utils';

interface Logo {
  alt: string;
  desktop: { src: string; width: number; height: number };
  mobile: { src: string; width: number; height: number };
}

const LOGOS: Record<string, Logo> = {
  ikanoon: {
    alt: 'powered by IKanoon',
    desktop: { src: '/credits/ikanoon-powered.png', width: 150, height: 61 },
    mobile: { src: '/credits/ikanoon-powered-mobile.png', width: 28, height: 42 },
  },
};

/** The credit logo, or nothing for a name with no image (the credit's words are shown beside it either way). */
export function CreditLogo({ name, className }: { name: string | null | undefined; className?: string }) {
  const logo = name ? LOGOS[name] : undefined;
  if (!logo) return null;
  return (
    <picture className={cn('block shrink-0', className)}>
      <source
        media="(max-width: 639px)"
        srcSet={logo.mobile.src}
        width={logo.mobile.width}
        height={logo.mobile.height}
      />
      <img
        src={logo.desktop.src}
        width={logo.desktop.width}
        height={logo.desktop.height}
        alt={logo.alt}
        className="max-w-none"
      />
    </picture>
  );
}

/** Each logo once, in order, from a list of sources (the logos shown on top of a set of results). */
export function creditLogos(items: { creditLogo?: string | null }[]): string[] {
  return [...new Set(items.flatMap((i) => (i.creditLogo && LOGOS[i.creditLogo] ? [i.creditLogo] : [])))];
}
