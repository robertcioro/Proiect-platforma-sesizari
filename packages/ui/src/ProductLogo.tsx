import { cx } from './cx';

export interface ProductLogoProps {
  /** Numele produsului (din PRODUCT_NAME): textul alternativ al logo-ului sau textul afișat. */
  name: string;
  /** Există un logo configurat (PRODUCT_BRAND)? Altfel se afișează doar numele. */
  hasLogo: boolean;
  /** compact: fără slogan; complet: cu slogan; alb: pentru fundal închis. */
  variant?: 'compact' | 'complet' | 'alb';
  className?: string;
}

const FILES = { compact: 'logo-compact.svg', complet: 'logo.svg', alb: 'logo-alb.svg' } as const;
// Proporțiile fișierelor (lățime / înălțime), ca pagina să nu „sară” la încărcare.
const RATIO = { compact: 524 / 136, complet: 634 / 180, alb: 634 / 180 } as const;

/** Logo-ul produsului, din configurare; fără logo configurat, numele ca text. */
export function ProductLogo({ name, hasLogo, variant = 'compact', className }: ProductLogoProps) {
  if (!hasLogo) return <span className={cx('ui-product-name', className)}>{name}</span>;
  const height = 32;
  const img = (
    <img
      src={`/brand/${FILES[variant]}`}
      alt={name}
      height={height}
      width={Math.round(height * RATIO[variant])}
      className={cx('ui-product-logo', className)}
    />
  );
  if (variant === 'alb') return img;
  // Modul întunecat: logo-ul alb. Amândouă sunt în pagină; CSS-ul o arată pe cea potrivită
  // aspectului (al dispozitivului sau ales de persoană), fără să aștepte JavaScript.
  return (
    <>
      <img
        src={`/brand/${FILES[variant]}`}
        alt={name}
        height={height}
        width={Math.round(height * RATIO[variant])}
        className={cx('ui-product-logo', 'ui-product-logo--light', className)}
      />
      <img
        src={`/brand/${FILES.alb}`}
        alt={name}
        height={height}
        width={Math.round(height * RATIO.alb)}
        className={cx('ui-product-logo', 'ui-product-logo--dark', className)}
      />
    </>
  );
}
