import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from './auth/auth.module.js';
import { APP_CONFIG, type AppConfig } from './config.js';
import { ConfigModule } from './config.module.js';
import { CustomersModule } from './customers/customers.module.js';
import { ENTITIES } from './database/entities.js';
import { ExportsModule } from './exports/exports.module.js';
import { HealthController } from './health/health.controller.js';
import { InvoicesModule } from './invoices/invoices.module.js';
import { PaymentsModule } from './payments/payments.module.js';
import { RedisModule } from './redis/redis.module.js';
import { ReportsModule } from './reports/reports.module.js';

@Module({
  imports: [
    ConfigModule,
    TypeOrmModule.forRootAsync({
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig) => ({
        type: 'postgres',
        url: config.databaseUrl,
        entities: ENTITIES,
        synchronize: false,
      }),
    }),
    RedisModule,
    AuthModule,
    CustomersModule,
    InvoicesModule,
    PaymentsModule,
    ReportsModule,
    ExportsModule,
  ],
  controllers: [HealthController],
})
export class AppModule {}
