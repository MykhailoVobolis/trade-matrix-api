import { ApiProperty } from '@nestjs/swagger';

export class AdminUserSessionDto {
  @ApiProperty({ example: 'cmorabc123session' })
  id: string;

  @ApiProperty({ example: 'Chrome on macOS' })
  device: string;

  @ApiProperty({ type: String, example: 'Kyiv', nullable: true })
  location: string | null;

  @ApiProperty({ example: '2026-12-08T12:00:00.000Z' })
  createdAt: Date;

  @ApiProperty({ example: '2026-12-08T14:00:00.000Z' })
  updatedAt: Date;

  @ApiProperty({ example: true })
  isActive: boolean;
}
