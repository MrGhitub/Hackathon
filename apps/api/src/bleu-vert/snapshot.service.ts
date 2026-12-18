import { Injectable } from '@nestjs/common';
import { GraphService } from '../graph/graph.service';
import { PrismaService } from '../prisma/prisma.service';
import { Snapshot } from './snapshot';

/** Charge la base (petite) en mémoire pour calculer les mesures de comportement du module Bleu/Vert. */
@Injectable()
export class SnapshotService {
  constructor(private prisma: PrismaService, private graph: GraphService) {}

  async snapshot() {
    const [customers, links, txs, agents] = await Promise.all([
      this.prisma.customer.findMany(), this.prisma.deviceLink.findMany(), this.prisma.transaction.findMany(), this.prisma.fieldAgent.findMany(),
    ]);
    return new Snapshot(customers, links, txs, agents);
  }

  /** Même réglage que le moteur de l'équipe : une règle apprise active relie aussi les retraits synchronisés. */
  linkOnSyncCashout() {
    return this.graph.isSyncCashoutLinkingEnabled();
  }
}
