import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module.js';
import { TutorialsController } from './tutorials.controller.js';
@Module({imports:[DatabaseModule],controllers:[TutorialsController]})
export class TutorialsModule {}
