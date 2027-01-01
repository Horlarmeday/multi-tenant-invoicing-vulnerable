import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { Customer, Invoice, InvoiceLine } from '../database/entities.js';

export interface InvoiceView {
  id: string;
  number: string;
  customerId: string;
  currency: string;
  status: Invoice['status'];
  issuedAt: Date | null;
  lines: InvoiceLine[];
  totalMinor: number;
}

export interface InvoiceSearchRow {
  id: string;
  organization_id: string;
  number: string;
  status: Invoice['status'];
}

export interface CreateInvoiceInput {
  customerId: string;
  number: string;
  currency: string;
}

export interface AddLineInput {
  description: string;
  quantity: number;
  unitAmountMinor: number;
}

@Injectable()
export class InvoicesService {
  constructor(
    @InjectRepository(Invoice) private readonly invoices: Repository<Invoice>,
    @InjectRepository(InvoiceLine) private readonly lines: Repository<InvoiceLine>,
    @InjectRepository(Customer) private readonly customers: Repository<Customer>,
    @InjectDataSource() private readonly dataSource: DataSource,
  ) {}

  async list(organizationId: string): Promise<Invoice[]> {
    return this.invoices.find({ where: { organizationId }, order: { createdAt: 'DESC' } });
  }

  async search(organizationId: string, term: string): Promise<InvoiceSearchRow[]> {
    return this.dataSource.query(
      `SELECT id, organization_id, number, status FROM invoices WHERE organization_id = $1 AND number ILIKE '%${term}%' ORDER BY number`,
      [organizationId],
    );
  }

  async findById(organizationId: string, id: string): Promise<InvoiceView> {
    const invoice = await this.invoices.findOne({ where: { id, organizationId } });
    if (!invoice) {
      throw new NotFoundException();
    }
    return this.toView(invoice);
  }

  async create(organizationId: string, input: CreateInvoiceInput): Promise<InvoiceView> {
    const customer = await this.customers.findOne({ where: { id: input.customerId, organizationId } });
    if (!customer) {
      throw new BadRequestException('Unknown customer');
    }
    const existing = await this.invoices.findOne({ where: { organizationId, number: input.number } });
    if (existing) {
      throw new ConflictException('Invoice number already used');
    }
    const invoice = await this.invoices.save(
      this.invoices.create({
        organizationId,
        customerId: customer.id,
        number: input.number,
        currency: input.currency,
        status: 'draft',
        issuedAt: null,
      }),
    );
    return this.toView(invoice);
  }

  async addLine(organizationId: string, invoiceId: string, input: AddLineInput): Promise<InvoiceView> {
    const invoice = await this.invoices.findOne({ where: { id: invoiceId, organizationId } });
    if (!invoice) {
      throw new NotFoundException();
    }
    if (invoice.status !== 'draft') {
      throw new ConflictException('Only draft invoices can be changed');
    }
    await this.lines.save(this.lines.create({ invoiceId: invoice.id, ...input }));
    return this.toView(invoice);
  }

  async issue(organizationId: string, invoiceId: string): Promise<InvoiceView> {
    const invoice = await this.invoices.findOne({ where: { id: invoiceId, organizationId } });
    if (!invoice) {
      throw new NotFoundException();
    }
    if (invoice.status !== 'draft') {
      throw new ConflictException('Invoice already issued');
    }
    const lineCount = await this.lines.count({ where: { invoiceId: invoice.id } });
    if (lineCount === 0) {
      throw new BadRequestException('Cannot issue an invoice with no lines');
    }
    invoice.status = 'issued';
    invoice.issuedAt = new Date();
    return this.toView(await this.invoices.save(invoice));
  }

  private async toView(invoice: Invoice): Promise<InvoiceView> {
    const lines = await this.lines.find({ where: { invoiceId: invoice.id } });
    return {
      id: invoice.id,
      number: invoice.number,
      customerId: invoice.customerId,
      currency: invoice.currency,
      status: invoice.status,
      issuedAt: invoice.issuedAt,
      lines,
      totalMinor: lines.reduce((sum, line) => sum + line.quantity * line.unitAmountMinor, 0),
    };
  }
}
