import { Controller, Get, MessageEvent, Sse } from '@nestjs/common';
import { Observable, map } from 'rxjs';
import { EventsService } from './events.service';

@Controller()
export class EventsController {
  constructor(private events: EventsService) {}

  @Sse('stream')
  stream(): Observable<MessageEvent> {
    return this.events.asObservable().pipe(map((e) => ({ data: e }) as MessageEvent));
  }

  @Get('events')
  list() { return this.events.recent(); }
}
