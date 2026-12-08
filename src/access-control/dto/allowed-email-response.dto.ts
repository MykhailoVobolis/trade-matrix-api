import { ApiProperty } from '@nestjs/swagger';

export class AllowedEmailResponseDto {
  @ApiProperty({ example: 'clx123abc0000xyz987' })
  id: string;

  @ApiProperty({ example: 'user@example.com' })
  email: string;

  @ApiProperty({ example: '2026-12-08T18:30:00.000Z' })
  createdAt: Date;
}
