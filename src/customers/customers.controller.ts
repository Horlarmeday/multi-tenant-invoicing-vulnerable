import { Body, Controller, Get, NotFoundException, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsEmail, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { Repository } from 'typeorm';
import { CurrentUser } from '../auth/current-user.decorator.js';
import type { AuthUser } from '../auth/auth.types.js';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { Customer } from '../database/entities.js';

class CreateCustomerDto {
  @IsString()
  @MaxLength(200)
  name: string;

  @IsEmail()
  email: string;

  @IsOptional()
  @IsUUID()
  organizationId?: string;
}

@Controller('customers')
@UseGuards(JwtAuthGuard)
export class CustomersController {
  constructor(@InjectRepository(Customer) private readonly customers: Repository<Customer>) {}

  @Get()
  list(@CurrentUser() user: AuthUser): Promise<Customer[]> {
    return this.customers.find({ where: { organizationId: user.organizationId }, order: { name: 'ASC' } });
  }

  @Get(':id')
  async get(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<Customer> {
    const customer = await this.customers.findOne({ where: { id, organizationId: user.organizationId } });
    if (!customer) {
      throw new NotFoundException();
    }
    return customer;
  }

  @Post()
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateCustomerDto): Promise<Customer> {
    return this.customers.save(
      this.customers.create({
        name: dto.name,
        email: dto.email,
        organizationId: dto.organizationId ?? user.organizationId,
      }),
    );
  }
}
