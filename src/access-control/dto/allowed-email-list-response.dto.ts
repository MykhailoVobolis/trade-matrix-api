import { ApiProperty } from '@nestjs/swagger';
import { AllowedEmailResponseDto } from './allowed-email-response.dto';

export class AllowedEmailListResponseDto {
  @ApiProperty({ type: [AllowedEmailResponseDto] })
  items: AllowedEmailResponseDto[];

  @ApiProperty({ example: 42 })
  total: number;

  @ApiProperty({ example: 1 })
  page: number;

  @ApiProperty({ example: 20 })
  limit: number;
}
