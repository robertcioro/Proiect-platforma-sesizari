export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Lipsește variabila ${name}. Copiază .env.example în .env.`);
  }
  return value;
}
