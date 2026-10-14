import { redirect } from 'next/navigation';
import { getMe } from '../../lib/api.server';
import { productName } from '../../lib/config';
import { LoginFlow } from './LoginFlow';

export default async function LoginPage() {
  if (await getMe()) redirect('/');
  return (
    <main id="continut" className="login">
      <p className="product">{await productName()}</p>
      <LoginFlow />
    </main>
  );
}
