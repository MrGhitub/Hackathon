// Données Bleu/Vert : politique par défaut + playbooks, journal vidé, et (si SEED_HISTORY != false) un historique fictif
// de 40 clients, 8 agents et 5 incidents passés, pour que la console soit remplie dès la connexion.
// S'ajoute APRÈS seedDatabase() de l'équipe (prisma/seed-data.ts), sans le modifier.
import type { PrismaClient } from '@prisma/client';
import { seedDatabase } from '../../prisma/seed-data';
import { DEFAULT_PLAYBOOKS, DEFAULT_POLICY } from './config';
import { historyEnabled, seedHistory } from './seed-history';

export async function seedBleuVert(prisma: PrismaClient, opts: { history?: boolean } = {}) {
  await prisma.actionLog.deleteMany();
  // politique par défaut : restaurée à chaque reset ; les politiques importées par les ingénieurs sont conservées
  await prisma.policy.upsert({ where: { id: DEFAULT_POLICY.id }, update: { name: DEFAULT_POLICY.name, text: DEFAULT_POLICY.text },
    create: { id: DEFAULT_POLICY.id, name: DEFAULT_POLICY.name, text: DEFAULT_POLICY.text, mode: 'SEED' } });
  for (const p of DEFAULT_PLAYBOOKS) {
    const data = { policyId: DEFAULT_POLICY.id, name: p.name, description: p.description, conditions: JSON.stringify(p.conditions), severity: p.severity,
      actions: JSON.stringify(p.actions), status: 'ACTIVE', excerpt: p.excerpt ?? null };
    await prisma.playbook.upsert({ where: { id: p.id }, update: data, create: { id: p.id, ...data } });
  }
  const withHistory = opts.history ?? historyEnabled();
  if (withHistory && !(await prisma.customer.findUnique({ where: { id: 'hist-patrick' } }))) await seedHistory(prisma);
}

/** Base complète : données de l'équipe puis ajouts Bleu/Vert. */
export async function seedAll(prisma: PrismaClient, opts: { history?: boolean } = {}) {
  await seedDatabase(prisma);
  await seedBleuVert(prisma, opts);
}
