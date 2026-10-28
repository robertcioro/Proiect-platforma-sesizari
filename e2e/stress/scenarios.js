// Scenariile testului de stres (k6). Pornite de stress/run.ts, care pregătește datele.
// Toate cererile merg doar spre serverul local de test.
/* global open, __ENV -- funcții ale lui k6 (nu ale Node.js) */
import exec from 'k6/execution';
import http from 'k6/http';
import { check, sleep } from 'k6';
import { Counter } from 'k6/metrics';

const DATA = JSON.parse(open(__ENV.DATA));
const PHOTO = open(__ENV.PHOTO, 'b');
const CAPACITY = __ENV.CAPACITY;
const DEFENSE = __ENV.DEFENSE;

// Răspunsuri așteptate: 409 (doi operatori pe aceeași sesizare), 429 (limita a oprit cererea).
const expected = http.expectedStatuses({ min: 200, max: 399 }, 409, 429);
const serverErrors = new Counter('server_errors_5xx');
const blockedRobots = new Counter('robots_blocked');
const conflicts = new Counter('operator_conflicts_409');

export const options = {
  scenarios: {
    // Cetățeni: de la 2 la 20 de sesizări pe secundă (o treime cu poză), apoi 20/s un minut.
    citizens: {
      executor: 'ramping-arrival-rate',
      exec: 'citizen',
      startRate: 2,
      timeUnit: '1s',
      preAllocatedVUs: 60,
      maxVUs: 150,
      stages: [
        { target: 20, duration: '60s' },
        { target: 20, duration: '60s' },
      ],
    },
    // Vizitatori: 100 de oameni care citesc pagina primăriei, harta și cifrele, în același timp.
    readers: {
      executor: 'constant-vus',
      exec: 'reader',
      vus: 100,
      duration: '60s',
      startTime: '125s',
    },
    // Operatori: toți lucrează deodată pe aceleași sesizări (validări simultane).
    operators: {
      executor: 'constant-vus',
      exec: 'operator',
      vus: DATA.sessions.length,
      duration: '60s',
      startTime: '190s',
    },
    // Val brusc: de 30 de ori mai mulți vizitatori în 10 secunde.
    spike: {
      executor: 'ramping-vus',
      exec: 'reader',
      startVUs: 10,
      stages: [
        { target: 300, duration: '10s' },
        { target: 300, duration: '20s' },
        { target: 0, duration: '5s' },
      ],
      startTime: '255s',
    },
    // Roboți: ghicirea parolei și sesizări în masă, pe serverul cu limitele reale.
    robots: {
      executor: 'constant-arrival-rate',
      exec: 'robot',
      rate: 20,
      timeUnit: '1s',
      duration: '20s',
      preAllocatedVUs: 20,
      startTime: '295s',
    },
  },
  thresholds: {
    server_errors_5xx: ['count==0'],
    'http_req_failed{scenario:citizens}': ['rate<0.01'],
    'http_req_failed{scenario:readers}': ['rate<0.01'],
    'http_req_failed{scenario:operators}': ['rate<0.01'],
    'http_req_duration{scenario:citizens}': ['p(95)<2000'],
    'http_req_duration{scenario:readers}': ['p(95)<800'],
    'http_req_duration{scenario:operators}': ['p(95)<1000'],
    'http_req_duration{scenario:spike}': ['p(95)<3000'],
  },
};

function track(res) {
  if (res.status >= 500) serverErrors.add(1);
  return res;
}

export function citizen() {
  const i = exec.scenario.iterationInTest;
  const altcha = DATA.altchas[i % DATA.altchas.length];
  const fields = {
    categoryId: DATA.categoryIds[i % DATA.categoryIds.length],
    lat: String(45.74 + (i % 100) / 10000),
    lng: String(21.22 + (i % 77) / 10000),
    description: `Sesizare de test la stres nr. ${i}: groapă pe carosabil.`,
    email: `stres-cetatean-${i}@example.test`,
    altcha,
  };
  if (i % 3 === 0) fields.photo = http.file(PHOTO, 'poza.jpg', 'image/jpeg');
  const res = track(
    http.post(`${CAPACITY}/public/institutions/${DATA.slug}/reports`, fields, {
      responseCallback: expected,
      tags: { name: 'trimite sesizare' },
    }),
  );
  check(res, { 'sesizare primită (201)': (r) => r.status === 201 });
}

export function reader() {
  const base = `${CAPACITY}/public/institutions`;
  const params = { responseCallback: expected };
  const res = http.batch([
    ['GET', `${base}/${DATA.slug}`, null, { ...params, tags: { name: 'pagina primăriei' } }],
    ['GET', `${base}/${DATA.slug}/map`, null, { ...params, tags: { name: 'harta' } }],
    ['GET', `${base}/${DATA.slug}/stats`, null, { ...params, tags: { name: 'cifre' } }],
    ['GET', base, null, { ...params, tags: { name: 'lista primăriilor' } }],
  ]);
  res.forEach(track);
  check(res[0], { 'pagina se încarcă (200)': (r) => r.status === 200 });
  sleep(1);
}

export function operator() {
  const cookie = DATA.sessions[(exec.vu.idInTest - 1) % DATA.sessions.length];
  const params = { headers: { Cookie: cookie }, responseCallback: expected };
  const list = track(
    http.get(`${CAPACITY}/reports?filter=new`, { ...params, tags: { name: 'lista sesizărilor' } }),
  );
  if (list.status !== 200) return;
  const items = list.json();
  if (!items.length) {
    sleep(1);
    return;
  }
  // Mai mulți operatori aleg intenționat aceeași sesizare (primele 3): concurență reală.
  const pick = items[Math.floor(Math.random() * Math.min(3, items.length))];
  track(
    http.get(`${CAPACITY}/reports/${pick.id}`, { ...params, tags: { name: 'fișa sesizării' } }),
  );
  const act = track(
    http.post(
      `${CAPACITY}/reports/${pick.id}/actions`,
      JSON.stringify({ type: 'validate', expectedStatus: 'new' }),
      {
        ...params,
        headers: { ...params.headers, 'Content-Type': 'application/json' },
        tags: { name: 'validare' },
      },
    ),
  );
  if (act.status === 409) conflicts.add(1);
  check(act, { 'validată sau deja luată de altul': (r) => r.status === 200 || r.status === 409 });
  sleep(0.5);
}

export function robot() {
  const i = exec.scenario.iterationInTest;
  const params = { responseCallback: expected, headers: { 'Content-Type': 'application/json' } };
  const res =
    i % 2
      ? http.post(
          `${DEFENSE}/auth/login`,
          JSON.stringify({ email: 'admin@demo-nord.example.test', password: `ghicit-${i}` }),
          { ...params, tags: { name: 'robot: ghicește parola' } },
        )
      : http.post(
          `${DEFENSE}/public/institutions/${DATA.slug}/reports`,
          {
            categoryId: DATA.categoryIds[0],
            lat: '45.75',
            lng: '21.22',
            email: `robot${i}@x.test`,
          },
          { responseCallback: expected, tags: { name: 'robot: sesizări în masă' } },
        );
  track(res);
  if (res.status === 429 || res.status === 400 || res.status === 401) blockedRobots.add(1);
  check(res, { 'robotul nu trece': (r) => r.status !== 201 && r.status !== 200 });
}
