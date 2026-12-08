import { UserRole } from './user-role.type';

export type AuthenticatedUser = {
  userId: string;
  email: string;
  sessionId: string;
  role: UserRole;
};
