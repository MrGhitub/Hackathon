import { Global, Module } from '@nestjs/common';
import { EventsController } from './events.controller';
import { EventsService } from './events.service';
import { RuntimeConfigService } from './runtime-config.service';

@Global()
@Module({
  controllers: [EventsController],
  providers: [EventsService, RuntimeConfigService],
  exports: [EventsService, RuntimeConfigService],
})
export class EventsModule {}
