import { index, layout, prefix, route, type RouteConfig } from '@react-router/dev/routes';

export default [
  // Public pages come later (docs/agents/frontend-v2-stack.md).
  index('routes/home.tsx'),

  // A member's own account and WildApricot sign-in (#44). Production routes
  // /account here too (deploy/docker-compose.yml).
  route('account', 'routes/account.tsx'),

  // Admin (#75). Every page loads its data in the browser from api-v2.
  // Until v1's admin is retired, /admin is shared with it: production routes
  // only these paths here (deploy/docker-compose.yml, and ADMIN_PATHS in
  // app/api/auth.ts); /admin/ itself and the .php pages are v1's. A new
  // section needs adding in all three places.
  ...prefix('admin', [
    route('sign-in', 'routes/admin/sign-in.tsx'),
    route('sign-out', 'routes/admin/sign-out.tsx'),
    // Opened from a one-time link (no session needed).
    route('enroll', 'routes/admin/enroll.tsx'),
    layout('routes/admin/layout.tsx', [
      route('dashboard', 'routes/admin/dashboard.tsx'),
      route('gpdata-sync', 'routes/admin/gpdata-sync.tsx'),
      route('users', 'routes/admin/users.tsx'),
      route('users/new', 'routes/admin/user-new.tsx'),
      route('users/:id', 'routes/admin/user-edit.tsx'),
    ]),
  ]),
] satisfies RouteConfig;
