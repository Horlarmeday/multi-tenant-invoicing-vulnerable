import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Customer, Invoice, InvoiceLine } from '../database/entities.js';
import { InvoicesController } from './invoices.controller.js';
import { InvoicesService } from './invoices.service.js';

@Module({
  imports: [TypeOrmModule.forFeature([Invoice, InvoiceLine, Customer])],
  controllers: [InvoicesController],
  providers: [InvoicesService],
})
export class InvoicesModule {}
