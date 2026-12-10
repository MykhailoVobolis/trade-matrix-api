import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { AdminUserAccessResponseDto } from './dto/admin-user-access-response.dto';
import { AdminUserForbiddenResponseDto } from './dto/admin-user-forbidden-response.dto';
import { AdminUserListForbiddenResponseDto } from './dto/admin-user-list-forbidden-response.dto';
import { AdminUserListResponseDto } from './dto/admin-user-list-response.dto';
import { ListAdminUsersQueryDto } from './dto/list-admin-users-query.dto';
import { UpdateAccessTermDto } from './dto/update-access-term.dto';
import { UserService } from './user.service';

@ApiTags('admin users')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: 'Missing or invalid access token' })
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('ADMIN')
@Controller('admin/users')
export class AdminUserController {
  constructor(private readonly userService: UserService) {}

  @Get()
  @ApiOperation({ summary: 'List users and their access details' })
  @ApiOkResponse({ type: AdminUserListResponseDto })
  @ApiBadRequestResponse({ description: 'Invalid pagination parameters' })
  @ApiForbiddenResponse({
    description:
      'Administrator role is required, or the account is blocked or expired',
    type: AdminUserListForbiddenResponseDto,
  })
  listUsers(@Query() query: ListAdminUsersQueryDto) {
    return this.userService.listAdminUsersPage(query);
  }

  @Patch(':userId/access-term')
  @ApiOperation({ summary: 'Set or clear a user access expiry' })
  @ApiOkResponse({ type: AdminUserAccessResponseDto })
  @ApiBadRequestResponse({ description: 'Invalid access term' })
  @ApiNotFoundResponse({ description: 'User not found' })
  @ApiForbiddenResponse({
    type: AdminUserForbiddenResponseDto,
    description: 'Administrator role is required or the target is protected',
  })
  updateAccessTerm(
    @Param('userId') userId: string,
    @Body() dto: UpdateAccessTermDto,
  ) {
    return this.userService.updateUserAccessTerm(userId, dto);
  }

  @Post(':userId/block')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Block a user and revoke active sessions' })
  @ApiOkResponse({ type: AdminUserAccessResponseDto })
  @ApiNotFoundResponse({ description: 'User not found' })
  @ApiForbiddenResponse({
    type: AdminUserForbiddenResponseDto,
    description: 'Administrator role is required or the target is protected',
  })
  blockUser(@Param('userId') userId: string) {
    return this.userService.blockUser(userId);
  }

  @Post(':userId/unblock')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Unblock a user account' })
  @ApiOkResponse({ type: AdminUserAccessResponseDto })
  @ApiNotFoundResponse({ description: 'User not found' })
  @ApiForbiddenResponse({
    type: AdminUserForbiddenResponseDto,
    description: 'Administrator role is required or the target is protected',
  })
  unblockUser(@Param('userId') userId: string) {
    return this.userService.unblockUser(userId);
  }
}
