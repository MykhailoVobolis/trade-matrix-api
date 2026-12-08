import { UserRole } from './user-role.type';

export type AuthUserProfile = {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  role: UserRole;
  avatarUrl: string | null;
};
