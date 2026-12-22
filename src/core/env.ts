export function requireEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Variable ${name} manquante dans le fichier .env.`);
  return value;
}

export function readKey(): Buffer {
  const hex = requireEnv('MURMURE_KEY');
  if (!/^[0-9a-f]{64}$/i.test(hex)) throw new Error('MURMURE_KEY doit contenir 64 caractères hexadécimaux.');
  return Buffer.from(hex, 'hex');
}
