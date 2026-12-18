import { Module } from '@nestjs/common';
import { RedModule } from '../red/red.module';
import { DemoController } from './demo.controller';
import { DemoService } from './demo.service';

@Module({
  imports: [RedModule],
  controllers: [DemoController],
  providers: [DemoService],
})
export class DemoModule {}
