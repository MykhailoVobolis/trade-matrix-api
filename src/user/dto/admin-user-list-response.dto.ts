import { ApiProperty } from '@nestjs/swagger';
import { AdminUserItemDto } from './admin-user-item.dto';

export class AdminUserListResponseDto {
  @ApiProperty({ type: [AdminUserItemDto] })
  items: AdminUserItemDto[];

  @ApiProperty({ example: 42 })
  total: number;

  @ApiProperty({ example: 1 })
  page: number;

  @ApiProperty({ example: 20 })
  limit: number;
}
