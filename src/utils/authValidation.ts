const USERNAME_REGEX = /^[a-z0-9._-]{3,32}$/;

export function normalizeAuthUsername(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, '_');
}

export function validateAuthCredentials(usernameRaw: string, passwordRaw: string): {
  valid: boolean;
  username: string;
  error?: string;
} {
  const username = normalizeAuthUsername(usernameRaw);
  if (!username || !USERNAME_REGEX.test(username)) {
    return {
      valid: false,
      username,
      error: 'Username must be 3–32 characters using letters, numbers, ".", "_", or "-".',
    };
  }
  if (!passwordRaw || passwordRaw.trim().length < 4 || passwordRaw.length > 128) {
    return {
      valid: false,
      username,
      error: 'Password must be at least 4 characters.',
    };
  }
  return { valid: true, username };
}
