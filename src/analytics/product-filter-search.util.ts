import { Prisma } from '@prisma/client';

export function splitProductSearchTerms(
  search: string | null | undefined,
): string[] {
  const normalizedSearch = search?.normalize('NFC').trim() ?? '';

  const uniqueTerms = new Map<string, string>();
  normalizedSearch
    .split(/\s+/u)
    .filter(Boolean)
    .forEach((term) => {
      const key = term.toLowerCase();
      if (!uniqueTerms.has(key)) uniqueTerms.set(key, term);
    });

  return Array.from(uniqueTerms.values());
}

export function buildProductNameSearchSql(
  productNameSql: Prisma.Sql,
  search: string | null | undefined,
): Prisma.Sql {
  const terms = splitProductSearchTerms(search);

  if (terms.length === 0) {
    return Prisma.sql`TRUE`;
  }

  return Prisma.join(
    terms.map(
      (term) =>
        Prisma.sql`POSITION(LOWER(${term}) IN LOWER(COALESCE(${productNameSql}, ''))) > 0`,
    ),
    ' AND ',
  );
}
