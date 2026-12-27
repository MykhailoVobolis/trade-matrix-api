import {
  Query,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiCreatedResponse,
  ApiConsumes,
  ApiConflictResponse,
  ApiGoneResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiPayloadTooLargeResponse,
  ApiRequestTimeoutResponse,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { MessageResponseDto } from '../auth/dto/message-response.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.type';
import {
  REGISTRY_IMPORT_MAX_FILES,
  REGISTRY_IMPORT_MAX_TOTAL_SIZE_BYTES,
  REGISTRY_IMPORT_SUPPORTED_EXTENSIONS,
} from './constants/registry-import.constants';
import { ListRegistryImportsQueryDto } from './dto/list-registry-imports-query.dto';
import { RegistryImportListResponseDto } from './dto/registry-import-list-response.dto';
import { ListRegistryRecordsQueryDto } from './dto/list-registry-records-query.dto';
import { RegistryImportStatsDto } from './dto/registry-import-stats.dto';
import { RegistryRecordListResponseDto } from './dto/registry-record-list-response.dto';
import { RegistryImportUploadResponseDto } from './dto/registry-import-upload-response.dto';
import { RegistryImportItemDto } from './dto/registry-import-item.dto';
import { RegistryImportService } from './registry-import.service';
import { UploadedRegistryImportFile } from './types/registry-import-file.type';
import { ConfirmRegistryImportMappingDto } from './dto/confirm-registry-import-mapping.dto';
import { RegistryImportMappingDto } from './dto/registry-import-mapping.dto';
import { BoundedMultipartStorage } from './bounded-multipart.storage';
import { RegistryImportUploadAdmissionInterceptor } from './registry-import-upload-admission.interceptor';

@ApiTags('registry-imports')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('registry-imports')
export class RegistryImportController {
  constructor(private readonly registryImportService: RegistryImportService) {}

  @Post('upload')
  @UseInterceptors(
    RegistryImportUploadAdmissionInterceptor,
    FilesInterceptor('files', REGISTRY_IMPORT_MAX_FILES, {
      storage: new BoundedMultipartStorage(),
      limits: { files: REGISTRY_IMPORT_MAX_FILES, fields: 10, fieldSize: 1024 },
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['files'],
      properties: {
        files: {
          type: 'array',
          maxItems: REGISTRY_IMPORT_MAX_FILES,
          items: {
            type: 'string',
            format: 'binary',
          },
        },
      },
    },
  })
  @ApiOperation({
    summary: 'Upload registry XLSX or CSV files for the current user',
    description:
      'Accepts up to 10 files, 20 MiB per file and 50 MiB total per request. A file over its individual limit is reported independently so valid sibling files can still be admitted while the aggregate limit is respected. Requests over 50 MiB are stopped with HTTP 413; requests whose body is not received within 5 minutes are stopped with HTTP 408.',
  })
  @ApiCreatedResponse({ type: RegistryImportUploadResponseDto })
  @ApiBadRequestResponse({
    description: `Each file must be one of ${REGISTRY_IMPORT_SUPPORTED_EXTENSIONS.join(', ')}. No more than ${REGISTRY_IMPORT_MAX_FILES} files may be sent in one request.`,
  })
  @ApiPayloadTooLargeResponse({
    description: `The total upload size must not exceed ${REGISTRY_IMPORT_MAX_TOTAL_SIZE_BYTES} bytes.`,
  })
  @ApiRequestTimeoutResponse({
    description:
      'The multipart request body was not received within 5 minutes.',
  })
  @ApiUnauthorizedResponse({ description: 'Missing or invalid access token' })
  @ApiServiceUnavailableResponse({
    description: 'Another registry upload is currently being received.',
  })
  async uploadFiles(
    @CurrentUser() user: AuthenticatedUser,
    @UploadedFiles() files: UploadedRegistryImportFile[] = [],
  ): Promise<RegistryImportUploadResponseDto> {
    return {
      items: await this.registryImportService.uploadFiles(user, files),
    };
  }

  @Get()
  @ApiOperation({
    summary: 'List uploaded registry files for the current user',
  })
  @ApiOkResponse({ type: RegistryImportListResponseDto })
  @ApiUnauthorizedResponse({ description: 'Missing or invalid access token' })
  async listImports(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListRegistryImportsQueryDto,
  ): Promise<RegistryImportListResponseDto> {
    return this.registryImportService.listImports(user, query);
  }

  @Get('stats')
  @ApiOperation({
    summary: 'Get registry import summary stats for the current user',
  })
  @ApiOkResponse({ type: RegistryImportStatsDto })
  @ApiUnauthorizedResponse({ description: 'Missing or invalid access token' })
  getStats(
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<RegistryImportStatsDto> {
    return this.registryImportService.getStats(user);
  }

  @Get(':id/mapping')
  @ApiOperation({
    summary: 'Get source column mapping for a waiting import',
    description:
      'Returns all Required targets, every source column with preview values, current automatic assignments, unknown source candidates, compatibility feedback and the mapping expiry deadline.',
  })
  @ApiParam({ name: 'id' })
  @ApiOkResponse({ type: RegistryImportMappingDto })
  @ApiNotFoundResponse({
    description: 'Import not found for the current user.',
  })
  @ApiConflictResponse({ description: 'Import is not waiting for mapping.' })
  @ApiGoneResponse({
    description: 'Mapping review expired; upload the file again.',
  })
  async getMapping(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') importId: string,
  ): Promise<RegistryImportMappingDto> {
    return this.registryImportService.getMapping(user, importId);
  }

  @Post(':id/mapping')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Confirm source column mapping for an import',
    description:
      'Confirms assignments for all Required targets. Extra source columns can be left unassigned; compatibility warnings do not block confirmation.',
  })
  @ApiParam({ name: 'id' })
  @ApiBody({ type: ConfirmRegistryImportMappingDto })
  @ApiOkResponse({ type: RegistryImportItemDto })
  @ApiBadRequestResponse({
    description:
      'Required mapping is missing, a target is unknown or Ignored, a source index is invalid, or a source/target is assigned more than once.',
  })
  @ApiNotFoundResponse({
    description: 'Import not found for the current user.',
  })
  @ApiConflictResponse({
    description: 'Mapping revision or import status is stale.',
  })
  @ApiGoneResponse({
    description: 'Mapping review expired; upload the file again.',
  })
  async confirmMapping(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') importId: string,
    @Body() body: ConfirmRegistryImportMappingDto,
  ): Promise<RegistryImportItemDto> {
    return this.registryImportService.confirmMapping(user, importId, body);
  }

  @Get('records')
  @ApiOperation({
    summary: 'List filtered registry records for the current user',
  })
  @ApiOkResponse({ type: RegistryRecordListResponseDto })
  @ApiUnauthorizedResponse({ description: 'Missing or invalid access token' })
  listRecords(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListRegistryRecordsQueryDto,
  ): Promise<RegistryRecordListResponseDto> {
    return this.registryImportService.listRecords(user, query);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Delete a registry import and all of its rows' })
  @ApiParam({ name: 'id', example: 'cm0registryimport123' })
  @ApiOkResponse({ type: MessageResponseDto })
  @ApiUnauthorizedResponse({ description: 'Missing or invalid access token' })
  async deleteImport(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') importId: string,
  ): Promise<MessageResponseDto> {
    return this.registryImportService.deleteImport(user, importId);
  }
}
