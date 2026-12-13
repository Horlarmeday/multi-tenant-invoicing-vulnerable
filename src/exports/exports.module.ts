import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Customer } from '../database/entities.js';
import { ExportsController } from './exports.controller.js';

@Module({
  imports: [TypeOrmModule.forFeature([Customer])],
  controllers: [ExportsController],
})
export class ExportsModule {}
