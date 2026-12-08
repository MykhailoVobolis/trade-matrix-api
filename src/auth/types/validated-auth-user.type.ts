import { UserRole } from './user-role.type';

export type ValidatedAuthUser = {
  userId: string;
  email: string;
  role: UserRole;
  isTwoFactorEnabled: boolean;
  twoFactorMethod: 'email' | 'totp';
  isTotpEnabled: boolean;
};
