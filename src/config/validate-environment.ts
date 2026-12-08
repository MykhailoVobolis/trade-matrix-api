export function validateEnvironment(
  environment: Record<string, unknown>,
): Record<string, unknown> {
  const rawAdminEmail = environment.ADMIN_EMAIL;
  const adminEmail =
    typeof rawAdminEmail === 'string' ? rawAdminEmail.trim().toLowerCase() : '';

  if (!adminEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adminEmail)) {
    throw new Error('ADMIN_EMAIL must be a valid email address');
  }

  return { ...environment, ADMIN_EMAIL: adminEmail };
}
