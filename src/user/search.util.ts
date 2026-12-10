/** Escape PostgreSQL LIKE metacharacters so Prisma string filters match them literally. */
export function escapePostgresLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&');
}
