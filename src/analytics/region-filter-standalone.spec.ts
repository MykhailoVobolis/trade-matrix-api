import { read, utils } from 'xlsx';
import { BuyersService } from './buyers/buyers.service';
import { SuppliersService } from './suppliers/suppliers.service';

const user = { userId: 'region-filter-user' } as const;
const query = {
  dateFrom: '2026-01-01',
  dateTo: '2026-12-31',
  comparisonMode: 'NONE',
  buyerRegionCodes: ['10'],
};

describe('region-only analytics eligibility', () => {
  it('keeps the empty dashboard and table response when there is no company or region', async () => {
    const buyersRepository = {
      createBaseScope: jest.fn().mockReturnValue({
        filters: { buyerTaxNumbers: [], buyerRegionCodes: [] },
      }),
      hasSelectedBuyers: jest.fn().mockReturnValue(false),
    };
    const suppliersRepository = {
      createBaseScope: jest.fn().mockReturnValue({
        filters: { supplierTaxNumbers: [], buyerRegionCodes: [] },
      }),
      hasSelectedSuppliers: jest.fn().mockReturnValue(false),
    };
    const buyersService = new BuyersService(buyersRepository as never);
    const suppliersService = new SuppliersService(suppliersRepository as never);

    await expect(
      buyersService.getBuyers(user as never, query as never),
    ).resolves.toMatchObject({ trend: [], topSuppliers: [] });
    await expect(
      buyersService.getBuyersTable(user as never, query as never),
    ).resolves.toMatchObject({ items: [], total: 0 });
    await expect(
      suppliersService.getSuppliers(user as never, query as never),
    ).resolves.toMatchObject({ trend: [], topBuyers: [] });
    await expect(
      suppliersService.getSuppliersTable(user as never, query as never),
    ).resolves.toMatchObject({ items: [], total: 0 });
  });

  it('runs the Buyers dashboard and table with a region and no buyer selection', async () => {
    const scope = {
      filters: { buyerTaxNumbers: [], buyerRegionCodes: ['10'] },
    };
    const repository = {
      createBaseScope: jest.fn().mockReturnValue(scope),
      hasSelectedBuyers: jest.fn().mockReturnValue(false),
      getKpiTotals: jest.fn().mockResolvedValue({
        purchasesWithVat: 0,
        activeSuppliers: 0,
        buyerRegions: 0,
        productPositions: 0,
      }),
      getTrendPoints: jest.fn().mockResolvedValue([]),
      getMarketStructure: jest.fn().mockResolvedValue({
        topSupplier: null,
        topBuyerRegion: null,
        topUKTZED: null,
        top5SuppliersShare: null,
        top5ProductsShare: null,
        top5SupplierRegionsShare: null,
      }),
      getTopSuppliers: jest.fn().mockResolvedValue([]),
      getTopProducts: jest.fn().mockResolvedValue([]),
      getTopBuyerRegions: jest.fn().mockResolvedValue([]),
      getBuyersTable: jest.fn().mockResolvedValue({ items: [], total: 0 }),
      resolveRegionName: jest.fn().mockReturnValue(null),
    };
    const service = new BuyersService(repository as never);

    await service.getBuyers(user as never, query as never);
    await service.getBuyersTable(user as never, query as never);

    expect(repository.getKpiTotals).toHaveBeenCalledWith(scope);
    expect(repository.getBuyersTable).toHaveBeenCalledWith(
      scope,
      expect.objectContaining({ page: 1 }),
    );
  });

  it('runs the Suppliers dashboard and table with a region and no supplier selection', async () => {
    const scope = {
      filters: { supplierTaxNumbers: [], buyerRegionCodes: ['10'] },
    };
    const repository = {
      createBaseScope: jest.fn().mockReturnValue(scope),
      hasSelectedSuppliers: jest.fn().mockReturnValue(false),
      getKpiTotals: jest.fn().mockResolvedValue({
        salesWithVat: 0,
        activeBuyers: 0,
        salesRegions: 0,
        productPositions: 0,
      }),
      getTrendPoints: jest.fn().mockResolvedValue([]),
      getMarketStructure: jest.fn().mockResolvedValue({
        topBuyer: null,
        topBuyerRegion: null,
        topUKTZED: null,
        top5BuyersShare: null,
      }),
      getTopBuyers: jest.fn().mockResolvedValue([]),
      getTopProducts: jest.fn().mockResolvedValue([]),
      getTopRegions: jest.fn().mockResolvedValue([]),
      getSuppliersTable: jest.fn().mockResolvedValue({ items: [], total: 0 }),
      resolveRegionName: jest.fn().mockReturnValue(null),
    };
    const service = new SuppliersService(repository as never);

    await service.getSuppliers(user as never, query as never);
    await service.getSuppliersTable(user as never, query as never);

    expect(repository.getKpiTotals).toHaveBeenCalledWith(scope);
    expect(repository.getSuppliersTable).toHaveBeenCalledWith(
      scope,
      expect.objectContaining({ page: 1 }),
    );
  });

  it('keeps rankings and export gated without a primary company or region', async () => {
    const buyersRepository = {
      createBaseScope: jest.fn().mockReturnValue({
        filters: { buyerTaxNumbers: [], buyerRegionCodes: [] },
      }),
      hasSelectedBuyers: jest.fn().mockReturnValue(false),
      getSupplierRankings: jest.fn(),
      getBuyersTableExport: jest.fn(),
    };
    const buyersService = new BuyersService(buyersRepository as never);
    const suppliersRepository = {
      createBaseScope: jest.fn().mockReturnValue({
        filters: { supplierTaxNumbers: [], buyerRegionCodes: [] },
      }),
      hasSelectedSuppliers: jest.fn().mockReturnValue(false),
      getBuyerRankings: jest.fn(),
      getSuppliersTableExport: jest.fn(),
    };
    const suppliersService = new SuppliersService(suppliersRepository as never);

    await expect(
      buyersService.getBuyersRankings(
        user as never,
        {
          ...query,
          dimension: 'suppliers',
        } as never,
      ),
    ).resolves.toMatchObject({ items: [], total: 0 });
    await expect(
      buyersService.exportBuyers(user as never, query as never),
    ).resolves.toMatchObject({ mimeType: 'text/csv' });
    await expect(
      suppliersService.getSuppliersRankings(
        user as never,
        {
          ...query,
          dimension: 'buyers',
        } as never,
      ),
    ).resolves.toMatchObject({ items: [], total: 0 });
    await expect(
      suppliersService.exportSuppliers(user as never, query as never),
    ).resolves.toMatchObject({ mimeType: 'text/csv' });

    expect(buyersRepository.getSupplierRankings).not.toHaveBeenCalled();
    expect(buyersRepository.getBuyersTableExport).not.toHaveBeenCalled();
    expect(suppliersRepository.getBuyerRankings).not.toHaveBeenCalled();
    expect(suppliersRepository.getSuppliersTableExport).not.toHaveBeenCalled();
  });
});

