import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { AlertsService } from '../alerts/alerts.service';
import { BlueService } from '../blue/blue.service';
import { EventsService } from '../events/events.service';
import { RuntimeConfigService } from '../events/runtime-config.service';
import { GraphService } from '../graph/graph.service';
import { GuardianService } from '../guardian/guardian.service';
import { LlmService } from '../llm/llm.service';
import { PrismaService } from '../prisma/prisma.service';
import { RiskService } from '../risk/risk.service';

export interface RunCtx {
  isFraud?: boolean;
  runId?: string;
}

@Injectable()
export class IllicoService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventsService,
    private readonly config: RuntimeConfigService,
    private readonly risk: RiskService,
    private readonly graph: GraphService,
    private readonly guardian: GuardianService,
    private readonly alerts: AlertsService,
    private readonly blue: BlueService,
    private readonly llm: LlmService,
  ) {}

  async createAccount(
    dto: { name: string; phone: string; deviceId: string; backdateHours?: number; role?: string },
    ctx: RunCtx = {},
  ) {
    const createdAt = dto.backdateHours
      ? new Date(Date.now() - dto.backdateHours * 3600 * 1000)
      : new Date();

    const customer = await this.prisma.customer.create({
      data: {
        name: dto.name,
        phone: dto.phone,
        role: dto.role ?? 'CUSTOMER',
        status: 'ACTIVE',
        balance: 0,
        avgInflow: 50,
        createdAt,
        devices: {
          create: {
            deviceId: dto.deviceId,
            active: true,
            firstSeen: createdAt,
          },
        },
      },
      include: { devices: true },
    });

    await this.events.emit({
      type: 'ACCOUNT_CREATED',
      actor: ctx.isFraud ? 'RED' : 'SYSTEM',
      summary: `Compte créé : ${customer.name} (${dto.deviceId})`,
      payload: {
        customerId: customer.id,
        name: customer.name,
        phone: customer.phone,
        deviceId: dto.deviceId,
      },
      scenarioRunId: ctx.runId,
    });

    return customer;
  }

  async markRole(dto: { customerId: string; role: string }) {
    return this.prisma.customer.update({
      where: { id: dto.customerId },
      data: { role: dto.role },
    });
  }

  async rebindDevice(
    dto: { customerId: string; deviceId: string; backdateHours?: number; markRole?: string },
    ctx: RunCtx = {},
  ) {
    const customer = await this.prisma.customer.findUnique({ where: { id: dto.customerId } });
    if (!customer) throw new NotFoundException(`Customer ${dto.customerId} not found`);

    const firstSeen = dto.backdateHours
      ? new Date(Date.now() - dto.backdateHours * 3600 * 1000)
      : new Date();

    // Disable all previous sessions (one active device per account)
    await this.prisma.deviceLink.updateMany({
      where: { customerId: dto.customerId, active: true },
      data: { active: false },
    });

    const link = await this.prisma.deviceLink.upsert({
      where: { deviceId_customerId: { deviceId: dto.deviceId, customerId: dto.customerId } },
      update: { active: true, firstSeen },
      create: {
        customerId: dto.customerId,
        deviceId: dto.deviceId,
        active: true,
        firstSeen,
      },
    });

    if (dto.markRole) {
      await this.prisma.customer.update({
        where: { id: dto.customerId },
        data: { role: dto.markRole },
      });
    }

    await this.events.emit({
      type: 'DEVICE_REBOUND',
      actor: ctx.isFraud ? 'RED' : 'SYSTEM',
      summary: `${customer.name} re-lié à l'appareil ${dto.deviceId}`,
      payload: {
        customerId: customer.id,
        deviceId: dto.deviceId,
        linkId: link.id,
      },
      scenarioRunId: ctx.runId,
    });

    return this.prisma.customer.findUnique({
      where: { id: dto.customerId },
      include: { devices: true },
    });
  }

  async transfer(
    dto: { fromCustomerId?: string; from?: string; toPhone: string; amount: number },
    ctx: RunCtx = {},
  ) {
    const fromId = dto.fromCustomerId ?? dto.from;
    if (!fromId) throw new BadRequestException('fromCustomerId is required');

    const [sender, recipient] = await Promise.all([
      this.prisma.customer.findUnique({ where: { id: fromId } }),
      this.prisma.customer.findUnique({ where: { phone: dto.toPhone } }),
    ]);

    if (!sender) throw new NotFoundException(`Sender ${fromId} not found`);
    if (!recipient) throw new NotFoundException(`Recipient ${dto.toPhone} not found`);
    if (dto.amount <= 0) throw new BadRequestException('Amount must be positive');

    if (sender.status === 'FROZEN' || recipient.status === 'FROZEN') {
      const blocked = await this.prisma.transaction.create({
        data: {
          type: 'TRANSFER',
          customerId: sender.id,
          toCustomerId: recipient.id,
          toPhone: recipient.phone,
          amount: dto.amount,
          status: 'BLOCKED',
          isFraud: !!ctx.isFraud,
          scenarioRunId: ctx.runId,
          resolvedAt: new Date(),
        },
      });
      await this.events.emit({
        type: 'TX_BLOCKED',
        actor: 'SYSTEM',
        summary: `Transfert de ${dto.amount} $ bloqué (compte gelé)`,
        payload: { txId: blocked.id, from: sender.id, to: recipient.id, amount: dto.amount },
        scenarioRunId: ctx.runId,
      });
      return blocked;
    }

    if (sender.balance < dto.amount) {
      throw new BadRequestException(`Insufficient balance for ${sender.name}`);
    }

    const tx = await this.prisma.$transaction(async (prisma) => {
      await prisma.customer.update({
        where: { id: sender.id },
        data: { balance: { decrement: dto.amount } },
      });
      await prisma.customer.update({
        where: { id: recipient.id },
        data: { balance: { increment: dto.amount } },
      });
      return prisma.transaction.create({
        data: {
          type: 'TRANSFER',
          customerId: sender.id,
          toCustomerId: recipient.id,
          toPhone: recipient.phone,
          amount: dto.amount,
          status: 'COMPLETED',
          isFraud: !!ctx.isFraud,
          scenarioRunId: ctx.runId,
          resolvedAt: new Date(),
        },
      });
    });

    await this.events.emit({
      type: 'TRANSFER_REQUESTED',
      actor: ctx.isFraud ? 'RED' : 'SYSTEM',
      summary: `Transfert ${sender.name} → ${recipient.name} : ${dto.amount} $`,
      payload: {
        txId: tx.id,
        fromCustomerId: sender.id,
        toCustomerId: recipient.id,
        toPhone: recipient.phone,
        amount: dto.amount,
      },
      scenarioRunId: ctx.runId,
    });

    return tx;
  }

  async cashout(code: string, dto: { customerId: string; amount: number }, ctx: RunCtx = {}) {
    const [customer, agent] = await Promise.all([
      this.prisma.customer.findUnique({ where: { id: dto.customerId } }),
      this.prisma.fieldAgent.findUnique({ where: { code } }),
    ]);

    if (!customer) throw new NotFoundException(`Customer ${dto.customerId} not found`);
    if (!agent) throw new NotFoundException(`FieldAgent ${code} not found`);
    if (dto.amount <= 0) throw new BadRequestException('Amount must be positive');

    const tx = await this.prisma.transaction.create({
      data: {
        type: 'CASHOUT',
        customerId: dto.customerId,
        agentCode: code,
        amount: dto.amount,
        status: 'PENDING',
        isFraud: !!ctx.isFraud,
        scenarioRunId: ctx.runId,
      },
    });

    await this.events.emit({
      type: 'CASHOUT_REQUESTED',
      actor: ctx.isFraud ? 'RED' : 'SYSTEM',
      summary: `Retrait de ${dto.amount} $ (${customer.name}) chez ${code}`,
      payload: { txId: tx.id, customerId: customer.id, code, amount: dto.amount },
      scenarioRunId: ctx.runId,
    });

    if (customer.status === 'FROZEN' || agent.status === 'SUSPENDED') {
      await this.prisma.transaction.update({
        where: { id: tx.id },
        data: { status: 'BLOCKED', resolvedAt: new Date() },
      });
      await this.events.emit({
        type: 'TX_BLOCKED',
        actor: 'SYSTEM',
        summary: `Retrait bloqué chez ${code} (${customer.status === 'FROZEN' ? 'compte gelé' : 'agent suspendu'})`,
        payload: { txId: tx.id, customerId: customer.id, code, amount: dto.amount },
        scenarioRunId: ctx.runId,
      });
      return { status: 'BLOCKED', txId: tx.id };
    }

    if (!this.config.shieldEnabled) {
      return this.completeCashout(tx.id, customer.id, code, dto.amount, ctx);
    }

    const risk = await this.risk.evaluate({ kind: 'CASHOUT', txId: tx.id });
    await this.prisma.transaction.update({
      where: { id: tx.id },
      data: {
        riskScore: risk.score,
        reasons: JSON.stringify(risk.reasons),
      },
    });

    await this.events.emit({
      type: 'RISK_EVALUATED',
      actor: 'SYSTEM',
      summary: `Risque ${customer.name} chez ${code} : ${risk.score}/100 (${risk.decision})`,
      payload: { txId: tx.id, customerId: customer.id, code, ...risk },
      scenarioRunId: ctx.runId,
    });

    await this.updateAgentRisk(code);

    if (risk.decision === 'ALLOW') {
      return this.completeCashout(tx.id, customer.id, code, dto.amount, ctx, risk);
    }

    await this.prisma.transaction.update({
      where: { id: tx.id },
      data: { status: 'HELD' },
    });

    await this.events.emit({
      type: 'TX_HELD',
      actor: 'SYSTEM',
      summary: `Retrait de ${dto.amount} $ (${customer.name}) suspendu chez ${code} (score ${risk.score})`,
      payload: { txId: tx.id, customerId: customer.id, code, amount: dto.amount, score: risk.score },
      scenarioRunId: ctx.runId,
    });

    await this.guardian.warnFieldAgent(code, tx.id, risk);

    let alertId: string | undefined;
    if (risk.decision === 'HOLD') {
      const clusterIds = await this.graph.clusterOf(dto.customerId);
      const openAlert = await this.findOpenClusterAlert(clusterIds);

      if (openAlert) {
        alertId = openAlert.id;
        await this.prisma.alert.update({
          where: { id: openAlert.id },
          data: {
            clusterIds: JSON.stringify(clusterIds),
            score: Math.max(openAlert.score, risk.score),
          },
        });
      } else {
        const created = await this.alerts.raise('TRANSACTION', tx.id, risk, clusterIds);
        alertId = created.id;
      }

      if (this.llm.isEnabled()) {
        this.blue.handle(alertId).catch(() => this.blue.fallback(alertId!));
      } else {
        await this.blue.fallback(alertId);
      }
    }

    return { status: 'HELD', txId: tx.id, alertId, risk };
  }

  private async findOpenClusterAlert(clusterIds: string[]) {
    if (clusterIds.length < 2) return null;
    const openAlerts = await this.prisma.alert.findMany({
      where: { status: 'OPEN', entityType: 'TRANSACTION' },
      orderBy: { createdAt: 'desc' },
    });
    const set = new Set(clusterIds);
    return openAlerts.find((al) => {
      try {
        const ids = JSON.parse(al.clusterIds || '[]') as string[];
        return ids.some((id) => set.has(id));
      } catch {
        return false;
      }
    });
  }

  private async completeCashout(
    txId: string,
    customerId: string,
    agentCode: string,
    amount: number,
    ctx: RunCtx,
    risk?: any,
  ) {
    await this.prisma.$transaction([
      this.prisma.customer.update({
        where: { id: customerId },
        data: { balance: { decrement: amount } },
      }),
      this.prisma.fieldAgent.update({
        where: { code: agentCode },
        data: { float: { decrement: amount } },
      }),
      this.prisma.transaction.update({
        where: { id: txId },
        data: { status: 'COMPLETED', resolvedAt: new Date() },
      }),
    ]);

    await this.events.emit({
      type: 'TX_COMPLETED',
      actor: 'SYSTEM',
      summary: `Retrait de ${amount} $ payé chez ${agentCode}`,
      payload: { txId, customerId, code: agentCode, amount },
      scenarioRunId: ctx.runId,
    });

    return { status: 'COMPLETED', txId, risk };
  }

  async updateAgentRisk(code: string) {
    const m6 = await this.prisma.rule.findUnique({ where: { id: 'M6' } });
    if (!m6?.active) return;

    const hourAgo = new Date(Date.now() - 3600 * 1000);
    const recentCutoff = new Date(Date.now() - 168 * 3600 * 1000);

    const recentCashouts = await this.prisma.transaction.findMany({
      where: { type: 'CASHOUT', agentCode: code, createdAt: { gte: hourAgo } },
      select: { customerId: true },
    });

    const customerIds = [...new Set(recentCashouts.map((c) => c.customerId))];
    if (customerIds.length === 0) return;

    const recentAccountsCount = await this.prisma.customer.count({
      where: {
        id: { in: customerIds },
        createdAt: { gte: recentCutoff },
      },
    });

    const paidAnywayCount = await this.prisma.notification.count({
      where: { target: 'FIELD_AGENT', targetId: code, answer: 'PAID_ANYWAY' },
    });

    const computedRisk = Math.min(100, (recentAccountsCount >= 3 ? 40 : 0) + paidAnywayCount * 30);
    const agent = await this.prisma.fieldAgent.findUnique({ where: { code } });
    if (agent && computedRisk > agent.risk) {
      await this.prisma.fieldAgent.update({
        where: { code },
        data: { risk: computedRisk },
      });
    }
  }

  async listCustomers() {
    return this.prisma.customer.findMany({
      include: { devices: true },
      orderBy: { createdAt: 'desc' },
    });
  }

  async listAgents() {
    return this.prisma.fieldAgent.findMany({ orderBy: { code: 'asc' } });
  }
}
