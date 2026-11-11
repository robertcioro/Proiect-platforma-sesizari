import { confirmAppointment } from '../../../../../../lib/api.server';

type Ctx = { params: Promise<{ slug: string; token: string }> };

const SLUG = /^[a-z0-9-]{1,60}$/;

/** Butonul „Confirmă programarea” (formular simplu, merge și fără JavaScript). */
export async function POST(_request: Request, { params }: Ctx) {
  const { slug, token } = await params;
  if (!SLUG.test(slug)) return new Response(null, { status: 404 });
  const result = await confirmAppointment(slug, token);
  const target = result.ok
    ? `/${slug}/programarea-mea/${result.manageToken}?gata=${
        result.appointment.status === 'awaiting_approval' ? 'asteapta' : 'confirmata'
      }`
    : `/${slug}/programari/confirma/${token}?eroare=${result.reason}`;
  // 303: browserul deschide pagina rezultatului cu GET (reîncărcarea nu retrimite formularul).
  // Adresă relativă: rămâne pe același domeniu (altfel regula „form-action 'self'” o blochează).
  return new Response(null, { status: 303, headers: { Location: target } });
}
