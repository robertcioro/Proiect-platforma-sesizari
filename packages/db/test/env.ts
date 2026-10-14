function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Lipsește ${name} (vezi .env.example).`);
  return value;
}

export function testUrls() {
  const owner = required('TEST_DATABASE_URL_OWNER');
  const app = required('TEST_DATABASE_URL_APP');
  // Plasă de siguranță: testele golesc baza de date, deci acceptăm doar o bază *_test.
  for (const url of [owner, app]) {
    if (!new URL(url).pathname.endsWith('_test')) {
      throw new Error(`Refuz să rulez testele pe o bază care nu se termină în _test: ${url}`);
    }
  }
  return { owner, app };
}
