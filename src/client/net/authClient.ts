import { createAuthClient } from 'better-auth/client';
import { usernameClient } from 'better-auth/client/plugins';

const baseURL =
  typeof window !== 'undefined'
    ? window.location.origin
    : 'http://localhost:5173';

export const authClient = createAuthClient({
  baseURL,
  basePath: '/api/auth',
  plugins: [usernameClient()],
});
