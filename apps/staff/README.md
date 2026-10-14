# apps/staff

Aplicația de personal (operator, executant, admin), Next.js 16.

- `pnpm staff:dev` (de la rădăcină) – pornește pe http://127.0.0.1:3002 (are nevoie de API: `pnpm api:dev`)
- `/api/*` este trimis mai departe către API (același domeniu, fără CORS); în producție o face reverse proxy-ul
- Textele: `messages/ro.json`
