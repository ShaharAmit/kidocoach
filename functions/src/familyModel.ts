/**
 * Multi-child data layout (ADR-026). MUST match `utils/children.ts` in the app:
 * the primary child keeps the single-child fields and collections on `users/{uid}`;
 * every other child lives in `users/{uid}.children.{childId}` and `users/{uid}/children/{childId}/...`.
 */

export const PRIMARY_CHILD_ID = 'primary';

const EXTRA_CHILD_ID = /^c[a-z0-9]{8}$/;

/** Fields of `users/{uid}` that describe the primary child. */
export const PRIMARY_CHILD_FIELDS = ['childProfile', 'childName', 'age', 'voice', 'tone', 'avatarId'] as const;

/** Collections a child owns under its root document. */
export const CHILD_COLLECTIONS = ['routines', 'trophies', 'stats', 'awards'] as const;

export function isExtraChildId(value: unknown): value is string {
  return typeof value === 'string' && EXTRA_CHILD_ID.test(value);
}

/** `undefined`/`null` (older clients) and `primary` are the primary child; anything malformed is `null`. */
export function parseChildId(value: unknown): string | null {
  // The callable SDK serializes an `undefined` field as `null`, so both mean "no child given".
  if (value === undefined || value === null || value === PRIMARY_CHILD_ID) return PRIMARY_CHILD_ID;
  return isExtraChildId(value) ? value : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Ids of the children a `users/{uid}` document currently describes. */
export function childIdsOfUserDoc(data: unknown): string[] {
  if (!isRecord(data)) return [];
  const ids: string[] = [];
  if (data.childProfile !== undefined || (typeof data.childName === 'string' && data.childName.trim())) {
    ids.push(PRIMARY_CHILD_ID);
  }
  if (isRecord(data.children)) {
    ids.push(...Object.keys(data.children).filter((id) => isExtraChildId(id) && isRecord((data.children as Record<string, unknown>)[id])));
  }
  return ids;
}

const APPLE_STATE = /^[A-Za-z0-9_-]{16,128}$/;
const APPLE_TOKEN = /^[A-Za-z0-9_.-]{1,4096}$/;
const APPLE_ERROR = /^[a-z_]{1,64}$/;

/**
 * Android deep link that hands Apple's `form_post` sign-in response back to the app
 * (ADR-027). `package` pins the intent to our app, so no other app can receive the tokens.
 * Returns null when the response isn't one our app could have started.
 */
export function appleCallbackIntentUrl(body: unknown, scheme: string, androidPackage: string): string | null {
  if (!isRecord(body) || typeof body.state !== 'string' || !APPLE_STATE.test(body.state)) return null;
  const params = new URLSearchParams({ state: body.state });
  if (typeof body.error === 'string') {
    params.set('error', APPLE_ERROR.test(body.error) ? body.error : 'unknown');
  } else {
    if (typeof body.id_token !== 'string' || !APPLE_TOKEN.test(body.id_token)) return null;
    params.set('id_token', body.id_token);
    if (typeof body.code === 'string' && APPLE_TOKEN.test(body.code)) params.set('code', body.code);
  }
  return `intent://apple-auth?${params.toString()}#Intent;scheme=${scheme};package=${androidPackage};end`;
}
