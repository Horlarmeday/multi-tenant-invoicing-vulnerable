import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { IsIn, IsInt, IsString, IsUUID, Matches, MaxLength, Min, MinLength } from 'class-validator';
import { CurrentUser } from '../auth/current-user.decorator.js';
import type { AuthUser } from '../auth/auth.types.js';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import type { Invoice } from '../database/entities.js';
import { InvoicesService, type InvoiceSearchRow, type InvoiceView } from './invoices.service.js';

const SUPPORTED_CURRENCIES = ['NGN', 'USD', 'GBP', 'EUR'];

class CreateInvoiceDto {
  @IsUUID()
  customerId: string;

  @Matches(/^[A-Z0-9-]{3,32}$/)
  number: string;

  @IsIn(SUPPORTED_CURRENCIES)
  currency: string;
}

class AddLineDto {
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  description: string;

  @IsInt()
  @Min(1)
  quantity: number;

  @IsInt()
  @Min(0)
  unitAmountMinor: number;
}

class SearchQueryDto {
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  q: string;
}

@Controller('invoices')
@UseGuards(JwtAuthGuard)
export class InvoicesController {
  constructor(private readonly invoices: InvoicesService) {}

  @Get()
  list(@CurrentUser() user: AuthUser): Promise<Invoice[]> {
    return this.invoices.list(user.organizationId);
  }

  @Get('search')
  search(@CurrentUser() user: AuthUser, @Query() query: SearchQueryDto): Promise<InvoiceSearchRow[]> {
    return this.invoices.search(user.organizationId, query.q);
  }

  @Get(':id')
  get(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<InvoiceView> {
    return this.invoices.findById(user.organizationId, id);
  }

  @Post()
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateInvoiceDto): Promise<InvoiceView> {
    return this.invoices.create(user.organizationId, dto);
  }

  @Post(':id/lines')
  addLine(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AddLineDto,
  ): Promise<InvoiceView> {
    return this.invoices.addLine(user.organizationId, id, dto);
  }

  @Post(':id/issue')
  @HttpCode(200)
  issue(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<InvoiceView> {
    return this.invoices.issue(user.organizationId, id);
  }
}
