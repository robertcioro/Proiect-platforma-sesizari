import { waitlistAction } from '../../../../../../../lib/api.server';

type Ctx = { params: Promise<{ slug: string; actiune: string; token: string }> };

const SLUG = /^[a-z0-9-]{1,60}$/;

/** Butoanele „Confirmă” și „Nu mai vreau” ale listei de așteptare (merg și fără JavaScript). */
export async function POST(_request: Request, { params }: Ctx) {
  const { slug, actiune, token } = await params;
  if (!SLUG.test(slug) || (actiune !== 'confirma' && actiune !== 'renunta')) {
    return new Response(null, { status: 404 });
  }
  const result = await waitlistAction(slug, actiune === 'confirma' ? 'confirm' : 'leave', token);
  const page = `/${slug}/programari/anunta/${actiune}/${token}`;
  const q = new URLSearchParams();
  if (!result.ok) q.set('eroare', '1');
  else {
    q.set('gata', result.service ?? '1');
    if (result.serviceId) q.set('serviciu', result.serviceId);
  }
  // 303 + adresă relativă: GET pe pagina rezultatului, pe același domeniu (regula „form-action”).
  return new Response(null, { status: 303, headers: { Location: `${page}?${q}` } });
}
