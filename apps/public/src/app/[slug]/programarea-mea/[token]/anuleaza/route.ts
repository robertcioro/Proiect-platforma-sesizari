import { cancelMyAppointment } from '../../../../../lib/api.server';

type Ctx = { params: Promise<{ slug: string; token: string }> };

const SLUG = /^[a-z0-9-]{1,60}$/;

/** „Da, anulează” (formular simplu, merge și fără JavaScript). */
export async function POST(_request: Request, { params }: Ctx) {
  const { slug, token } = await params;
  if (!SLUG.test(slug)) return new Response(null, { status: 404 });
  const result = await cancelMyAppointment(slug, token);
  const state = result.ok ? 'gata=anulata' : `eroare=${result.reason}`;
  // Adresă relativă: rămâne pe același domeniu (vezi programari/confirma/.../trimite).
  return new Response(null, {
    status: 303,
    headers: { Location: `/${slug}/programarea-mea/${token}?${state}` },
  });
}
