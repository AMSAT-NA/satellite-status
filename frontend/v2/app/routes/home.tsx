import type { Route } from './+types/home';

export function meta(_: Route.MetaArgs) {
  return [{ title: 'AMSAT Satellite Status' }];
}

/** Placeholder until the public pages are built; not routed in production. */
export default function Home() {
  return (
    <main className="page narrow">
      <h1>AMSAT Satellite Status v2</h1>
      <p>The public pages of v2 aren't built yet. The current status page is at <a href="https://status.amsat.org/">status.amsat.org</a>.</p>
      <p>
        <a href="/admin/users">Admin</a>
      </p>
    </main>
  );
}