describe.each(['Buyers', 'Suppliers'] as const)(
  '%s region rankings and export',
  (module) => {
    const isBuyers = module === 'Buyers';
    const rankingCases = isBuyers
      ? [
          ['suppliers', 'getSupplierRankings'],
          ['products', 'getProductRankings'],
          ['regions', 'getBuyerRegionRankings'],
        ]
      : [
          ['buyers', 'getBuyerRankings'],
          ['products', 'getProductRankings'],
          ['regions', 'getRegionRankings'],
        ];

    for (const companySelected of [false, true]) {
      for (const region of ['10', 'unknown']) {
        const filters = {
          buyerTaxNumbers: isBuyers && companySelected ? ['buyer'] : [],
          supplierTaxNumbers: !isBuyers && companySelected ? ['supplier'] : [],
          buyerRegionCodes: [region],
          products: ['Scoped product'],
          uktzedValues: ['2710'],
        };
        // Include the secondary company in both region-only and company+region scopes.
        if (isBuyers) filters.supplierTaxNumbers = ['secondary'];
        else filters.buyerTaxNumbers = ['secondary'];
        const scope = {
          userId: user.userId,
          dateRange: {
            from: new Date(query.dateFrom),
            to: new Date(query.dateTo),
          },
          filters,
        };
        const makeRepository = () => ({
          createBaseScope: jest.fn().mockReturnValue(scope),
          hasSelectedBuyers: jest.fn().mockReturnValue(companySelected),
          hasSelectedSuppliers: jest.fn().mockReturnValue(companySelected),
          resolveRegionName: jest.fn().mockReturnValue('Region'),
        });

        it.each(rankingCases)(
          `runs %s rankings with company=${companySelected}, region=${region}`,
          async (dimension, method) => {
            const ranking = jest
              .fn()
              .mockResolvedValue({ items: [], total: 17 });
            const repository = { ...makeRepository(), [method]: ranking };
            const service = isBuyers
              ? new BuyersService(repository as never)
              : new SuppliersService(repository as never);
            const request = { ...query, dimension, page: 2, limit: 7 };
            const result = isBuyers
              ? await (service as BuyersService).getBuyersRankings(
                  user as never,
                  request as never,
                )
              : await (service as SuppliersService).getSuppliersRankings(
                  user as never,
                  request as never,
                );
            expect(result).toEqual({ items: [], total: 17, page: 2, limit: 7 });
            expect(ranking).toHaveBeenCalledWith(scope, { page: 2, limit: 7 });
          },
        );

        it.each(['csv', 'xlsx'] as const)(
          `exports %s rows with company=${companySelected}, region=${region}`,
          async (format) => {
            const row = {
              periodStart: new Date('2026-01-01'),
              buyerRegionCode: region,
              buyerTaxNumber: 'buyer',
              buyerName: 'Buyer',
              supplierTaxNumber: 'supplier',
              supplierName: 'Supplier',
              product: 'Scoped product',
              uktzed: '2710',
              unit: 'kg',
              quantity: 2,
              priceWithVat: 12,
              purchasesWithVat: 24,
              salesWithVat: 24,
            };
            const exportRows = jest.fn().mockResolvedValue([row]);
            const repository = {
              ...makeRepository(),
              getBuyersTableExport: exportRows,
              getSuppliersTableExport: exportRows,
            };
            const service = isBuyers
              ? new BuyersService(repository as never)
              : new SuppliersService(repository as never);
            const request = { ...query, format };
            const file = isBuyers
              ? await (service as BuyersService).exportBuyers(
                  user as never,
                  request as never,
                )
              : await (service as SuppliersService).exportSuppliers(
                  user as never,
                  request as never,
                );
            const workbook = read(file.buffer, { type: 'buffer' });
            const rows = utils.sheet_to_json(
              workbook.Sheets[workbook.SheetNames[0]],
            );
            expect(rows).toEqual([
              expect.objectContaining({
                Product: 'Scoped product',
                Quantity: 2,
              }),
            ]);
            expect(exportRows).toHaveBeenCalledWith(
              scope,
              expect.objectContaining({ timeGrain: 'MONTH' }),
            );
            expect(exportRows).toHaveBeenCalledWith(scope, {
              timeGrain: 'MONTH',
              sortBy: 'period',
              sortDirection: 'desc',
            });
          },
        );
      }
    }
  },
);
