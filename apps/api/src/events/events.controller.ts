import { Controller, Get, MessageEvent, Query, Sse } from '@nestjs/common';
import { Observable, map } from 'rxjs';
import { EventsService } from './events.service';

@Controller()
export class EventsController {
  constructor(private readonly events: EventsService) {}

  @Sse('stream')
  stream(): Observable<MessageEvent> {
    return this.events.asObservable().pipe(map((e) => ({ data: e }) as MessageEvent));
  }

  @Get('events')
  list(@Query('limit') limit?: string) {
    return this.events.listRecent(limit ? Number(limit) : 100);
  }
}
