import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module.js';
import { UpdatesController } from './updates.controller.js';
import { UpdatesService } from './updates.service.js';
@Module({imports:[DatabaseModule],controllers:[UpdatesController],providers:[UpdatesService]})
export class UpdatesModule {}
