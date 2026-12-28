import { plainToInstance, type ClassConstructor } from 'class-transformer';
import { validate } from 'class-validator';
import { BuyersService } from './buyers/buyers.service';
import { BuyersFilterOptionsQueryDto } from './buyers/dto/buyers-filter-options-query.dto';
import { BuyersQueryDto } from './buyers/dto/buyers-query.dto';
import { BuyersRepository } from './buyers/buyers.repository';
import { FilterOptionsQueryDto } from './overview/dto/filter-options-query.dto';
import { OverviewQueryDto } from './overview/dto/overview-query.dto';
import { OverviewRepository } from './overview/overview.repository';
import { OverviewService } from './overview/overview.service';
import { ProductsService } from './products/products.service';
import { ProductsFilterOptionsQueryDto } from './products/dto/products-filter-options-query.dto';
import { ProductsQueryDto } from './products/dto/products-query.dto';
import { ProductsRepository } from './products/products.repository';
import { SuppliersService } from './suppliers/suppliers.service';
import { SuppliersFilterOptionsQueryDto } from './suppliers/dto/suppliers-filter-options-query.dto';
import { SuppliersQueryDto } from './suppliers/dto/suppliers-query.dto';
import { SuppliersRepository } from './suppliers/suppliers.repository';

const user = { userId: 'filter-options-user' } as const;

