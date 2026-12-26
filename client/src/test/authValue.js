// A ready-made auth context value for component tests (no provider needed).
export function authValue(user = null) {
  return {
    user,
    token: user ? 'test-token' : null,
    isAuthenticated: Boolean(user),
    isFan: user?.role === 'fan',
    isAdmin: user?.role === 'admin',
    expiresAt: null,
    notice: null,
    clearNotice: () => {},
    login: async () => user,
    signup: async () => user,
    logout: () => {},
  };
}
