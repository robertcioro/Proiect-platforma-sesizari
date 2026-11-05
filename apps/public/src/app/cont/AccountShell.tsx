import { ProductLogo } from '@sesizo/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { productBrand, productName } from '../../lib/config';

/** Paginile contului sunt personale: nu se indexează și nu se trimit ca „referrer”. */
export async function accountMetadata(title: string): Promise<Metadata> {
  return {
    title: `${title} – ${await productName()}`,
    robots: { index: false, follow: false },
    referrer: 'no-referrer',
  };
}

/** Cadrul paginilor de cont: logo-ul (spre pagina principală) și titlul. */
export async function AccountShell({
  title,
  intro,
  children,
}: {
  title: string;
  intro?: string;
  children: ReactNode;
}) {
  return (
    <main id="continut" className="page stack account-page">
      <p className="product">
        <Link href="/" className="product-link">
          <ProductLogo name={await productName()} hasLogo={Boolean(await productBrand())} />
        </Link>
      </p>
      <h1>{title}</h1>
      {intro && <p className="lead">{intro}</p>}
      {children}
    </main>
  );
}
