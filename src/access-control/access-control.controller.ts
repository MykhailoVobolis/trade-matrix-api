import {
  BadRequestException,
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
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiExtraModels,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
  ApiUnauthorizedResponse,
  getSchemaPath,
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
import { AdminAccountProtectedResponseDto } from './dto/admin-account-protected-response.dto';
import { AddAllowedEmailDto } from './dto/add-allowed-email.dto';
import { AccessTermInputDto } from './dto/access-term-input.dto';
import { ListAllowedEmailsQueryDto } from './dto/list-allowed-emails-query.dto';
import { UpdateRegistrationModeDto } from './dto/update-registration-mode.dto';
import {
  AccessTermInput,
  AccessTermUnit,
} from '../user/types/access-term.type';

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
  @ApiBadRequestResponse({ description: 'Invalid access term' })
  @ApiConflictResponse({ description: 'Email is already allowed' })
  @ApiExtraModels(AdminRequiredResponseDto, AdminAccountProtectedResponseDto)
  @ApiForbiddenResponse({
    description:
      'ADMIN_REQUIRED for non-admin callers, or ADMIN_ACCOUNT_PROTECTED for the configured administrator email',
    schema: {
      oneOf: [
        { $ref: getSchemaPath(AdminRequiredResponseDto) },
        { $ref: getSchemaPath(AdminAccountProtectedResponseDto) },
      ],
    },
  })
  addAllowedEmail(@Body() dto: AddAllowedEmailDto) {
    return this.accessControlService.addAllowedEmail(
      dto.email,
      dto.accessTerm === undefined
        ? undefined
        : this.toAccessTermInput(dto.accessTerm),
    );
  }

  @Patch('allowed-emails/:id/access-term')
  @ApiOkResponse({ type: AllowedEmailResponseDto })
  @ApiBadRequestResponse({ description: 'Invalid access term' })
  @ApiNotFoundResponse({ description: 'Allowed email not found' })
  @ApiExtraModels(AdminRequiredResponseDto, AdminAccountProtectedResponseDto)
  @ApiForbiddenResponse({
    description:
      'ADMIN_REQUIRED for non-admin callers, or ADMIN_ACCOUNT_PROTECTED for the configured administrator email',
    schema: {
      oneOf: [
        { $ref: getSchemaPath(AdminRequiredResponseDto) },
        { $ref: getSchemaPath(AdminAccountProtectedResponseDto) },
      ],
    },
  })
  updateAllowedEmailAccessTerm(
    @Param('id') id: string,
    @Body() dto: AccessTermInputDto,
  ) {
    return this.accessControlService.updateAllowedEmailAccessTerm(
      id,
      this.toAccessTermInput(dto),
    );
  }

  @Delete('allowed-emails/:id')
  @ApiOkResponse({ type: MessageResponseDto })
  @ApiNotFoundResponse({ description: 'Allowed email not found' })
  removeAllowedEmail(@Param('id') id: string) {
    return this.accessControlService.removeAllowedEmail(id);
  }

  private toAccessTermInput(dto: AccessTermInputDto): AccessTermInput {
    if (dto.unit === AccessTermUnit.UNLIMITED) {
      if (dto.value !== undefined) {
        throw new BadRequestException(
          'The value field is not allowed for an unlimited access term',
        );
      }
      return { unit: AccessTermUnit.UNLIMITED };
    }
    if (
      typeof dto.value !== 'number' ||
      !Number.isSafeInteger(dto.value) ||
      dto.value < 1
    ) {
      throw new BadRequestException(
        'The access term value must be a positive safe integer',
      );
    }
    return { unit: dto.unit, value: dto.value };
  }
}