describe('analytics filter options service prerequisites', () => {
  it.each(['suppliers', 'products', 'uktzed'] as const)(
    'buyers %s remains empty when no buyer is selected',
    async (dimension) => {
      const repository = {
        createBaseScope: jest
          .fn()
          .mockReturnValue({ filters: { buyerRegionCodes: [] } }),
        hasSelectedBuyers: jest.fn().mockReturnValue(false),
        getFilterOptions: jest.fn(),
      };
      const service = new BuyersService(repository as never);

      const result = await service.getFilterOptions(
        user as never,
        {
          dimension,
        } as never,
      );

      expect(result).toMatchObject({ dimension, items: [], total: 0 });
      expect(repository.getFilterOptions).not.toHaveBeenCalled();
    },
  );

  it.each(['buyers', 'products', 'uktzed'] as const)(
    'suppliers %s remains empty when no supplier is selected',
    async (dimension) => {
      const repository = {
        createBaseScope: jest
          .fn()
          .mockReturnValue({ filters: { buyerRegionCodes: [] } }),
        hasSelectedSuppliers: jest.fn().mockReturnValue(false),
        getFilterOptions: jest.fn(),
      };
      const service = new SuppliersService(repository as never);

      const result = await service.getFilterOptions(
        user as never,
        {
          dimension,
        } as never,
      );

      expect(result).toMatchObject({ dimension, items: [], total: 0 });
      expect(repository.getFilterOptions).not.toHaveBeenCalled();
    },
  );

  it('buyers buyer-region options are available without a selected buyer', async () => {
    const repository = {
      createBaseScope: jest
        .fn()
        .mockReturnValue({ filters: { buyerRegionCodes: [] } }),
      hasSelectedBuyers: jest.fn().mockReturnValue(false),
      getFilterOptions: jest.fn().mockResolvedValue({ items: [], total: 0 }),
    };
    const service = new BuyersService(repository as never);

    await service.getFilterOptions(
      user as never,
      { dimension: 'buyerRegions' } as never,
    );

    expect(repository.getFilterOptions).toHaveBeenCalledTimes(1);
  });

  it('suppliers buyer-region options are available without a selected supplier', async () => {
    const repository = {
      createBaseScope: jest
        .fn()
        .mockReturnValue({ filters: { buyerRegionCodes: [] } }),
      hasSelectedSuppliers: jest.fn().mockReturnValue(false),
      getFilterOptions: jest.fn().mockResolvedValue({ items: [], total: 0 }),
    };
    const service = new SuppliersService(repository as never);

    await service.getFilterOptions(
      user as never,
      { dimension: 'buyerRegions' } as never,
    );

    expect(repository.getFilterOptions).toHaveBeenCalledTimes(1);
  });

  const availabilityMatrix: Array<{
    state: string;
    primarySelected: boolean;
    buyersAvailable: string[];
    suppliersAvailable: string[];
  }> = [
    {
      state: 'without selections',
      primarySelected: false,
      buyersAvailable: ['buyers', 'buyerRegions'],
      suppliersAvailable: ['suppliers', 'buyerRegions'],
    },
    {
      state: 'region only',
      primarySelected: false,
      buyersAvailable: [
        'buyers',
        'suppliers',
        'buyerRegions',
        'products',
        'uktzed',
      ],
      suppliersAvailable: [
        'buyers',
        'suppliers',
        'buyerRegions',
        'products',
        'uktzed',
      ],
    },
    {
      state: 'primary company only',
      primarySelected: true,
      buyersAvailable: [
        'buyers',
        'suppliers',
        'buyerRegions',
        'products',
        'uktzed',
      ],
      suppliersAvailable: [
        'buyers',
        'suppliers',
        'buyerRegions',
        'products',
        'uktzed',
      ],
    },
    {
      state: 'primary company and region',
      primarySelected: true,
      buyersAvailable: [
        'buyers',
        'suppliers',
        'buyerRegions',
        'products',
        'uktzed',
      ],
      suppliersAvailable: [
        'buyers',
        'suppliers',
        'buyerRegions',
        'products',
        'uktzed',
      ],
    },
  ] as const;

  for (const state of availabilityMatrix) {
    it(`buyers page follows the availability matrix for ${state.state}`, async () => {
      const scope = {
        filters: {
          buyerTaxNumbers: state.primarySelected ? ['buyer'] : [],
          buyerRegionCodes: state.state.includes('region') ? ['10'] : [],
        },
      };
      const repository = {
        createBaseScope: jest.fn().mockReturnValue(scope),
        hasSelectedBuyers: jest.fn().mockReturnValue(state.primarySelected),
        getFilterOptions: jest.fn().mockResolvedValue({ items: [], total: 0 }),
      };
      const service = new BuyersService(repository as never);

      for (const dimension of [
        'buyers',
        'suppliers',
        'buyerRegions',
        'products',
        'uktzed',
      ] as const) {
        repository.getFilterOptions.mockClear();
        await service.getFilterOptions(user as never, { dimension } as never);

        expect(repository.getFilterOptions).toHaveBeenCalledTimes(
          state.buyersAvailable.includes(dimension) ? 1 : 0,
        );
        if (
          state.state.includes('region') &&
          state.buyersAvailable.includes(dimension)
        ) {
          expect(repository.getFilterOptions).toHaveBeenCalledWith(
            scope,
            dimension,
            expect.objectContaining({ search: undefined }),
          );
        }
      }
    });

    it(`suppliers page follows the availability matrix for ${state.state}`, async () => {
      const scope = {
        filters: {
          supplierTaxNumbers: state.primarySelected ? ['supplier'] : [],
          buyerRegionCodes: state.state.includes('region') ? ['10'] : [],
        },
      };
      const repository = {
        createBaseScope: jest.fn().mockReturnValue(scope),
        hasSelectedSuppliers: jest.fn().mockReturnValue(state.primarySelected),
        getFilterOptions: jest.fn().mockResolvedValue({ items: [], total: 0 }),
      };
      const service = new SuppliersService(repository as never);

      for (const dimension of [
        'buyers',
        'suppliers',
        'buyerRegions',
        'products',
        'uktzed',
      ] as const) {
        repository.getFilterOptions.mockClear();
        await service.getFilterOptions(user as never, { dimension } as never);

        expect(repository.getFilterOptions).toHaveBeenCalledTimes(
          state.suppliersAvailable.includes(dimension) ? 1 : 0,
        );
        if (
          state.state.includes('region') &&
          state.suppliersAvailable.includes(dimension)
        ) {
          expect(repository.getFilterOptions).toHaveBeenCalledWith(
            scope,
            dimension,
            expect.objectContaining({ search: undefined }),
          );
        }
      }
    });
  }

  it.each(['buyers', 'suppliers', 'buyerRegions'] as const)(
    'products %s remains empty without a selected product or UKTZED',
    async (dimension) => {
      const repository = {
        createBaseScope: jest.fn().mockReturnValue({}),
        hasSelectedPrimaryFilters: jest.fn().mockReturnValue(false),
        getFilterOptions: jest.fn(),
      };
      const service = new ProductsService(repository as never);

      const result = await service.getFilterOptions(
        user as never,
        {
          dimension,
        } as never,
      );

      expect(result).toMatchObject({ dimension, items: [], total: 0 });
      expect(repository.getFilterOptions).not.toHaveBeenCalled();
    },
  );

  it.each(['products', 'uktzed'] as const)(
    'products %s remains available without primary filters',
    async (dimension) => {
      const repository = {
        createBaseScope: jest.fn().mockReturnValue({}),
        hasSelectedPrimaryFilters: jest.fn().mockReturnValue(false),
        getFilterOptions: jest.fn().mockResolvedValue({ items: [], total: 0 }),
      };
      const service = new ProductsService(repository as never);

      await service.getFilterOptions(user as never, { dimension } as never);

      expect(repository.getFilterOptions).toHaveBeenCalledTimes(1);
    },
  );

  it('overview has no primary-filter prerequisite', async () => {
    const repository = {
      createBaseScope: jest.fn().mockReturnValue({}),
      getFilterOptions: jest.fn().mockResolvedValue({ items: [], total: 0 }),
    };
    const service = new OverviewService(repository as never);

    await service.getFilterOptions(
      user as never,
      {
        dimension: 'products',
      } as never,
    );

    expect(repository.getFilterOptions).toHaveBeenCalledTimes(1);
  });
});

