import { Prisma } from '@prisma/client';
import {
  buildProductNameSearchSql,
  splitProductSearchTerms,
} from './product-filter-search.util';

describe('product filter search', () => {
  it('matches every search word regardless of order and spacing', () => {
    const terms = splitProductSearchTerms('ci-4   10w-40');
    const productNames = [
      '10W-40 API CI-4/SL',
      '10W-40 CI-4/SL',
      '10W-40 API SL',
    ];

    const matches = productNames.filter((name) =>
      terms.every((term) => name.toLowerCase().includes(term.toLowerCase())),
    );

    expect(matches).toEqual(['10W-40 API CI-4/SL', '10W-40 CI-4/SL']);
  });

  it('builds a case-insensitive AND condition for every search word', () => {
    const condition = buildProductNameSearchSql(
      Prisma.sql`grouped.value`,
      'ci-4 10w-40',
    );

    expect(condition.sql).toContain(' AND ');
    expect(condition.sql.match(/POSITION\(LOWER\(/gu)).toHaveLength(2);
    expect(condition.sql).toContain("LOWER(COALESCE(grouped.value, ''))");
    expect(condition.values).toEqual(['ci-4', '10w-40']);
  });

  it('deduplicates repeated terms without case sensitivity', () => {
    expect(splitProductSearchTerms('CI-4 ci-4 10W-40')).toEqual([
      'CI-4',
      '10W-40',
    ]);
  });

  it('accepts search strings longer than 256 characters', () => {
    const search = 'x'.repeat(257);

    expect(splitProductSearchTerms(search)).toEqual([search]);
  });

  it('accepts more than 10 unique terms', () => {
    const terms = Array.from({ length: 11 }, (_, index) => `term${index}`);

    expect(splitProductSearchTerms(terms.join(' '))).toEqual(terms);
  });

  it('does not add a filter for an empty search', () => {
    const condition = buildProductNameSearchSql(
      Prisma.sql`grouped.value`,
      '   ',
    );

    expect(condition.sql).toBe('TRUE');
    expect(condition.values).toEqual([]);
  });
});
