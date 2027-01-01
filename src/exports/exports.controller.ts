import { Controller, Get, Header, UseGuards } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { CurrentUser } from '../auth/current-user.decorator.js';
import type { AuthUser } from '../auth/auth.types.js';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { Customer } from '../database/entities.js';

function csvCell(value: string): string {
  const neutralised = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${neutralised.replaceAll('"', '""')}"`;
}

@Controller('exports')
@UseGuards(JwtAuthGuard)
export class ExportsController {
  constructor(@InjectRepository(Customer) private readonly customers: Repository<Customer>) {}

  @Get('customers.csv')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  async customersCsv(@CurrentUser() user: AuthUser): Promise<string> {
    const rows = await this.customers.find({ where: { organizationId: user.organizationId }, order: { name: 'ASC' } });
    const lines = rows.map((row) => [row.id, row.name, row.email].map(csvCell).join(','));
    return ['id,name,email', ...lines].join('\n');
  }
}
