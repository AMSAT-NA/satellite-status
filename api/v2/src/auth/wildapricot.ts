/**
 * WildApricot member sign-in (#44; docs/agents/wildapricot-auth.md).
 *
 * WildApricot's SSO service is an OAuth 2.0 authorization code flow. The
 * member signs in on AMSAT's WildApricot site (launch.amsat.org) and comes
 * back with a one-time code. api-v2 swaps the code for a token, using the
 * client secret, and reads the member's own contact record with it
 * (scope contacts_me). The token isn't kept.
 *
 * Everything that talks to WildApricot is behind WildApricotClient, so
 * tests can stand in a fake: CI can't reach WildApricot.
 */

export interface WildApricotConfig {
  /** AMSAT's WildApricot site, scheme + host: https://launch.amsat.org. */
  siteUrl: string;
  /** The Account # on WildApricot's Settings > Account page. */
  accountId: number;
  clientId: string;
  clientSecret: string;
}

/** What api-v2 uses from a member's WildApricot contact record. */
export interface WildApricotMember {
  contactId: number;
  firstName: string | null;
  lastName: string | null;
  /** Membership status as WildApricot names it (Active, Lapsed, PendingRenewal, ...). */
  status: string | null;
  /** The Call Sign field, as typed in the profile (not normalized). */
  callsign: string | null;
  /** The AMSAT Member Number field. */
  memberNumber: string | null;
  /**
   * Which top-level properties and field names WildApricot sent (names
   * only, never values), logged at sign-in so a missing field can be traced.
   */
  seen?: { keys: string[]; fields: string[] };
}

export interface WildApricotClient {
  /** Where to send the browser to sign in. */
  authorizeUrl(state: string, redirectUri: string): string;
  /** Swaps the one-time code for a token and reads the member's record. */
  fetchMember(code: string, redirectUri: string): Promise<WildApricotMember>;
}

const TOKEN_URL = 'https://oauth.wildapricot.org/auth/token';
const API_URL = 'https://api.wildapricot.org/v2.2';
/** WildApricot's Public API, for the signed-in member's own custom fields. */
const PUBLIC_API_URL = 'https://api.wildapricot.org/publicview/v1';
/** The only scope WildApricot's SSO accepts. */
const SCOPE = 'contacts_me';
const TIMEOUT_MS = 10_000;

/**
 * Members whose status is one of these can sign in (decision 1): current
 * members, including those whose renewal is pending. Compared ignoring case,
 * spaces and punctuation, since the API and the admin screens spell them
 * differently ("PendingRenewal", "Pending - Renewal").
 */
export const SIGN_IN_STATUSES = ['active', 'pendingrenewal'] as const;

function simplify(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, '');
}

export function canSignIn(member: WildApricotMember): boolean {
  return member.status !== null && (SIGN_IN_STATUSES as readonly string[]).includes(simplify(member.status));
}

/** AMSAT's custom fields, by the names WildApricot shows (compared like statuses). */
export const CALLSIGN_FIELD = 'Call Sign';
export const MEMBER_NUMBER_FIELD = 'AMSAT Member Number';

interface FieldValue {
  FieldName?: unknown;
  SystemCode?: unknown;
  Value?: unknown;
}

/** A field's value as text: strings and numbers as they are, choices by their label. */
function text(value: unknown): string | null {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed === '' ? null : trimmed;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  if (typeof value === 'object' && value !== null && 'Label' in value) {
    return text((value as { Label: unknown }).Label);
  }
  return null;
}

/**
 * Reads GET /accounts/{id}/contacts/me?includeDetails=true. Custom fields
 * are only in FieldValues, which includeDetails adds. Status is read from
 * the contact's Status, or else from its membership status field.
 */
export function parseContact(body: unknown): WildApricotMember {
  if (typeof body !== 'object' || body === null) {
    throw new Error('WildApricot returned no contact.');
  }
  const contact = body as Record<string, unknown>;
  const id = contact['Id'];
  if (typeof id !== 'number' || !Number.isInteger(id) || id <= 0) {
    throw new Error('WildApricot contact has no Id.');
  }
  const fields = Array.isArray(contact['FieldValues']) ? (contact['FieldValues'] as FieldValue[]) : [];
  const field = (name: string) => {
    const match = fields.find((f) => typeof f.FieldName === 'string' && simplify(f.FieldName) === simplify(name));
    return match === undefined ? null : text(match.Value);
  };
  const statusField = fields.find((f) => f.SystemCode === 'Status');
  return {
    contactId: id,
    firstName: text(contact['FirstName']),
    lastName: text(contact['LastName']),
    status: text(contact['Status']) ?? (statusField === undefined ? null : text(statusField.Value)) ?? field('Membership status'),
    callsign: field(CALLSIGN_FIELD),
    memberNumber: field(MEMBER_NUMBER_FIELD),
    seen: {
      keys: Object.keys(contact).sort(),
      fields: fields.map((f) => (typeof f.FieldName === 'string' ? f.FieldName : '?')),
    },
  };
}

export function wildApricotClient(config: WildApricotConfig, fetchFn: typeof fetch = globalThis.fetch): WildApricotClient {
  return {
    authorizeUrl(state, redirectUri) {
      const url = new URL('/sys/login/OAuthLogin', config.siteUrl);
      url.search = new URLSearchParams({
        client_id: config.clientId,
        redirect_uri: redirectUri,
        scope: SCOPE,
        state,
      }).toString();
      return url.toString();
    },

    async fetchMember(code, redirectUri) {
      const tokenResponse = await fetchFn(TOKEN_URL, {
        method: 'POST',
        headers: {
          authorization: `Basic ${Buffer.from(`${config.clientId}:${config.clientSecret}`).toString('base64')}`,
          'content-type': 'application/x-www-form-urlencoded',
          accept: 'application/json',
        },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code,
          client_id: config.clientId,
          redirect_uri: redirectUri,
          scope: SCOPE,
        }).toString(),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!tokenResponse.ok) {
        throw new Error(`WildApricot token request failed: HTTP ${tokenResponse.status}`);
      }
      const token = ((await tokenResponse.json()) as { access_token?: unknown }).access_token;
      if (typeof token !== 'string' || token === '') {
        throw new Error('WildApricot token response has no access_token.');
      }

      const headers = { authorization: `Bearer ${token}`, accept: 'application/json' };
      const meResponse = await fetchFn(`${API_URL}/accounts/${config.accountId}/contacts/me?includeDetails=true`, {
        headers,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!meResponse.ok) {
        throw new Error(`WildApricot contacts/me failed: HTTP ${meResponse.status}`);
      }
      const me = parseContact(await meResponse.json());
      if (me.seen !== undefined && me.seen.fields.length > 0) {
        return me;
      }
      // The Admin API's contacts/me ignores includeDetails for a member's own
      // token, and /contacts/{id} answers 403 (first real sign-in,
      // 2026-12-18). Custom fields come from the Public API's contacts/me,
      // with the same token. Status and name stay from the Admin API.
      const publicResponse = await fetchFn(`${PUBLIC_API_URL}/accounts/${config.accountId}/contacts/me?includeDetails=true`, {
        headers,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!publicResponse.ok) {
        return { ...me, seen: { keys: me.seen?.keys ?? [], fields: [`(publicview contacts/me: HTTP ${publicResponse.status})`] } };
      }
      const details = parseContact(await publicResponse.json());
      return {
        ...me,
        callsign: details.callsign,
        memberNumber: details.memberNumber,
        seen: { keys: me.seen?.keys ?? [], fields: details.seen?.fields ?? [] },
      };
    },
  };
}