describe('analytics filter options date request contract', () => {
  const dtoCases: Array<[string, ClassConstructor<object>]> = [
    ['Overview', FilterOptionsQueryDto],
    ['Buyers', BuyersFilterOptionsQueryDto],
    ['Suppliers', SuppliersFilterOptionsQueryDto],
    ['Products', ProductsFilterOptionsQueryDto],
  ];

  for (const [name, Dto] of dtoCases) {
    it(`${name} filter options accepts long multiword search`, async () => {
      const search = Array.from(
        { length: 11 },
        (_, index) => `word${index}${'x'.repeat(24)}`,
      ).join(' ');
      const query = plainToInstance(Dto, { dimension: 'products', search });

      expect(search.length).toBeGreaterThan(256);
      await expect(validate(query)).resolves.toEqual([]);
    });

    it(`${name} filter options allows omitted dates and validates dates when provided`, async () => {
      const omittedDates = plainToInstance(Dto, { dimension: 'products' });

      await expect(validate(omittedDates)).resolves.toEqual([]);

      const emptyDates = plainToInstance(
        Dto,
        {
          dimension: 'products',
          dateFrom: '',
          dateTo: '',
        },
        { enableImplicitConversion: true },
      );

      await expect(validate(emptyDates)).resolves.toEqual([]);

      const validDates = plainToInstance(Dto, {
        dimension: 'products',
        dateFrom: '2026-01-01',
        dateTo: '2026-12-31',
      });

      await expect(validate(validDates)).resolves.toEqual([]);

      const invalidDate = plainToInstance(Dto, {
        dimension: 'products',
        dateFrom: 'not-a-date',
        dateTo: '2026-12-31',
      });
      const invalidDateErrors = await validate(invalidDate);

      expect(invalidDateErrors.map((error) => error.property)).toContain(
        'dateFrom',
      );
    });
  }

  const analyticsDtoCases: Array<[string, ClassConstructor<object>]> = [
    ['Overview analytics', OverviewQueryDto],
    ['Buyers analytics', BuyersQueryDto],
    ['Suppliers analytics', SuppliersQueryDto],
    ['Products analytics', ProductsQueryDto],
  ];

  for (const [name, Dto] of analyticsDtoCases) {
    it(`${name} still requires dateFrom and dateTo`, async () => {
      const missingDates = plainToInstance(Dto, {});
      const errors = await validate(missingDates);
      const properties = errors.map((error) => error.property);

      expect(properties).toContain('dateFrom');
      expect(properties).toContain('dateTo');
    });
  }
});

