import { redirect } from 'next/navigation';
import { getMe } from '../../lib/api.server';
import { ProductLogo } from '@sesizo/ui';
import { productBrand, productName } from '../../lib/config';
import { LoginFlow } from './LoginFlow';

export default async function LoginPage() {
  if (await getMe()) redirect('/');
  return (
    <main id="continut" className="login">
      <p className="product">
        <ProductLogo name={await productName()} hasLogo={Boolean(await productBrand())} />
      </p>
      <LoginFlow />
    </main>
  );
}
