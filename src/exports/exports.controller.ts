import { Controller, Get, Header, ParseUUIDPipe, Query } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Customer } from '../database/entities.js';

function csvCell(value: string): string {
  const neutralised = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${neutralised.replaceAll('"', '""')}"`;
}

@Controller('exports')
export class ExportsController {
  constructor(@InjectRepository(Customer) private readonly customers: Repository<Customer>) {}

  @Get('customers.csv')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  async customersCsv(@Query('organizationId', ParseUUIDPipe) organizationId: string): Promise<string> {
    const rows = await this.customers.find({ where: { organizationId }, order: { name: 'ASC' } });
    const lines = rows.map((row) => [row.id, row.name, row.email].map(csvCell).join(','));
    return ['id,name,email', ...lines].join('\n');
  }
}
