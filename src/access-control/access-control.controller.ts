import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { AccessControlService } from './access-control.service';
import { AllowedEmailResponseDto } from './dto/allowed-email-response.dto';
import { AllowedEmailListResponseDto } from './dto/allowed-email-list-response.dto';
import { RegistrationPolicyResponseDto } from './dto/registration-policy-response.dto';
import { MessageResponseDto } from '../auth/dto/message-response.dto';
import { AdminRequiredResponseDto } from './dto/admin-required-response.dto';
import { AddAllowedEmailDto } from './dto/add-allowed-email.dto';
import { ListAllowedEmailsQueryDto } from './dto/list-allowed-emails-query.dto';
import { UpdateRegistrationModeDto } from './dto/update-registration-mode.dto';

@ApiTags('admin access control')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: 'Missing or invalid access token' })
@ApiForbiddenResponse({
  description: 'Administrator role or access is required',
  type: AdminRequiredResponseDto,
})
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('ADMIN')
@Controller('admin')
export class AccessControlController {
  constructor(private readonly accessControlService: AccessControlService) {}

  @Get('registration-policy')
  @ApiOkResponse({ type: RegistrationPolicyResponseDto })
  getRegistrationPolicy() {
    return this.accessControlService.getRegistrationPolicy();
  }

  @Patch('registration-policy')
  @ApiOkResponse({ type: RegistrationPolicyResponseDto })
  updateRegistrationPolicy(@Body() dto: UpdateRegistrationModeDto) {
    return this.accessControlService.updateRegistrationMode(dto.mode);
  }

  @Get('allowed-emails')
  @ApiOkResponse({ type: AllowedEmailListResponseDto })
  listAllowedEmails(@Query() query: ListAllowedEmailsQueryDto) {
    return this.accessControlService.listAllowedEmails(query.page, query.limit);
  }

  @Post('allowed-emails')
  @ApiCreatedResponse({ type: AllowedEmailResponseDto })
  @ApiConflictResponse({ description: 'Email is already allowed' })
  addAllowedEmail(@Body() dto: AddAllowedEmailDto) {
    return this.accessControlService.addAllowedEmail(dto.email);
  }

  @Delete('allowed-emails/:id')
  @ApiOkResponse({ type: MessageResponseDto })
  @ApiNotFoundResponse({ description: 'Allowed email not found' })
  removeAllowedEmail(@Param('id') id: string) {
    return this.accessControlService.removeAllowedEmail(id);
  }
}
