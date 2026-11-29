export const USERNAME_PATTERN = /^[a-zA-Z0-9_]{3,30}$/;
const INTERNAL_EMAIL_DOMAIN = 'accounts.transight.invalid';

export function normalizeUsername(value: string) {return value.trim().toLowerCase();}
export function internalAccountEmail() {return `${crypto.randomUUID()}@${INTERNAL_EMAIL_DOMAIN}`;}
export function isInternalAccountEmail(value: string) {return value.toLowerCase().endsWith(`@${INTERNAL_EMAIL_DOMAIN}`);}
