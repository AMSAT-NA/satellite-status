import bcrypt from 'bcryptjs';

/** bcrypt cost for new hashes (docs/agents/admin-auth.md). */
const COST = 12;

/** Shortest password api-v2 accepts when one is set. */
export const MIN_PASSWORD_LENGTH = 12;

/** bcrypt only reads the first 72 bytes, so longer passwords are refused. */
export const MAX_PASSWORD_BYTES = 72;

/**
 * Checks a password against a stored bcrypt hash. Accepts the `$2y$`
 * hashes PHP's password_hash wrote, so v1 admins keep their passwords.
 */
export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  if (!/^\$2[aby]\$\d\d\$/.test(hash)) {
    return false;
  }
  return bcrypt.compare(password, hash);
}

/**
 * Hashes a new password. Written with the `$2y$` label PHP uses (same
 * algorithm and bytes as `$2b$`), so frontend-v1's login accepts it while
 * both admins run.
 */
export async function hashPassword(password: string): Promise<string> {
  const hash = await bcrypt.hash(password, COST);
  return hash.replace(/^\$2[ab]\$/, '$2y$');
}

/**
 * A hash of a random password, compared against when a username doesn't
 * exist, so a failed sign-in takes as long whether or not the user exists.
 */
export const DUMMY_HASH = bcrypt.hashSync(crypto.randomUUID(), COST);

/** Why a new password is refused, or null when it's acceptable. */
export function passwordProblem(password: string): string | null {
  if (password.length < MIN_PASSWORD_LENGTH) {
    return `Passwords need at least ${MIN_PASSWORD_LENGTH} characters.`;
  }
  if (Buffer.byteLength(password, 'utf8') > MAX_PASSWORD_BYTES) {
    return `Passwords can be at most ${MAX_PASSWORD_BYTES} bytes long.`;
  }
  return null;
}
