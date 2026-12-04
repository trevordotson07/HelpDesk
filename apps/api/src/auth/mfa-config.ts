export function readMfaEncryptionKey(environment: NodeJS.ProcessEnv = process.env): string | null {
  const key = environment.TOTP_ENCRYPTION_KEY?.trim();
  if (!key) return null;
  if (key.length < 32) {
    throw new Error("TOTP_ENCRYPTION_KEY must contain at least 32 characters of random data. Generate one with openssl rand -base64 32.");
  }
  return key;
}

export function isMfaEncryptionConfigured(environment: NodeJS.ProcessEnv = process.env): boolean {
  return readMfaEncryptionKey(environment) !== null;
}
