import { redirect } from 'react-router';

import { ADMIN_HOME } from '~/api/auth';
import { api } from '~/api/client';

/** POST-only: ends the session, then shows the sign-in page. */
export async function clientAction() {
  await api.POST('/api/v2/auth/sign-out');
  return redirect('/admin/sign-in');
}

export async function clientLoader() {
  return redirect(ADMIN_HOME);
}

export default function SignOut() {
  return null;
}
