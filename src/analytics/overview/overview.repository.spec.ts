import { Prisma } from '@prisma/client';
import { OverviewRepository } from './overview.repository';
import type { AnalyticsBaseScope } from './types/overview.types';

describe('OverviewRepository product filter options', () => {
  it('ignores the selected date range and products while retaining other filters', async () => {
    const queryRaw = jest.fn().mockResolvedValue([]);
    const repository = new OverviewRepository({
      $queryRaw: queryRaw,
    } as never);
    const dateFrom = new Date('2026-01-01T00:00:00.000Z');
    const dateTo = new Date('2026-12-27T23:59:59.999Z');
    const scope: AnalyticsBaseScope = {
      userId: 'user-1',
      dateRange: { from: dateFrom, to: dateTo },
      filters: {
        uktzedValues: [],
        normalizedProducts: ['already-selected-product'],
        buyerRegionCodes: [],
        buyerTaxNumbers: [],
        supplierTaxNumbers: ['supplier-tax-number'],
      },
    };

    await repository.getFilterOptions(scope, 'products', {
      search: 'i-20',
      page: 1,
      limit: 50,
    });

    const calls = queryRaw.mock.calls as unknown as Array<[Prisma.Sql]>;
    const query = calls[0]?.[0];

    expect(query).toBeDefined();
    expect(query.values).not.toContain(dateFrom);
    expect(query.values).not.toContain(dateTo);
    expect(query.values).not.toContain('already-selected-product');
    expect(query.values).toContain('supplier-tax-number');
    expect(query.values).toContain('i-20');
  });
});
