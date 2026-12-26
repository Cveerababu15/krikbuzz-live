// Only same-site paths are followed after login (never "//evil.example" or an
// absolute URL), and never back to the login or signup pages themselves.
export function safeRedirectPath(from) {
  if (typeof from !== 'string' || !from.startsWith('/') || from.startsWith('//') || from.startsWith('/\\')) return '/';
  if (from.startsWith('/login') || from.startsWith('/signup')) return '/';
  return from;
}
