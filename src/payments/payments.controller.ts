import { BadRequestException, Body, Controller, NotFoundException, Post, UseGuards } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { IsInt, IsUUID, Min } from 'class-validator';
import { DataSource } from 'typeorm';
import { CurrentUser } from '../auth/current-user.decorator.js';
import type { AuthUser } from '../auth/auth.types.js';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { Invoice, InvoiceLine, Payment } from '../database/entities.js';

class RecordPaymentDto {
  @IsUUID()
  invoiceId: string;

  @IsInt()
  @Min(1)
  amountMinor: number;
}

@Controller('payments')
@UseGuards(JwtAuthGuard)
export class PaymentsController {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  @Post()
  record(@CurrentUser() user: AuthUser, @Body() dto: RecordPaymentDto): Promise<Payment> {
    return this.dataSource.transaction(async (manager) => {
      const invoice = await manager.findOne(Invoice, {
        where: { id: dto.invoiceId, organizationId: user.organizationId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!invoice) {
        throw new NotFoundException();
      }
      if (invoice.status !== 'issued') {
        throw new BadRequestException('Payments can only be recorded against issued invoices');
      }
      const lines = await manager.find(InvoiceLine, { where: { invoiceId: invoice.id } });
      const totalMinor = lines.reduce((sum, line) => sum + line.quantity * line.unitAmountMinor, 0);
      const paid = await manager.find(Payment, { where: { invoiceId: invoice.id } });
      const paidMinor = paid.reduce((sum, payment) => sum + payment.amountMinor, 0);
      if (paidMinor + dto.amountMinor > totalMinor) {
        throw new BadRequestException('Payment exceeds the outstanding balance');
      }
      const payment = await manager.save(
        manager.create(Payment, {
          organizationId: user.organizationId,
          invoiceId: invoice.id,
          amountMinor: dto.amountMinor,
          receivedAt: new Date(),
        }),
      );
      if (paidMinor + dto.amountMinor === totalMinor) {
        await manager.update(Invoice, { id: invoice.id }, { status: 'paid' });
      }
      return payment;
    });
  }
}
