import { ApiProperty } from '@nestjs/swagger';
import type { UserRole } from '../../auth/types/user-role.type';

export class AdminUserSummaryDto {
  @ApiProperty({ example: 'clx123abc0000xyz987' })
  id: string;

  @ApiProperty({ example: 'John' })
  firstName: string;

  @ApiProperty({ example: 'Doe' })
  lastName: string;

  @ApiProperty({ example: 'user@example.com' })
  email: string;

  @ApiProperty({ example: 'USER', enum: ['ADMIN', 'USER'] })
  role: UserRole;
}
