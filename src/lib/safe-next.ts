const DEFAULT_MANAGE_PATH = "/manage";

/**
 * Where to send someone after sign-in. Only paths inside the Manage console on
 * this site are accepted; anything else (another origin, `//host`, a
 * backslash trick, a control character) falls back to `/manage`.
 */
export function safeManagePath(value: string | null | undefined): string {
  if (!value) return DEFAULT_MANAGE_PATH;
  if (value.length > 512) return DEFAULT_MANAGE_PATH;
  if (!/^\/manage(?:[/?#]|$)/.test(value)) return DEFAULT_MANAGE_PATH;
  if (value.includes("\\") || value.includes("//")) return DEFAULT_MANAGE_PATH;
  // Control characters and whitespace have no place in a path we redirect to.
  if (/[\u0000- \u007f]/.test(value)) return DEFAULT_MANAGE_PATH;
  return value;
}
