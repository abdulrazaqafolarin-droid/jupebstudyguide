export const ADMIN_EMAIL = import.meta.env.VITE_ADMIN_EMAIL ?? "";
export const SUPER_ADMIN_EMAIL = ADMIN_EMAIL;

/**
 * Match only the configured owner account. A database admin flag by itself
 * must never grant the global administrator role.
 */
export function isEstablishedAdminAccount(
  email: string | null | undefined,
  configuredEmail = SUPER_ADMIN_EMAIL,
): boolean {
  const normalizedConfiguredEmail = configuredEmail.trim().toLowerCase();
  return Boolean(normalizedConfiguredEmail && email?.trim().toLowerCase() === normalizedConfiguredEmail);
}
