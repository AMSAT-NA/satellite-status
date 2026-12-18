import { WebAuthnError } from '@simplewebauthn/browser';

/**
 * What to tell someone when the browser's passkey prompt fails. Closing the
 * prompt is the usual case and isn't an error worth alarming anyone about.
 */
export function passkeyErrorMessage(error: unknown): string {
  const name = error instanceof WebAuthnError ? (error.cause as Error | undefined)?.name : (error as Error | undefined)?.name;
  if (name === 'NotAllowedError' || name === 'AbortError') {
    return 'The passkey prompt was closed or timed out. Try again when you’re ready.';
  }
  if (name === 'InvalidStateError' || (error instanceof WebAuthnError && error.code === 'ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED')) {
    return 'This device already has a passkey for this account. Use it to sign in, or register a different device.';
  }
  if (name === 'SecurityError' || name === 'NotSupportedError') {
    return 'This browser can’t use passkeys here. Try an up-to-date Chrome, Edge, Firefox or Safari.';
  }
  return 'The passkey didn’t work. Try again.';
}

/** A starting name for a new passkey, from the browser; the user can change it. */
export function guessDeviceName(userAgent: string): string {
  if (/iPhone/.test(userAgent)) return 'iPhone';
  if (/iPad/.test(userAgent)) return 'iPad';
  if (/Android/.test(userAgent)) return 'Android phone';
  if (/Macintosh|Mac OS X/.test(userAgent)) return 'Mac';
  if (/Windows/.test(userAgent)) return 'Windows PC';
  if (/CrOS/.test(userAgent)) return 'Chromebook';
  if (/Linux/.test(userAgent)) return 'Linux computer';
  return 'Passkey';
}
