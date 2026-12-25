import crypto from 'node:crypto';

// The old public demo password must never authenticate or be issued again.
export function isDemoPassword(password: string): boolean {
  return password === 'CodiLearn@2026';
}
export function isNewPasswordAllowed(password: string): boolean {
  return password.length >= 12 && password.length <= 256 && !isDemoPassword(password);
}
export function inaccessiblePassword(): string {
  return crypto.randomBytes(48).toString('base64url');
}
