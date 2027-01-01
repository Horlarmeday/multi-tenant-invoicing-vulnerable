import { Controller, Get, Inject, Query, UseGuards } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { Type } from 'class-transformer';
import { IsInt, Max, Min } from 'class-validator';
import { Redis } from 'ioredis';
import { DataSource } from 'typeorm';
import { CurrentUser } from '../auth/current-user.decorator.js';
import type { AuthUser } from '../auth/auth.types.js';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { APP_CONFIG, type AppConfig } from '../config.js';
import { REDIS } from '../redis/redis.module.js';

class RevenueQueryDto {
  @Type(() => Number)
  @IsInt()
  @Min(2000)
  @Max(2100)
  year: number;
}

export interface RevenueReport {
  year: number;
  currency: string;
  totalMinor: number;
  paymentCount: number;
}

@Controller('reports')
@UseGuards(JwtAuthGuard)
export class ReportsController {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  @Get('revenue')
  async revenue(@CurrentUser() user: AuthUser, @Query() query: RevenueQueryDto): Promise<RevenueReport[]> {
    const cacheKey = `report:revenue:${user.organizationId}:${query.year}`;
    const cached = await this.redis.get(cacheKey);
    if (cached) {
      return JSON.parse(cached) as RevenueReport[];
    }
    const rows: { currency: string; total_minor: string; payment_count: string }[] = await this.dataSource.query(
      `SELECT i.currency, SUM(p.amount_minor) AS total_minor, COUNT(*) AS payment_count
         FROM payments p JOIN invoices i ON i.id = p.invoice_id
        WHERE p.organization_id = $1 AND EXTRACT(YEAR FROM p.received_at) = $2
        GROUP BY i.currency ORDER BY i.currency`,
      [user.organizationId, query.year],
    );
    const report = rows.map((row) => ({
      year: query.year,
      currency: row.currency,
      totalMinor: Number(row.total_minor),
      paymentCount: Number(row.payment_count),
    }));
    await this.redis.set(cacheKey, JSON.stringify(report), 'EX', this.config.reportCacheTtlSeconds);
    return report;
  }
}
