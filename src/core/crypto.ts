import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from 'node:crypto';

export interface Vault {
  seal(text: string): string;
  open(sealed: string): string;
  fingerprint(guildId: string, userId: string): string;
}

export function createVault(key: Buffer): Vault {
  if (key.length !== 32) throw new Error('MURMURE_KEY doit contenir 32 octets (64 caractères hexadécimaux).');
  const derive = (use: string) => Buffer.from(hkdfSync('sha256', key, Buffer.alloc(0), `murmure:${use}`, 32));
  const sealKey = derive('seal');
  const printKey = derive('fingerprint');
  return {
    seal(text) {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', sealKey, iv);
      const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url');
    },
    open(sealed) {
      const raw = Buffer.from(sealed, 'base64url');
      const decipher = createDecipheriv('aes-256-gcm', sealKey, raw.subarray(0, 12), { authTagLength: 16 });
      decipher.setAuthTag(raw.subarray(12, 28));
      return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
    },
    // Propre à chaque serveur : on ne peut pas relier un membre d'un serveur à l'autre.
    fingerprint: (guildId, userId) => createHmac('sha256', printKey).update(`${guildId}:${userId}`).digest('hex'),
  };
}