describe('analytics filter options service response contract', () => {
  const item = { value: 'option-value', label: 'Option label' };
  const repositoryResult = { items: [item], total: 1 };

  it.each([
    [
      'Overview',
      'products',
      (repository: never) => new OverviewService(repository),
    ],
    ['Buyers', 'buyers', (repository: never) => new BuyersService(repository)],
    [
      'Suppliers',
      'suppliers',
      (repository: never) => new SuppliersService(repository),
    ],
    [
      'Products',
      'products',
      (repository: never) => new ProductsService(repository),
    ],
  ])(
    '%s keeps the existing filter options response fields',
    async (_, dimension, createService) => {
      const repository = {
        createBaseScope: jest.fn().mockReturnValue({}),
        hasSelectedBuyers: jest.fn().mockReturnValue(false),
        hasSelectedSuppliers: jest.fn().mockReturnValue(false),
        hasSelectedPrimaryFilters: jest.fn().mockReturnValue(false),
        getFilterOptions: jest.fn().mockResolvedValue(repositoryResult),
      };
      const service = createService(repository as never);
      const query = { dimension, page: 2, limit: 7 };
      const expectedResponse = {
        dimension,
        items: [item],
        total: 1,
        page: 2,
        limit: 7,
      };

      await expect(
        service.getFilterOptions(user as never, query as never),
      ).resolves.toEqual(expectedResponse);
    },
  );
});

describe('analytics filter options accepts omitted dates through repositories', () => {
  const repositoryCases = [
    {
      name: 'Overview',
      dimension: 'products',
      createRepository: (queryRaw: jest.Mock) =>
        new OverviewRepository({ $queryRaw: queryRaw } as never),
      createService: (repository: never) => new OverviewService(repository),
    },
    {
      name: 'Buyers',
      dimension: 'buyers',
      createRepository: (queryRaw: jest.Mock) =>
        new BuyersRepository({ $queryRaw: queryRaw } as never),
      createService: (repository: never) => new BuyersService(repository),
    },
    {
      name: 'Suppliers',
      dimension: 'suppliers',
      createRepository: (queryRaw: jest.Mock) =>
        new SuppliersRepository({ $queryRaw: queryRaw } as never),
      createService: (repository: never) => new SuppliersService(repository),
    },
    {
      name: 'Products',
      dimension: 'products',
      createRepository: (queryRaw: jest.Mock) =>
        new ProductsRepository({ $queryRaw: queryRaw } as never),
      createService: (repository: never) => new ProductsService(repository),
    },
  ];

  for (const entry of repositoryCases) {
    it(`${entry.name} passes an options request without dates`, async () => {
      const queryRaw = jest.fn().mockResolvedValue([]);
      const repository = entry.createRepository(queryRaw);
      const service = entry.createService(repository as never);

      await service.getFilterOptions(
        user as never,
        {
          dimension: entry.dimension,
        } as never,
      );

      expect(queryRaw).toHaveBeenCalledTimes(1);
      const mockCalls = queryRaw.mock.calls as unknown[][];
      const query = mockCalls[0]?.[0] as {
        values: unknown[];
      };
      expect(
        query.values.some(
          (value) => value instanceof Date && Number.isNaN(value.valueOf()),
        ),
      ).toBe(false);
    });
  }
});
