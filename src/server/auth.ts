import crypto from 'node:crypto';

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function generateToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

export function generateGuestUserId(): string {
  return 'player-' + crypto.randomBytes(5).toString('hex');
}

export function extractBearerToken(authHeader: string | undefined): string | null {
  return authHeader?.trim().match(/^Bearer\s+(\S+)$/i)?.[1] ?? null;
}
