import { Injectable } from '@nestjs/common';
import { Subject, Observable } from 'rxjs';
import { MkEvent } from '@mokengeli/shared';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class EventsService {
  private stream$ = new Subject<MkEvent>();

  constructor(private readonly prisma: PrismaService) {}

  async emit(e: Omit<MkEvent, 'id' | 'createdAt'>): Promise<MkEvent> {
    const saved = await this.prisma.event.create({
      data: {
        type: e.type,
        actor: e.actor,
        summary: e.summary,
        payload: JSON.stringify(e.payload ?? {}),
        scenarioRunId: e.scenarioRunId ?? null,
      },
    });

    const mkEvent: MkEvent = {
      id: saved.id,
      type: e.type,
      actor: e.actor,
      summary: e.summary,
      payload: e.payload ?? {},
      scenarioRunId: saved.scenarioRunId ?? undefined,
      createdAt: saved.createdAt.toISOString(),
    };

    this.stream$.next(mkEvent);
    return mkEvent;
  }

  asObservable(): Observable<MkEvent> {
    return this.stream$.asObservable();
  }

  async listRecent(limit = 100): Promise<MkEvent[]> {
    const rows = await this.prisma.event.findMany({
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
    return rows.map((r) => ({
      id: r.id,
      type: r.type as MkEvent['type'],
      actor: r.actor as MkEvent['actor'],
      summary: r.summary,
      payload: JSON.parse(r.payload),
      scenarioRunId: r.scenarioRunId ?? undefined,
      createdAt: r.createdAt.toISOString(),
    }));
  }
}
