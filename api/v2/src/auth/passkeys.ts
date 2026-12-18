import { createHash, randomBytes } from 'node:crypto';

import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type AuthenticatorTransport,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server';
import { sql } from 'kysely';

import { isDuplicateKey, type Database } from '../db/index.js';

/**
 * Passkey sign-in (WebAuthn), the only way into api-v2
 * (docs/agents/admin-auth.md). The server keeps each passkey's public key;
 * nothing stored here lets anyone sign in. A user gets their first passkey,
 * or one for a new device, through a one-time enrollment link an admin
 * makes (or the break-glass command, src/cli/enrollment-link.ts).
 */

/** The site passkeys belong to, from SITE_URL. */
export interface RelyingParty {
  /** The host name passkeys are bound to, e.g. status.amsat.org. */
  id: string;
  /** Shown by the browser when it asks for a passkey. */
  name: string;
  /** The page origin the browser must report, e.g. https://status.amsat.org. */
  origin: string;
}

export function relyingParty(siteUrl: string): RelyingParty {
  const url = new URL(siteUrl);
  return { id: url.hostname, name: 'AMSAT - Satellite Status', origin: url.origin };
}

/** How long a challenge stays usable: the time to pick and unlock a passkey. */
export const CHALLENGE_MINUTES = 5;

/** How long an enrollment link stays usable. */
export const ENROLLMENT_HOURS = 24;

const TIMEOUT_MS = CHALLENGE_MINUTES * 60 * 1000;

type Purpose = 'sign_in' | 'enrollment';

function sha256(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest();
}

/**
 * The WebAuthn user handle for a user. Stable, so registering again on the
 * same device replaces that device's old passkey for the account instead of
 * adding a second one. The users.id, which says nothing about the person.
 */
export function userHandle(userId: number): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(String(userId));
}

/** Stores a fresh single-use challenge and returns it. */
async function newChallenge(db: Database, purpose: Purpose, userId: number | null): Promise<Uint8Array<ArrayBuffer>> {
  await db.deleteFrom('auth_passkey_challenge').where(sql<boolean>`expires_at <= NOW()`).execute();
  const challenge = randomBytes(32);
  await db
    .insertInto('auth_passkey_challenge')
    .values({
      challenge,
      purpose,
      user_id: userId,
      expires_at: sql<Date>`NOW() + INTERVAL ${sql.lit(CHALLENGE_MINUTES)} MINUTE`,
    })
    .execute();
  return new Uint8Array(challenge);
}

/**
 * Uses up a challenge the browser sent back. True only for an unexpired
 * challenge we issued, for this purpose and user; each works once, so a
 * captured answer can't be replayed.
 */
async function consumeChallenge(db: Database, challenge: string, purpose: Purpose, userId: number | null): Promise<boolean> {
  const bytes = Buffer.from(challenge, 'base64url');
  if (bytes.length !== 32) {
    return false;
  }
  let query = db
    .deleteFrom('auth_passkey_challenge')
    .where('challenge', '=', bytes)
    .where('purpose', '=', purpose)
    .where(sql<boolean>`expires_at > NOW()`);
  query = userId === null ? query.where('user_id', 'is', null) : query.where('user_id', '=', userId);
  const result = await query.executeTakeFirst();
  return result.numDeletedRows === 1n;
}

/** Options for the browser's "sign in with a passkey" prompt. */
export async function signInOptions(db: Database, rp: RelyingParty): Promise<PublicKeyCredentialRequestOptionsJSON> {
  return generateAuthenticationOptions({
    rpID: rp.id,
    challenge: await newChallenge(db, 'sign_in', null),
    // Empty: the browser offers whichever passkey for this site the person
    // has (discoverable credentials), so no username is typed first.
    allowCredentials: [],
    userVerification: 'required',
    timeout: TIMEOUT_MS,
  });
}

/**
 * Checks a passkey sign-in. Returns the user's id, or null when the passkey
 * isn't ours, the answer doesn't verify, or the challenge is unknown, used
 * or expired. Whether the user may sign in (disabled) is the caller's call.
 */
export async function verifySignIn(db: Database, rp: RelyingParty, response: AuthenticationResponseJSON): Promise<number | null> {
  const passkey = await db
    .selectFrom('auth_passkey')
    .select(['id', 'user_id', 'credential_id', 'public_key', 'sign_count', 'transports'])
    .where('credential_id', '=', Buffer.from(response.id, 'base64url'))
    .executeTakeFirst();
  if (passkey === undefined) {
    return null;
  }
  // The browser names the account the passkey was made for; it must be the
  // same user the credential is registered to.
  const handle = response.response.userHandle;
  if (handle !== undefined && Buffer.from(handle, 'base64url').toString('utf8') !== String(passkey.user_id)) {
    return null;
  }

  let verified;
  try {
    verified = await verifyAuthenticationResponse({
      response,
      expectedChallenge: (challenge) => consumeChallenge(db, challenge, 'sign_in', null),
      expectedOrigin: rp.origin,
      expectedRPID: rp.id,
      credential: {
        id: passkey.credential_id.toString('base64url'),
        publicKey: new Uint8Array(passkey.public_key),
        counter: passkey.sign_count,
        ...(passkey.transports === null ? {} : { transports: passkey.transports.split(',') as AuthenticatorTransport[] }),
      },
      requireUserVerification: true,
    });
  } catch {
    return null;
  }
  if (!verified.verified) {
    return null;
  }

  await db
    .updateTable('auth_passkey')
    .set({
      sign_count: verified.authenticationInfo.newCounter,
      backed_up: verified.authenticationInfo.credentialBackedUp ? 1 : 0,
      last_used_at: sql<Date>`NOW()`,
    })
    .where('id', '=', passkey.id)
    .execute();
  return passkey.user_id;
}

