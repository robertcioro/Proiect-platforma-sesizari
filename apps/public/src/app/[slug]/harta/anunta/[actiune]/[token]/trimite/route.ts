import { citySubscriptionAction } from '../../../../../../../lib/api.server';

type Ctx = { params: Promise<{ slug: string; actiune: string; token: string }> };

const SLUG = /^[a-z0-9-]{1,60}$/;

/** Butoanele „Confirmă” și „Nu mai vreau” (merg și fără JavaScript). */
export async function POST(_request: Request, { params }: Ctx) {
  const { slug, actiune, token } = await params;
  if (!SLUG.test(slug) || (actiune !== 'confirma' && actiune !== 'renunta')) {
    return new Response(null, { status: 404 });
  }
  const ok = await citySubscriptionAction(
    slug,
    actiune === 'confirma' ? 'confirm' : 'leave',
    token,
  );
  const page = `/${slug}/harta/anunta/${actiune}/${token}`;
  // 303 + adresă relativă: GET pe pagina rezultatului, pe același domeniu (regula „form-action”).
  return new Response(null, {
    status: 303,
    headers: { Location: `${page}?${ok ? 'gata=1' : 'eroare=1'}` },
  });
}
