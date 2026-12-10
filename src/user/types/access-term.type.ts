export enum AccessTermUnit {
  DAYS = 'DAYS',
  MONTHS = 'MONTHS',
  UNLIMITED = 'UNLIMITED',
}

export type AccessTermInput =
  | { unit: AccessTermUnit.DAYS | AccessTermUnit.MONTHS; value: number }
  | { unit: AccessTermUnit.UNLIMITED };