/**
 * Makes a one-time enrollment link for a user, replacing any unused one.
 * Returns the token, which goes after the # in the link (so it never
 * reaches a server log or a Referer header), and when it expires.
 */
export async function createEnrollment(
  db: Database,
  userId: number,
  createdBy: number | null,
): Promise<{ token: string; expiresAt: Date }> {
  const token = randomBytes(32).toString('base64url');
  await db.transaction().execute(async (trx) => {
    await trx
      .deleteFrom('auth_passkey_link')
      .where((eb) => eb.or([eb('user_id', '=', userId), eb(sql`expires_at`, '<=', sql`NOW()`)]))
      .execute();
    await trx
      .insertInto('auth_passkey_link')
      .values({
        token_hash: sha256(token),
        user_id: userId,
        created_by: createdBy,
        expires_at: sql<Date>`NOW() + INTERVAL ${sql.lit(ENROLLMENT_HOURS)} HOUR`,
      })
      .execute();
  });
  const row = await db
    .selectFrom('auth_passkey_link')
    .select('expires_at')
    .where('token_hash', '=', sha256(token))
    .executeTakeFirstOrThrow();
  return { token, expiresAt: row.expires_at };
}

/** The link a user opens to register a passkey. */
export function enrollmentUrl(siteUrl: string, token: string): string {
  return `${siteUrl}/admin/enroll#${token}`;
}

export interface Enrollment {
  user_id: number;
  username: string;
  display_name: string | null;
}

/** The enrolling user for an unexpired link, or null. Disabled users get null. */
export async function findEnrollment(db: Database, token: string): Promise<Enrollment | null> {
  const row = await db
    .selectFrom('auth_passkey_link as e')
    .innerJoin('users as u', 'u.id', 'e.user_id')
    .select(['u.id as user_id', 'u.username', 'u.display_name'])
    .where('e.token_hash', '=', sha256(token))
    .where(sql<boolean>`e.expires_at > NOW()`)
    .where('u.disabled_at', 'is', null)
    .executeTakeFirst();
  return row ?? null;
}

/** Options for the browser's "create a passkey" prompt. */
export async function enrollmentOptions(
  db: Database,
  rp: RelyingParty,
  enrollment: Enrollment,
): Promise<PublicKeyCredentialCreationOptionsJSON> {
  const existing = await db
    .selectFrom('auth_passkey')
    .select(['credential_id', 'transports'])
    .where('user_id', '=', enrollment.user_id)
    .execute();
  return generateRegistrationOptions({
    rpName: rp.name,
    rpID: rp.id,
    userName: enrollment.username,
    userID: userHandle(enrollment.user_id),
    userDisplayName: enrollment.display_name ?? enrollment.username,
    challenge: await newChallenge(db, 'enrollment', enrollment.user_id),
    timeout: TIMEOUT_MS,
    attestationType: 'none',
    // A device that already has one of this user's passkeys isn't offered
    // again.
    excludeCredentials: existing.map((p) => ({
      id: p.credential_id.toString('base64url'),
      ...(p.transports === null ? {} : { transports: p.transports.split(',') as AuthenticatorTransport[] }),
    })),
    authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
  });
}

/**
 * Checks a new passkey and registers it, using up the link. Returns false
 * when the passkey doesn't verify, or the link was used meanwhile.
 */
export async function completeEnrollment(
  db: Database,
  rp: RelyingParty,
  token: string,
  enrollment: Enrollment,
  name: string,
  response: RegistrationResponseJSON,
): Promise<boolean> {
  let verified;
  try {
    verified = await verifyRegistrationResponse({
      response,
      expectedChallenge: (challenge) => consumeChallenge(db, challenge, 'enrollment', enrollment.user_id),
      expectedOrigin: rp.origin,
      expectedRPID: rp.id,
      requireUserVerification: true,
    });
  } catch {
    return false;
  }
  if (!verified.verified) {
    return false;
  }
  const info = verified.registrationInfo;

  try {
    return await db.transaction().execute(async (trx) => {
    // Only one registration per link, however many tabs race for it.
    const used = await trx
      .deleteFrom('auth_passkey_link')
      .where('token_hash', '=', sha256(token))
      .where(sql<boolean>`expires_at > NOW()`)
      .executeTakeFirst();
    if (used.numDeletedRows !== 1n) {
      return false;
    }
    await trx
      .insertInto('auth_passkey')
      .values({
        user_id: enrollment.user_id,
        credential_id: Buffer.from(info.credential.id, 'base64url'),
        public_key: Buffer.from(info.credential.publicKey),
        sign_count: info.credential.counter,
        transports: info.credential.transports?.join(',') ?? null,
        name,
        backed_up: info.credentialBackedUp ? 1 : 0,
      })
      .execute();
    return true;
    });
  } catch (error) {
    // The same passkey registered twice (two links, one device).
    if (isDuplicateKey(error)) {
      return false;
    }
    throw error;
  }
}
