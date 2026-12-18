import { Injectable } from '@nestjs/common';
import { Subject } from 'rxjs';
import type { MkEvent } from '@mokengeli/shared';
import { PrismaService } from '../prisma.service';

@Injectable()
export class EventsService {
  private stream$ = new Subject<MkEvent>();
  constructor(private prisma: PrismaService) {}

  async emit(e: Omit<MkEvent, 'id' | 'createdAt'>): Promise<MkEvent> {
    const saved = await this.prisma.event.create({
      data: { type: e.type, actor: e.actor, summary: e.summary, payload: JSON.stringify(e.payload ?? {}), scenarioRunId: e.scenarioRunId },
    });
    const ev: MkEvent = { ...e, id: saved.id, createdAt: saved.createdAt.toISOString() };
    this.stream$.next(ev);
    return ev;
  }

  asObservable() { return this.stream$.asObservable(); }

  async recent(limit = 200): Promise<MkEvent[]> {
    const rows = await this.prisma.event.findMany({ orderBy: { createdAt: 'desc' }, take: limit });
    return rows.map((r) => ({ id: r.id, type: r.type as any, actor: r.actor as any, summary: r.summary,
      payload: JSON.parse(r.payload), scenarioRunId: r.scenarioRunId ?? undefined, createdAt: r.createdAt.toISOString() }));
  }
}
