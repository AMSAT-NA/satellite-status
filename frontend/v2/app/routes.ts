import { index, layout, prefix, route, type RouteConfig } from '@react-router/dev/routes';

export default [
  // Public pages come later (docs/agents/frontend-v2-stack.md).
  index('routes/home.tsx'),

  // Admin (#75). Every page loads its data in the browser from api-v2.
  ...prefix('admin', [
    route('sign-in', 'routes/admin/sign-in.tsx'),
    route('sign-out', 'routes/admin/sign-out.tsx'),
    // Opened from a one-time link (no session needed).
    route('enroll', 'routes/admin/enroll.tsx'),
    layout('routes/admin/layout.tsx', [
      index('routes/admin/dashboard.tsx'),
      route('users', 'routes/admin/users.tsx'),
      route('users/new', 'routes/admin/user-new.tsx'),
      route('users/:id', 'routes/admin/user-edit.tsx'),
    ]),
  ]),
] satisfies RouteConfig;
