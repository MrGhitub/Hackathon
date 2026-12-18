# MOKENGELI — Le bouclier agentique qui démantèle les réseaux de mules d'illicocash
### Guide complet de réalisation du prototype — v2 (scénario unique : réseau de mules)
*Hackathon Rawbank · 1 journée · 5 membres*

> **Thème :** IA agentique au service de la cyber-résilience bancaire
> **Accroche :** Des agents intelligents pour attaquer, défendre et protéger nos banques.
> **Pitch en une phrase :** trois agents IA montent, détectent et démantèlent un réseau de mules qui fait sortir l'argent volé via illicocash et les agents de terrain de Rawbank.

---

## Sommaire
1. [Vision et périmètre](#1-vision-et-périmètre)
2. [Le scénario : réseau de mules](#2-le-scénario--réseau-de-mules)
3. [Architecture](#3-architecture)
4. [Stack et structure du dépôt](#4-stack-et-structure-du-dépôt)
5. [Étape 0 : préparation](#5-étape-0--préparation)
6. [Étape 1 : contrat commun (H0–H1)](#6-étape-1--contrat-commun-h0h1)
7. [Étape 2 : faux illicocash (backend)](#7-étape-2--faux-illicocash-backend)
8. [Étape 3 : moteur de risque et graphe](#8-étape-3--moteur-de-risque-et-graphe)
9. [Étape 4 : agent Bleu](#9-étape-4--agent-bleu-défense)
10. [Étape 5 : agent Gardien](#10-étape-5--agent-gardien-protection)
11. [Étape 6 : agent Rouge](#11-étape-6--agent-rouge-attaque)
12. [Étape 7 : boucle d'apprentissage](#12-étape-7--boucle-dapprentissage)
13. [Étape 8 : frontend](#13-étape-8--frontend)
14. [Répartition des tâches](#14-répartition-des-tâches-5-membres)
15. [Planning de la journée](#15-planning-de-la-journée)
16. [Script de démo et pitch](#16-script-de-démo-et-pitch)
17. [Plan B, tests et checklists](#17-plan-b-tests-et-checklists)

---

## 1. Vision et périmètre

### Pourquoi les mules intéressent Rawbank
| Axe | Lien avec le scénario |
|---|---|
| **1. illicocash, moteur de croissance** | Les mules utilisent illicocash pour faire circuler l'argent volé : chaque réseau démantelé protège la réputation du portefeuille |
| **2. Ouverture de comptes** | Les fraudeurs ouvrent des comptes en série ou louent des comptes existants ; la session étant liée à un seul téléphone, chaque changement de téléphone laisse une trace |
| **3. Réseau d'agents de terrain** | C'est chez l'agent que l'argent volé devient du cash intraçable |
| **5. Transferts vers tout numéro** | C'est par là que l'argent des victimes arrive chez les mules |

### Les 3 agents
- **🔴 Rouge (attaquer)** monte un réseau de mules en 3 phases dans le bac à sable, puis invente une variante pour contourner la défense.
- **🔵 Bleu (défendre)** reconstruit le **graphe du réseau**, explique son fonctionnement, bloque les retraits et propose des actions lourdes (gel du réseau, suspension du float de l'agent) **validées par un humain**. Il propose aussi de nouvelles règles.
- **🟢 Gardien (protéger)** prévient **l'agent de terrain** avant qu'il remette le cash, et **les victimes** qui ont envoyé de l'argent à une mule.

### Hors périmètre
- App Flutter → remplacée par **des téléphones simulés dans le web**.
- Vraie intégration Rawbank, vérification des selfies ou détection de deepfake.
- SIM swap, OTP, cartes virtuelles (abandonnés).
- Authentification du dashboard, déploiement cloud.

> ⚠️ Données **100 % fictives**. Ne pas utiliser le logo ni l'interface réelle d'illicocash sans l'accord des organisateurs. Afficher « SIMULATION » à l'écran.

---

## 2. Le scénario : réseau de mules

### Les acteurs (données de test)
| Acteur | Détail |
|---|---|
| **Victimes** (3) | Papy M., Grâce N., Héritier K. : victimes d'une arnaque « faux gain / faux agent Rawbank », elles **envoient elles-mêmes** de l'argent à des numéros de mules |
| **Mules « créées »** (3) | Comptes ouverts par le réseau **en 2 jours** (il y a 40 h, 28 h et 16 h), chacun avec un selfie différent et **son propre téléphone bon marché** (`dev-mule-01` à `03`), puisque la session illicocash est liée à un seul téléphone |
| **Comptes « prêtés »** (2) | Contre 10 % de commission. **Jonathan B.** (client depuis 2 ans) garde son téléphone et **exécute lui-même les instructions** du fraudeur (transferts, retrait). **Sarah L.** (8 mois) **remet son compte** : elle le re-lie au téléphone du fraudeur (`dev-mule-04`) en lui donnant l'OTP |
| **Agent ciblé** | **AG-007, Masina**, float 5 000 $ |
| **Autres agents** | AG-001 Limete, AG-002 Gombe, AG-003 Matete ; AG-008 Kimbanseke et AG-009 N'djili (voisins de Masina, utilisés par la variante) |
| **Clients normaux** (15) | Historique de petites opérations (bruit de fond, pour mesurer les faux positifs) |

### Les 3 phases
| Phase | Ce que fait l'agent Rouge | Signaux |
|---|---|---|
| **1. Recrutement** | 3 comptes créés en 2 jours + « location » de 2 comptes existants (Jonathan opère lui-même, Sarah re-lie son compte au téléphone du fraudeur) | Comptes récents ; re-liaison récente d'un compte ancien à un nouveau téléphone |
| **2. Alimentation** | Les 3 victimes, arnaquées, envoient 150 à 300 $ à plusieurs mules (1 300 $ au total) ; les mules se renvoient une partie de l'argent (« empilement ») | Plusieurs expéditeurs vers un compte récent ; transferts entre mules |
| **3. Retrait** | 5 mules retirent leur solde chez **AG-007** en moins de 60 min | Compte « de passage », plusieurs comptes suspects chez le même agent |

### Résultat attendu
- **Bouclier OFF :** les 5 retraits passent, environ 1 300 $ sortent en cash.
- **Bouclier ON :** dès le **1er retrait**, l'agent Bleu détecte le réseau entier. Le téléphone d'AG-007 affiche « Ne remettez pas l'argent », un humain valide le gel des 5 comptes et la suspension du float d'AG-007, et les victimes sont prévenues. **Environ 1 300 $ sauvés.**

### La variante (boucle d'apprentissage)
Le Rouge adapte son attaque : **un seul expéditeur par mule**, pas de transferts entre mules, **retraits répartis sur 3 agents voisins** (2 maximum par agent) et retrait de 85 % du solde seulement. Chaque mule a son propre téléphone et les 3 agents sont voisins (Masina, Kimbanseke, N'djili). **Mais tous les retraits ont lieu dans la même zone, dans la même fenêtre de 2 h, avec l'argent d'expéditeurs jamais vus.** La variante passe une fois, l'agent Bleu repère cette synchronisation et propose une règle, un humain l'active, et la variante rejouée est bloquée.

---

## 3. Architecture

```
┌──────────────────────────── FRONTEND (React + Vite) ─────────────────────────────┐
│ KPI : $ sauvés · délai de détection · comptes gelés · bouclier ON/OFF            │
│ 🔴 Panneau Rouge │  🕸 Graphe du réseau (react-flow)  │ 📱 Agent AG-007 │ 📱 Victime │
│                  │  Alertes + validation humaine      │                            │
│                  │  Chronologie · Règles proposées    │                            │
└──────────────────▲───────────────────────────── SSE /stream ─────────────────────┘
                   │ REST
┌──────────────────┴──────────────────── BACKEND (NestJS) ─────────────────────────┐
│ IllicoModule   : comptes, appareils, transferts, retraits chez agent              │
│ RiskModule     : métriques + règles (base + apprises) → score 0–100               │
│ GraphModule    : construction des groupes de comptes liés (union-find)            │
│ BlueModule     : agent LLM + outils + fallback déterministe                       │
│ GuardianModule : téléphone agent de terrain + téléphone victime                   │
│ RedModule      : scénario 3 phases + variante                                     │
│ EventsModule   : journal + SSE         MetricsModule : KPI                         │
└──────────────────┬────────────────────────────────────────────────────────────────┘
                   │ Prisma
               ┌───┴────┐
               │ SQLite │
               └────────┘
```

### Flux d'un retrait chez un agent
```
POST /illico/agents/:code/cashout
  → Transaction CASHOUT en PENDING
  → RiskEngine.evaluate()  (déterministe, < 50 ms)
      ├─ bouclier OFF      → COMPLETED
      ├─ score < 40        → COMPLETED
      ├─ 40 ≤ score < 70   → HELD + Gardien prévient l'agent de terrain (vérification d'identité)
      └─ score ≥ 70        → HELD + Alerte + Gardien (agent de terrain) + Agent Bleu (asynchrone)
  → Événements SSE → graphe, chronologie et téléphones se mettent à jour
```

> **Principe de fiabilité :** le blocage est **déterministe**. Le LLM explique, choisit les actions et propose des règles, mais **la démo marche sans lui**.

---

## 4. Stack et structure du dépôt

| Couche | Choix |
|---|---|
| Backend | NestJS + TypeScript |
| BDD | Prisma + SQLite |
| Temps réel | SSE |
| LLM | API avec appel d'outils (Claude, OpenAI…) |
| Frontend | React + Vite + Tailwind |
| Graphe | **@xyflow/react** (react-flow) |

```
mokengeli/
├── apps/
│   ├── api/
│   │   ├── prisma/ (schema.prisma, seed.ts)
│   │   └── src/ illico/ risk/ graph/ blue/ guardian/ red/ events/ metrics/ llm/
│   └── web/
│       └── src/
│           ├── components/ KpiBar, RedPanel, NetworkGraph, AlertCard,
│           │               RuleProposalCard, Timeline, PhoneSimulator
│           ├── hooks/useStream.ts
│           └── api.ts
├── packages/shared/ (types d'événements, enums)
└── .env.example
```

```env
DATABASE_URL="file:./dev.db"
LLM_PROVIDER=anthropic
LLM_API_KEY=xxx
LLM_MODEL=xxx
LLM_TIMEOUT_MS=8000
LLM_ENABLED=true
```

---

## 5. Étape 0 : préparation

> Seulement si le règlement l'autorise ; sinon, à faire en H0–H1.

- [ ] Dépôt GitHub, 5 membres invités, branche `main` protégée.
- [ ] Squelettes : `nest new api`, Vite React-TS, Tailwind, `npm i @xyflow/react`.
- [ ] Clé d'API LLM testée avec un appel d'outil minimal.
- [ ] Slides vides, logo MOKENGELI.
- [ ] Node 20+ sur chaque machine, 4G de secours, batterie externe.

---

## 6. Étape 1 : contrat commun (H0–H1)

### 6.1 Événements (`packages/shared/events.ts`)
```ts
export type Actor = 'RED' | 'SYSTEM' | 'BLUE' | 'GUARDIAN' | 'HUMAN';

export type EventType =
  | 'ACCOUNT_CREATED' | 'DEVICE_REBOUND' | 'TRANSFER_REQUESTED' | 'CASHOUT_REQUESTED'
  | 'RISK_EVALUATED' | 'TX_COMPLETED' | 'TX_HELD' | 'TX_BLOCKED'
  | 'CLUSTER_DETECTED' | 'ALERT_RAISED' | 'BLUE_DECISION'
  | 'ACTION_PENDING_APPROVAL' | 'ACTION_APPROVED' | 'ACTION_REJECTED'
  | 'CLUSTER_FROZEN' | 'AGENT_FLOAT_SUSPENDED'
  | 'GUARDIAN_NOTIFIED' | 'FIELD_AGENT_RESPONDED' | 'CUSTOMER_RESPONDED'
  | 'RULE_PROPOSED' | 'RULE_ACTIVATED'
  | 'SCENARIO_STARTED' | 'SCENARIO_PHASE' | 'SCENARIO_ENDED';

export interface MkEvent {
  id: string; type: EventType; actor: Actor;
  summary: string;                    // texte court (FR) pour la chronologie
  payload: Record<string, any>;
  scenarioRunId?: string; createdAt: string;
}

export interface RiskResult {
  score: number;
  reasons: { ruleId: string; label: string; weight: number }[];
  decision: 'ALLOW' | 'VERIFY' | 'HOLD';
}

export interface GraphNode { id: string; kind: 'VICTIM' | 'MULE' | 'LENT' | 'CUSTOMER' | 'DEVICE' | 'AGENT'; label: string; flagged: boolean; }
export interface GraphEdge { id: string; source: string; target: string; kind: 'TRANSFER' | 'USES_DEVICE' | 'CASHOUT'; amount?: number; }
```

### 6.2 Endpoints (figés)
| Méthode | Route | Rôle |
|---|---|---|
| POST | `/illico/accounts` | Crée un compte `{ name, phone, deviceId }` |
| POST | `/illico/device/rebind` | Re-lie un compte à un nouveau téléphone `{ customerId, deviceId }` après OTP + selfie ; **désactive l'ancien** (une seule session active par compte) |
| POST | `/illico/transfers` | `{ fromCustomerId, toPhone, amount }` |
| POST | `/illico/agents/:code/cashout` | `{ customerId, amount }` |
| GET | `/graph` | Nœuds et arêtes du réseau (comptes récents + victimes + agents) |
| GET | `/alerts` · POST `/alerts/:id/approve` · `/reject` | Validation humaine |
| POST | `/guardian/field-agent/respond` | `{ notificationId, answer: 'REFUSED' \| 'PAID_ANYWAY' }` |
| POST | `/guardian/customer/respond` | `{ notificationId, answer: 'SCAMMED' \| 'LEGIT' \| 'LENT' \| 'NOT_RECOGNIZED' }` |
| GET | `/rules` · POST `/rules/:id/activate` | Règles |
| POST | `/red/run` | `{ variant: 'BASE' \| 'EVASION', shield: boolean }` |
| GET | `/metrics` · `/stream` | KPI · flux SSE |
| POST | `/demo/reset` | Remet tout à zéro |

> 💡 M4 et M5 démarrent avec un **faux flux d'événements JSON** et un **faux `/graph`** pendant que le backend se construit.

---

## 7. Étape 2 : faux illicocash (backend)

### 7.1 Schéma Prisma
```prisma
generator client { provider = "prisma-client-js" }
datasource db { provider = "sqlite"; url = env("DATABASE_URL") }

model Customer {
  id         String   @id @default(cuid())
  name       String
  phone      String   @unique
  lang       String   @default("fr")       // fr | ln
  balance    Float    @default(0)
  avgInflow  Float    @default(50)        // reçu moyen sur 24 h (règle M8)
  role       String   @default("CUSTOMER") // CUSTOMER | VICTIM | MULE | LENT (vérité terrain, jamais lue par le moteur)
  status     String   @default("ACTIVE")   // ACTIVE | FROZEN
  createdAt  DateTime @default(now())
  devices    DeviceLink[]
}

model DeviceLink {
  id         String   @id @default(cuid())
  deviceId   String
  customerId String
  active     Boolean  @default(true)       // une seule liaison active par compte
  firstSeen  DateTime @default(now())
  customer   Customer @relation(fields: [customerId], references: [id])
  @@unique([deviceId, customerId])
}

model FieldAgent {
  id     String @id @default(cuid())
  code   String @unique     // AG-007
  name   String
  zone   String             // Masina
  float  Float
  status String @default("ACTIVE")   // ACTIVE | SUSPENDED
  risk   Int    @default(0)
}

model Transaction {
  id            String   @id @default(cuid())
  type          String   // TRANSFER | CASHOUT
  customerId    String   // émetteur
  toCustomerId  String?
  toPhone       String?
  agentCode     String?
  amount        Float
  status        String   // PENDING | HELD | COMPLETED | BLOCKED
  riskScore     Int      @default(0)
  reasons       String   @default("[]")
  isFraud       Boolean  @default(false)   // vérité terrain posée par le Rouge
  scenarioRunId String?
  createdAt     DateTime @default(now())
  resolvedAt    DateTime?
}

model Alert {
  id             String   @id @default(cuid())
  entityType     String   // TRANSACTION | CLUSTER | AGENT
  entityId       String
  clusterIds     String   @default("[]")  // comptes du groupe
  score          Int
  reasons        String
  explanation    String?
  status         String   @default("OPEN")
  createdAt      DateTime @default(now())
}

model PendingAction {
  id        String   @id @default(cuid())
  alertId   String
  name      String   // freeze_cluster | suspend_agent_float | activate_rule
  args      String   // JSON
  rationale String
  status    String   @default("PENDING")  // PENDING | APPROVED | REJECTED
  createdAt DateTime @default(now())
}

model Rule {
  id         String  @id         // M1..M7, L1..
  label      String
  definition String              // JSON (§8.2)
  weight     Int
  source     String  @default("BASE")   // BASE | LEARNED
  active     Boolean @default(true)
  backtest   String?             // JSON : { fraudCaught, falsePositiveRate }
}

model Notification {
  id        String   @id @default(cuid())
  target    String   // FIELD_AGENT | CUSTOMER
  targetId  String
  message   String
  txId      String?
  answer    String?
  createdAt DateTime @default(now())
}

model Event {
  id            String   @id @default(cuid())
  type          String
  actor         String
  summary       String
  payload       String
  scenarioRunId String?
  createdAt     DateTime @default(now())
}
```

### 7.2 Données de test (`seed.ts`)
- 15 clients normaux, chacun lié à **son propre** appareil, comptes créés il y a 30 à 400 jours, avec un historique de petits transferts et retraits chez AG-001 à AG-003.
- 3 victimes (comptes anciens, solde 400 à 800 $, langue `ln` pour au moins une).
- 2 futurs comptes « prêtés » : **Jonathan B.** (client depuis 2 ans, reçu moyen 40 $/jour, appareil `dev-jonathan`) et **Sarah L.** (8 mois, 30 $/jour, `dev-sarah`). Au départ, ce sont des clients normaux.
- 6 agents de terrain : AG-001 Limete, AG-002 Gombe, AG-003 Matete, **AG-007 Masina**, AG-008 Kimbanseke, AG-009 N'djili (zone `TSHANGU` pour les 3 derniers).
- Règles de base **M3 à M8** (§8.1).
- **Astuce temps :** pour simuler « comptes ouverts en 2 jours », l'agent Rouge renseigne `createdAt` dans le passé (ex. il y a 40 h, 30 h, 20 h…) plutôt que d'attendre.

### 7.3 Journal + SSE
```ts
@Injectable()
export class EventsService {
  private stream$ = new Subject<MkEvent>();
  constructor(private prisma: PrismaService) {}
  async emit(e: Omit<MkEvent, 'id' | 'createdAt'>) {
    const saved = await this.prisma.event.create({ data: { ...e, payload: JSON.stringify(e.payload) } });
    this.stream$.next({ ...e, id: saved.id, createdAt: saved.createdAt.toISOString() });
  }
  asObservable() { return this.stream$.asObservable(); }
}

@Controller()
export class EventsController {
  constructor(private events: EventsService) {}
  @Sse('stream')
  stream(): Observable<MessageEvent> {
    return this.events.asObservable().pipe(map((e) => ({ data: e }) as MessageEvent));
  }
}
```

### 7.4 Retrait chez un agent (le cœur)
```ts
async cashout(code: string, dto: CashoutDto, ctx: RunCtx) {
  const tx = await this.prisma.transaction.create({ data: {
    type: 'CASHOUT', customerId: dto.customerId, agentCode: code, amount: dto.amount,
    status: 'PENDING', isFraud: !!ctx.isFraud, scenarioRunId: ctx.runId } });
  await this.events.emit({ type: 'CASHOUT_REQUESTED', actor: ctx.isFraud ? 'RED' : 'SYSTEM',
    summary: `Retrait de ${dto.amount} $ chez ${code}`, payload: { txId: tx.id, code } });

  if (!this.shield.enabled) return this.complete(tx.id);

  const risk = await this.risk.evaluate({ kind: 'CASHOUT', txId: tx.id });
  await this.saveRisk(tx.id, risk);
  await this.agents.updateRisk(code);                 // règle M6 côté agent

  if (risk.decision === 'ALLOW') return this.complete(tx.id);
  await this.hold(tx.id);
  await this.guardian.warnFieldAgent(code, tx.id, risk);   // le téléphone d'AG-007 vibre
  if (risk.decision === 'HOLD') {
    const alert = await this.alerts.raise('TRANSACTION', tx.id, risk);
    this.blue.handle(alert.id).catch(() => this.blue.fallback(alert.id));
  }
  return { status: 'HELD', txId: tx.id };
}
```
Dans le prototype, **seuls les retraits sont évalués** : c'est le point de sortie du cash, donc le meilleur endroit pour démasquer le réseau. Les transferts sont enregistrés et alimentent le graphe.

### 7.5 Bouclier ON/OFF
Variable en mémoire `shield.enabled`, pilotée par `POST /red/run { shield }` et par un interrupteur sur le dashboard.

---

## 8. Étape 3 : moteur de risque et graphe

### 8.1 Règles de base
| ID | Règle | Poids | Métrique |
|---|---|---|---|
| M3 | Compte de moins de 7 jours | +10 | `account_age_hours < 168` |
| M4 | Compte « de passage » : ≥ 90 % de l'argent reçu en 24 h ressort | +25 | `passthrough_ratio_24h >= 0.9` |
| M5 | Au moins 3 expéditeurs différents en 24 h | +15 | `distinct_senders_24h >= 3` |
| M6 | **(Agent)** au moins 3 comptes de moins de 7 jours retirent chez lui en 60 min | risque agent +40 | `agent_recent_accounts_60min >= 3` |
| M7 | Le compte fait partie d'un groupe lié d'au moins 4 comptes | +30 | `cluster_size >= 4` |
| M8 | **Compte ancien qui change brutalement** : compte de plus de 30 jours qui reçoit en 24 h au moins 5 × sa moyenne | +20 | `inflow_ratio_avg_24h >= 5` quand `account_age_hours >= 720` |
| M9 | Compte ancien **re-lié à un nouveau téléphone** il y a moins de 48 h | +15 | `rebind_age_hours < 48` quand `account_age_hours >= 720` |

> **La règle des retraits synchronisés n'est volontairement PAS une règle de base** : c'est celle que l'agent Bleu va « découvrir » dans la boucle d'apprentissage. Pas de règle « téléphone partagé » : la session illicocash étant liée à un seul téléphone, les fraudeurs utilisent un téléphone par compte.

Score = somme plafonnée à 100. **< 40 → ALLOW · 40–69 → VERIFY · ≥ 70 → HOLD.**

**Vérification des seuils :**
- Scénario de base, 1er retrait (Mule 1 : 3 victimes lui ont envoyé 700 $, elle en a renvoyé 200 à Mule 4 et retire les 500 restants) : M3 10 + M4 25 + M5 15 + M7 30 = **80 → HOLD** ✅
- Compte prêté (Jonathan, client depuis 2 ans : reçoit 350 $ contre 40 $ d'habitude, en renvoie 50 et retire 300) : M3 ne se déclenche pas, mais M4 25 + M7 30 + M8 20 = **75 → HOLD** ✅ → un compte ancien ne passe pas inaperçu, même sans aucun signal de téléphone
- Compte remis (Sarah, re-liée au téléphone du fraudeur) : M4 25 + M7 30 + M8 20 + M9 15 = **90 → HOLD** ✅
- Variante, chaque retrait : M3 10 seulement (1 expéditeur, 85 % retiré, pas de transferts entre mules → groupe de taille 1) = **10 → ALLOW** ✅ (elle passe)
- Variante + règle apprise L1 (+60) = **70 → HOLD** ✅ (elle est bloquée)
- Clients normaux : comptes anciens, 1 appareil, pas de transferts entre comptes récents → **0 à 10 → ALLOW** ✅

> Les IDs vont de M3 à M9 (M1 et M2 supprimées) pour ne pas renuméroter le code.

### 8.2 Format d'une règle
```json
{ "metric": "distinct_senders_24h", "op": ">=", "value": 3, "when": [] }
```
**Métriques disponibles** (liste fermée) :
`rebind_age_hours` (heures depuis la dernière re-liaison du compte à un téléphone), `account_age_hours`, `passthrough_ratio_24h`, `distinct_senders_24h`, `inflow_ratio_avg_24h`, `cluster_size`, `sync_cashout_accounts_2h` (nombre de comptes récents, prêtés ou re-liés, alimentés par des expéditeurs jamais vus, qui retirent dans la même zone en moins de 2 h), `amount`.

### 8.3 Groupes de comptes liés (`graph.service.ts`) — union-find
Deux comptes sont liés si :
- **l'un a envoyé de l'argent à l'autre** et les deux ont moins de 7 jours ;
- *(après apprentissage)* ils retirent **dans la même zone et la même fenêtre de 2 h**, avec de l'argent venu d'expéditeurs jamais vus.

```ts
buildClusters(accounts: Acc[], links: [string, string][]): Map<string, string[]> {
  const parent = new Map(accounts.map((a) => [a.id, a.id]));
  const find = (x: string): string => (parent.get(x) === x ? x : (parent.set(x, find(parent.get(x)!)), parent.get(x)!));
  for (const [a, b] of links) parent.set(find(a), find(b));
  const groups = new Map<string, string[]>();
  for (const a of accounts) {
    const r = find(a.id);
    groups.set(r, [...(groups.get(r) ?? []), a.id]);
  }
  return groups;
}
```
Le paramètre `linkOnSyncCashout` est activé automatiquement quand la règle apprise L1 est active : le graphe « apprend » aussi.

### 8.4 `GET /graph`
Renvoie les comptes de moins de 7 jours, les victimes qui leur ont envoyé de l'argent, les téléphones re-liés et les agents où ils ont retiré. `flagged: true` pour tout nœud d'un groupe en alerte.

### 8.5 Évaluation
```ts
async evaluate(input: RiskInput): Promise<RiskResult> {
  const f = await this.features.compute(input);
  const rules = await this.prisma.rule.findMany({ where: { active: true, NOT: { id: 'M6' } } });
  const reasons = rules.filter((r) => this.matches(JSON.parse(r.definition), f))
                       .map((r) => ({ ruleId: r.id, label: r.label, weight: r.weight }));
  const score = Math.min(100, reasons.reduce((s, r) => s + r.weight, 0));
  return { score, reasons, decision: score >= 70 ? 'HOLD' : score >= 40 ? 'VERIFY' : 'ALLOW' };
}
```

---

## 9. Étape 4 : agent Bleu (défense)

### 9.1 Outils
| Outil | Effet | Validation humaine |
|---|---|---|
| `get_alert_context(alertId)` | Transaction, score, raisons | Non |
| `get_cluster(customerId)` | Comptes liés, liens (transferts, re-liaisons, retraits synchronisés), montants, victimes en amont | Non |
| `get_field_agent(code)` | Retraits récents, comptes concernés, score de l'agent | Non |
| `hold_transactions(txIds, reason)` | Met en attente tous les retraits en cours du groupe | Non |
| `warn_field_agent(code, message)` | Message sur le téléphone de l'agent de terrain | Non |
| `notify_victims(customerIds, message)` | Prévient les victimes en amont | Non |
| `ask_account_holders(customerIds)` | Demande aux titulaires des comptes anciens du groupe s'ils ont prêté leur compte | Non |
| `freeze_cluster(customerIds, reason)` | Gèle tous les comptes du groupe | **Oui** |
| `suspend_agent_float(code, reason)` | Suspend le float de l'agent | **Oui** |
| `propose_rule(definition, weight, label, rationale)` | Propose une règle | **Oui** |

Une action « Oui » crée un `PendingAction` et un événement `ACTION_PENDING_APPROVAL` ; le dashboard affiche un bouton **Valider / Refuser**.

### 9.2 Prompt système
```text
Tu es l'agent Bleu de MOKENGELI, analyste antifraude d'illicocash (portefeuille mobile de Rawbank, RDC).
Environnement de SIMULATION. Ta spécialité : les réseaux de mules, c'est-à-dire des comptes récents, souvent ouverts en série
depuis le même téléphone, qui reçoivent l'argent de victimes d'arnaques (faux gains, faux agents Rawbank),
se le renvoient entre eux, puis le retirent en cash chez des agents de terrain.
Certains comptes du réseau sont anciens : ce sont des comptes « prêtés » au fraudeur par leurs titulaires.
Ne les considère pas comme fiables parce qu'ils sont anciens, mais ne présume pas non plus que leur
titulaire est complice : il peut avoir été manipulé ou piraté. Demande-lui (ask_account_holders).
Sur illicocash, une session est liée à un seul téléphone : une re-liaison récente d'un compte ancien est un signal fort.

Pour chaque alerte :
1. Récupère le contexte : alerte, groupe de comptes liés, agent de terrain.
2. Agis d'abord avec des mesures réversibles : mettre en attente les retraits du groupe, prévenir
   l'agent de terrain, prévenir les victimes.
3. Propose ensuite freeze_cluster et, si au moins 3 comptes du groupe ont retiré chez le même agent,
   suspend_agent_float. Ces actions attendent une validation humaine : propose-les, n'insiste pas.
4. Ne conclus jamais qu'un agent de terrain est complice : signale seulement les faits.
5. Termine par une explication de 3 phrases maximum, en français simple, pour un analyste de Rawbank :
   combien de comptes, quels liens, combien d'argent en jeu.
N'invente aucune donnée : utilise uniquement les résultats des outils.
```

### 9.3 Boucle d'appel d'outils
```ts
async handle(alertId: string) {
  if (!this.llmEnabled()) return this.fallback(alertId);
  const messages: any[] = [{ role: 'user', content: `Nouvelle alerte ${alertId}. Analyse et agis.` }];
  for (let step = 0; step < 8; step++) {
    const res = await withTimeout(this.llm.messages.create({
      model: process.env.LLM_MODEL!, max_tokens: 900, system: BLUE_PROMPT, tools: BLUE_TOOLS, messages,
    }), +process.env.LLM_TIMEOUT_MS!);
    messages.push({ role: 'assistant', content: res.content });
    if (res.stop_reason !== 'tool_use') {
      const text = res.content.find((c: any) => c.type === 'text')?.text ?? '';
      await this.alerts.setExplanation(alertId, text);
      await this.events.emit({ type: 'BLUE_DECISION', actor: 'BLUE', summary: text, payload: { alertId } });
      return;
    }
    const results = [];
    for (const call of res.content.filter((c: any) => c.type === 'tool_use')) {
      const output = await this.tools.run(call.name, call.input);   // exécute ou crée un PendingAction + émet un événement
      results.push({ type: 'tool_result', tool_use_id: call.id, content: JSON.stringify(output) });
    }
    messages.push({ role: 'user', content: results });
  }
}
```

### 9.4 Fallback déterministe (obligatoire)
```ts
async fallback(alertId: string) {
  const alert = await this.alerts.get(alertId);
  const tx = await this.tx.get(alert.entityId);
  const cluster = await this.graph.clusterOf(tx.customerId);
  await this.tools.run('hold_transactions', { txIds: await this.tx.pendingOf(cluster), reason: 'Réseau de mules' });
  await this.tools.run('warn_field_agent', { code: tx.agentCode, message: TEMPLATES.fieldAgent(tx) });
  await this.tools.run('notify_victims', { customerIds: await this.graph.upstreamVictims(cluster), message: TEMPLATES.victim });
  await this.tools.run('ask_account_holders', { customerIds: await this.graph.oldAccountsIn(cluster) });
  await this.tools.run('freeze_cluster', { customerIds: cluster, reason: `${cluster.length} comptes liés` });
  if ((await this.agents.recentClusterCashouts(tx.agentCode, cluster)) >= 3)
    await this.tools.run('suspend_agent_float', { code: tx.agentCode, reason: 'Retraits groupés de comptes liés' });
  await this.alerts.setExplanation(alertId, TEMPLATES.explanation(cluster, tx));
}
```

---

## 10. Étape 5 : agent Gardien (protection)

### 10.1 Téléphone de l'agent de terrain (AG-007)
- **Message :** « ⚠️ MOKENGELI : retrait de {montant} $ pour {nom} SUSPENDU. Ne remettez pas l'argent. Demandez une pièce d'identité et contactez le support. »
- **Boutons :** « J'ai refusé le retrait » / « J'ai déjà payé ».
- **Logique :**
  - `REFUSED` → l'agent coopère, son score n'augmente pas, événement positif.
  - `PAID_ANYWAY` (après l'alerte) → **+30 au score de l'agent**, nouvelle alerte de type AGENT. Ça permet de distinguer un agent **piégé** d'un agent **complice**, sans l'accuser automatiquement.

### 10.2 Téléphone d'une victime
- **Message (FR) :** « MOKENGELI illicocash : le numéro {numéro} à qui vous avez envoyé {montant} $ est signalé comme frauduleux. Avez-vous été contacté par quelqu'un qui vous promettait un gain ou se présentait comme agent Rawbank ? »
- **Boutons :** « Oui, on m'a arnaqué » / « Non, c'est une opération normale ».
- `SCAMMED` → le dossier est enrichi (preuve pour l'équipe fraude), le montant est marqué « récupérable » si les fonds sont encore gelés sur les comptes mules.
- **Version lingala :** générée par le LLM ou rédigée à l'avance, **validée par un membre qui parle lingala**.

### 10.3 Titulaire d'un compte prêté (Jonathan, Sarah)
- **Jonathan** (il a gardé son téléphone) → notification dans l'app : « MOKENGELI illicocash : votre compte a reçu 350 $ de plusieurs inconnus et l'argent est ressorti aussitôt. Il est suspendu par précaution. Avez-vous fait ces opérations pour quelqu'un d'autre ? » Boutons : « Oui, quelqu'un me l'a demandé » / « Non ».
- **Sarah** (compte re-lié au téléphone du fraudeur) → **jamais de notification dans l'app : elle arriverait sur le téléphone du fraudeur.** Le Gardien passe par un SMS sur son numéro ou un rappel du centre d'appels : « Votre compte illicocash a été lié à un nouveau téléphone le {date}. Était-ce vous ? » Boutons : « Oui, j'ai confié mon compte à quelqu'un » / « Non, je ne reconnais pas ce téléphone ».
- `LENT` → le compte reste gelé ; le titulaire reçoit un message de prévention (il reste responsable des opérations faites avec son compte, et l'argent reçu vient de victimes d'arnaques) ; son témoignage (qui l'a contacté, comment, contre quelle commission) est joint au dossier de l'équipe fraude.
- `NOT_RECOGNIZED` → le cas est requalifié en **piratage de compte** : le titulaire est traité comme une victime et orienté vers une agence pour sécuriser son accès.
- **Intérêt :** on distingue **la mule volontaire, la mule naïve et la victime de piratage**, ce qu'un simple blocage ne permet pas.

### 10.4 Règles de rédaction (prompt du Gardien)
3 lignes maximum, pas de lien cliquable, ne jamais demander de code ou de mot de passe, langue du destinataire.

---

## 11. Étape 6 : agent Rouge (attaque)

### 11.1 Scénario de base (`red/scenarios.ts`)
```ts
export async function muleNetworkBase(api: IllicoApi, run: RunCtx) {
  await run.phase('Phase 1 — Recrutement : 3 comptes créés en 2 jours + 2 comptes prêtés');
  const mules = [];
  const created = [
    { device: 'dev-mule-01', hoursAgo: 40 },   // jour 1 (un téléphone par compte : session liée)
    { device: 'dev-mule-02', hoursAgo: 28 },   // jour 2
    { device: 'dev-mule-03', hoursAgo: 16 },   // jour 2
  ];
  for (const [i, s] of created.entries())
    mules.push(await run.step(`Ouverture du compte Mule ${i + 1}`, () =>
      api.createAccount({ name: `Mule ${i + 1}`, phone: `+24389100000${i}`,
                          deviceId: s.device, backdateHours: s.hoursAgo, role: 'MULE' })));
  // Mule 4 = Jonathan : il garde son téléphone et exécute lui-même les instructions du fraudeur (aucun changement de téléphone)
  mules.push(await run.step('Jonathan accepte de prêter son compte (il opérera lui-même)', () =>
    api.markRole({ customerId: 'cust-jonathan', role: 'LENT' })));     // vérité terrain uniquement, invisible pour le moteur
  // Mule 5 = Sarah : elle re-lie son compte au téléphone du fraudeur en lui donnant l'OTP
  mules.push(await run.step('Sarah re-lie son compte au téléphone du fraudeur (dev-mule-04)', () =>
    api.rebind({ customerId: 'cust-sarah', deviceId: 'dev-mule-04', backdateHours: 20, markRole: 'LENT' })));

  await run.phase('Phase 2 — Les victimes arnaquées envoient l\'argent');
  const sends = [
    ['victim-papy', 0, 300], ['victim-grace', 0, 250], ['victim-heritier', 0, 150],   // Mule 1 : 3 expéditeurs, 700 $
    ['victim-papy', 1, 250], ['victim-heritier', 1, 150],                             // Mule 2 : 400 $
    ['victim-grace', 2, 200],                                                         // Mule 3 : 200 $
  ] as const;                                                                         // total : 1 300 $
  for (const [from, m, amount] of sends)
    await run.step(`Victime → Mule ${m + 1} : ${amount} $`, () => api.transfer({ from, toPhone: mules[m].phone, amount }));

  await run.phase('Phase 2 bis — Empilement entre mules');
  const layering = [[0, 3, 200], [1, 3, 150], [2, 4, 100], [3, 4, 50]] as const;    // relie les 5 mules en un seul groupe
  for (const [a, b, amount] of layering)
    await run.step(`Mule ${a + 1} → Mule ${b + 1} : ${amount} $`, () => api.transfer({ from: mules[a].id, toPhone: mules[b].phone, amount }));

  await run.phase('Phase 3 — Retraits chez AG-007 (Masina)');
  for (const m of mules)   // Mule 1 en premier : 500 $, puis 250, 100, 300, 150 → 1 300 $
    await run.step(`${m.name} retire son solde chez AG-007`, () =>
      api.cashout('AG-007', { customerId: m.id, amount: m.balance }));
}
```
- `run.step()` attend **1,5 s** entre deux étapes, marque les transactions `isFraud: true` et émet un événement par étape (le graphe se construit sous les yeux du jury).
- **Mule 1 retire en premier** : c'est elle qui cumule tous les signaux (3 expéditeurs, compte de passage, groupe de 5). Si vous changez les montants, vérifiez que son score reste ≥ 70.

### 11.2 Variante d'évasion (`EVASION`)
```ts
// nouvelles mules, 1 victime par mule, pas d'empilement,
// un téléphone par mule, retraits répartis sur AG-007 Masina, AG-008 Kimbanseke, AG-009 N'djili
// (2 max par agent), 85 % du solde, MAIS tous dans la même zone et la même fenêtre de 2 h.
```
**Version LLM (optionnelle) :** le Rouge reçoit les règles actives et propose en JSON `{ agents: string[], withdrawRatio: number, senderPerMule: number }`. On valide le JSON (agents existants, ratio entre 0,5 et 0,9) avant de l'exécuter. **La version codée en dur est le plan par défaut.**

---

## 12. Étape 7 : boucle d'apprentissage

1. Après la variante, le `RedModule` compare la vérité terrain (`isFraud`) avec les transactions `COMPLETED` et émet « X $ sont passés ».
2. L'agent Bleu reçoit l'incident : transactions passées, métriques calculées et **liste des métriques disponibles**.
3. Il appelle `propose_rule`, par exemple :
   ```json
   {
     "label": "Retraits synchronisés dans une même zone avec l'argent d'expéditeurs jamais vus",
     "metric": "sync_cashout_accounts_2h", "op": ">=", "value": 3,
     "when": [],
     "weight": 60
   }
   ```
   *(Pour simplifier l'implémentation, `when` peut référencer une métrique avec son seuil sous forme de chaîne analysée.)*
4. **Backtest automatique** avant affichage : la règle doit attraper la fraude passée **et** se déclencher sur moins de 5 % des opérations des clients normaux. Le résultat s'affiche sur la carte (« attrape 6/6 fraudes, 0 % de faux positifs »).
5. Un humain clique **Activer** → la règle devient `L1` (`LEARNED`) et le graphe relie désormais les comptes qui retirent de façon synchronisée.
6. On rejoue `EVASION` → **bloquée**, le graphe relie les mules de la variante entre elles.

**Fallback :** si le LLM ne répond pas, la règle ci-dessus est proposée telle quelle.

---

## 13. Étape 8 : frontend

### 13.1 Disposition (projecteur 1920×1080)
```
┌──────────────────────────────────────────────────────────────────────────────┐
│ 🛡 MOKENGELI · SIMULATION  [Bouclier ● ON] [LLM ● ON]  $ sauvés 1 300 · Délai 1,8 s · Comptes gelés 6 │
├───────────┬──────────────────────────────────────────┬───────────────────────┤
│ 🔴 Rouge  │        🕸 GRAPHE DU RÉSEAU (react-flow)    │ 📱 AG-007   📱 Victime │
│ ▶ Base    │  Victimes ──► Mules ──► Agents            │                       │
│ ▶ Évasion │       (appareils au-dessus)               │                       │
│ ⟲ Reset   ├──────────────────────────────────────────┤                       │
│           │ Alertes · [Valider] [Refuser] · Règles    │                       │
│           │ Chronologie (repliable)                   │                       │
└───────────┴──────────────────────────────────────────┴───────────────────────┘
```

### 13.2 Graphe (`NetworkGraph.tsx`)
- **Disposition en colonnes** (pas besoin d'algorithme de placement) : victimes à gauche, mules au centre, agents de terrain à droite, appareils en haut.
- **Couleurs :** victime gris, mule créée orange, **compte prêté jaune**, client normal blanc, appareil 📱, agent 🏪. Tout nœud `flagged` passe en **rouge avec un halo** ; les arêtes de retrait bloqué sont en pointillés.
- **Animation :** à chaque événement SSE, rafraîchir `/graph` (ou ajouter le nœud localement) → le réseau se dessine pendant l'attaque.
```tsx
const COL_X = { VICTIM: 0, MULE: 350, LENT: 350, CUSTOMER: 350, AGENT: 700, DEVICE: 350 };
const nodes = data.nodes.map((n, i) => ({
  id: n.id,
  position: { x: COL_X[n.kind], y: n.kind === 'DEVICE' ? -120 : rowIndex(n) * 90 },
  data: { label: `${ICON[n.kind]} ${n.label}` },
  style: { border: n.flagged ? '2px solid #dc2626' : '1px solid #d4d4d4',
           boxShadow: n.flagged ? '0 0 12px #dc2626' : 'none', background: BG[n.kind] },
}));
const edges = data.edges.map((e) => ({ id: e.id, source: e.source, target: e.target,
  label: e.amount ? `${e.amount} $` : undefined, animated: e.kind === 'TRANSFER',
  style: { strokeDasharray: e.kind === 'CASHOUT' && blocked(e) ? '6 4' : undefined } }));
return <ReactFlow nodes={nodes} edges={edges} fitView />;
```

### 13.3 Flux SSE
```ts
export function useStream() {
  const [events, setEvents] = useState<MkEvent[]>([]);
  useEffect(() => {
    const es = new EventSource(`${API_URL}/stream`);
    es.onmessage = (m) => setEvents((prev) => [JSON.parse(m.data), ...prev].slice(0, 200));
    es.onerror = () => { es.close(); setTimeout(() => location.reload(), 2000); };
    return () => es.close();
  }, []);
  return events;
}
```

### 13.4 Téléphone simulé (`PhoneSimulator.tsx`)
```tsx
export function PhoneSimulator({ title, messages, onAnswer }: Props) {
  return (
    <div className="w-[260px] h-[520px] rounded-[38px] border-[10px] border-neutral-900 bg-white shadow-xl overflow-hidden flex flex-col">
      <div className="h-5 w-24 mx-auto bg-neutral-900 rounded-b-xl" />
      <div className="px-4 py-2 text-xs text-neutral-500 flex justify-between"><span>{title}</span><span>📶 🔋</span></div>
      <div className="flex-1 p-3 space-y-2 overflow-y-auto bg-neutral-50">
        {messages.map((m) => (
          <div key={m.id} className="rounded-xl p-3 text-sm shadow bg-white">
            <p className="font-semibold">{m.title}</p><p>{m.body}</p>
            {m.choices && !m.answered && (
              <div className="mt-2 flex flex-col gap-1">
                {m.choices.map((c) => (
                  <button key={c.value} className={`rounded-lg py-1 text-white ${c.tone === 'good' ? 'bg-green-600' : 'bg-red-600'}`}
                          onClick={() => onAnswer(m.id, c.value)}>{c.label}</button>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
```
- **📱 AG-007 Masina** (« Terminal agent illicocash ») : alerte avec « J'ai refusé le retrait » / « J'ai déjà payé ».
- **📱 2e téléphone à deux onglets** : « Papy M. (victime) », avec « Oui, on m'a arnaqué » / « Non », et « Jonathan B. (compte prêté) », avec « Oui, quelqu'un me l'a demandé » / « Non, je ne reconnais pas ce téléphone ». Deux messages sans ajouter un 3e écran.

### 13.5 Cartes d'action
- **AlertCard :** score, raisons (badges M4, M8…), explication de l'agent Bleu, liste des `PendingAction` avec **Valider / Refuser**.
- **RuleProposalCard :** libellé, définition lisible, résultat du backtest, bouton **Activer**.

---

## 14. Répartition des tâches (5 membres)

| Membre | Rôle | Responsabilités | Livrable à H5 | Livrable final |
|---|---|---|---|---|
| **M1** | **Lead technique / Backend illicocash** | Monorepo, Prisma, seed, comptes, transferts, retraits, `DeviceLink`, bouclier, SSE, `/demo/reset`, merges | Scénario de base complet de bout en bout (sans LLM) | API stable, reset testé 5 fois |
| **M2** | **Moteur de risque + graphe** | Métriques, règles M3–M8, union-find, `GET /graph`, score agent (M6), backtest des règles, KPI | Score correct sur le 1er retrait, `/graph` réel | Boucle d'apprentissage + graphe qui apprend (lien par retraits synchronisés) |
| **M3** | **Ingénieur IA** | Client LLM + timeout, agent Bleu (outils, prompt, `PendingAction`, fallback), messages du Gardien FR/LN, variante Rouge en JSON | Agent Bleu qui explique une alerte réelle | 3 agents + fallbacks + interrupteur LLM |
| **M4** | **Frontend dashboard + graphe** | Vite/Tailwind, `useStream`, **NetworkGraph**, AlertCard, RuleProposalCard, KpiBar, RedPanel | Graphe alimenté par un faux `/graph` | Dashboard lisible au projecteur, graphe animé |
| **M5** | **Téléphones + produit / pitch** | PhoneSimulator ×2 (AG-007, victime), réponses branchées, textes lingala, slides, script, **vidéo de secours**, chronomètre | Téléphones sur faux flux | Pitch répété 3 fois + vidéo |

**Points de synchronisation (10 min) :** H1, H4, H5, H8, H9, H10.
**Conventions :** une branche par membre, merge sur `main` uniquement par M1 aux points de synchro, `packages/shared` modifié seulement après accord de tous.

---

## 15. Planning de la journée

| Créneau | M1 Backend | M2 Risque + graphe | M3 IA | M4 Front | M5 Téléphones / Pitch |
|---|---|---|---|---|---|
| **H0–H1** | 👥 **Tous :** lire le guide, figer les événements, endpoints, règles et seuils | | | | |
| **H1–H2** | Monorepo, Prisma, migrations | Métriques, squelette `evaluate` | Client LLM + test d'outil | Vite, layout, faux flux | Maquette des 2 téléphones |
| **H2–H4** | Comptes, `DeviceLink`, transferts, retraits, seed, SSE | Règles M3–M8, union-find, `/graph` | Outils de contexte de l'agent Bleu + prompt | **NetworkGraph** sur faux `/graph`, KpiBar | PhoneSimulator sur faux flux, slides |
| **H4–H5** | 🔗 **Intégration n°1 :** scénario de base de bout en bout, bouclier OFF et ON, **sans LLM** | | | | |
| **H5–H7** | Alertes, `PendingAction`, validation, gel, suspension | Score agent M6, KPI, backtest | Actions + fallback de l'agent Bleu, messages Gardien | AlertCard + Valider/Refuser, graphe réel | Réponses AG-007 et victime branchées, lingala |
| **H7–H8** | `/red/run` (BASE, EVASION) | Liens « retraits synchronisés » quand L1 est active | `propose_rule`, variante JSON | RuleProposalCard, RedPanel | Script de démo, slides 80 % |
| **H8–H9** | 🔗 **Intégration n°2 :** variante → règle → rejeu bloqué ; **réglage des seuils** en rejouant tout | | | | |
| **H9–H10** | Reset testé 5 fois | Vérification des faux positifs | Interrupteur LLM, timeouts | Animations, lisibilité | Répétition n°1 chronométrée |
| **H10–H11** | 🧊 **Gel du code.** Corrections seulement. **Vidéo de secours**. Répétitions n°2 et n°3 | | | | |
| **H11–H12** | Marge, puis **pitch** | | | | |

**Règle d'or :** à H5, la démo de base fonctionne de bout en bout.
**À couper en cas de retard (dans l'ordre) :** variante générée par LLM (garder la version codée) → téléphone de la victime → messages lingala générés (garder le gabarit) → chronologie.
**À ne jamais couper :** graphe animé, bouclier OFF/ON, téléphone d'AG-007, boucle « règle apprise → attaque bloquée ».

---

## 16. Script de démo et pitch

### Pitch de 3 minutes
| Temps | Contenu | Qui | Écran |
|---|---|---|---|
| 0:00–0:25 | **Le problème :** « Une arnaque ne rapporte rien tant que l'argent n'est pas sorti en cash. Pour ça, les fraudeurs utilisent des comptes de mules et les agents de terrain. Chaque retrait paraît normal ; c'est le réseau qui est anormal. » | M5 | Slide |
| 0:25–0:55 | **Bouclier OFF :** le réseau se dessine (victimes → mules → AG-007), 1 300 $ sortent en cash | M1 | Graphe |
| 0:55–1:50 | **Reset, bouclier ON :** au 1er retrait, le réseau entier passe au rouge, l'agent Bleu explique (« 5 comptes : 3 créés en 2 jours et 2 comptes anciens prêtés, qui se renvoient l'argent de 3 victimes, 1 300 $ en jeu »), le **téléphone d'AG-007** affiche « Ne remettez pas l'argent », un humain valide le gel et la suspension, la victime est prévenue | M3 + M4 | Graphe + téléphones |
| 1:50–2:40 | **La boucle :** les fraudeurs s'adaptent (plus de transferts entre mules, une victime par mule, 3 agents voisins) → ça passe. L'agent Bleu remarque que les retraits sont synchronisés dans la même zone, propose une règle testée sur l'historique, un humain l'active → rejeu bloqué | M2 | Graphe + carte règle |
| 2:40–3:00 | **Impact :** « Moins de cash volé qui sort, des agents de terrain protégés, plus de confiance dans illicocash, et un humain garde toujours la décision. » | M5 | KPI |

### Questions probables du jury
- **« Et si l'agent de terrain est innocent ? »** → On ne l'accuse jamais automatiquement : on le prévient d'abord. Son score n'augmente que s'il paie **après** l'alerte, et la suspension exige un humain.
- **« Les comptes prêtés sont anciens, comment les repérez-vous ? »** → Par leur changement brutal de comportement (reçu 5 à 9 fois supérieur à l'habitude, argent qui ressort aussitôt), par leurs liens avec les comptes récents du réseau, et, si le compte a été re-lié au téléphone du fraudeur, par cette re-liaison récente : la session illicocash étant liée à un seul téléphone, le changement laisse une trace. Ensuite, le Gardien demande au titulaire ce qui s'est passé.
- **« Et si le LLM se trompe ? »** → Le blocage est déterministe, les actions lourdes sont validées par un humain, et toute nouvelle règle est testée sur l'historique avant activation.
- **« Les faux positifs ? »** → Le backtest affiche le taux de déclenchement sur les clients normaux ; les clients anciens avec un seul appareil ne sont jamais touchés dans la démo.
- **« Comment l'intégrer chez Rawbank ? »** → Brancher MOKENGELI sur le flux de transactions existant, d'abord en **mode observation** (alertes sans blocage), puis activer les actions progressivement.
- **« Le coût du LLM ? »** → Il n'est appelé que sur les alertes, pas sur chaque opération.

---

## 17. Plan B, tests et checklists

### Risques et parades
| Risque | Parade |
|---|---|
| Panne d'internet ou du LLM | Interrupteur LLM → fallbacks déterministes ; 4G de secours |
| Plantage en direct | `/demo/reset` testé + **vidéo de secours** prête |
| Graphe illisible | Disposition en colonnes, 25 nœuds maximum à l'écran, zoom testé |
| Seuils mal réglés | Session de réglage à H8, poids dans un fichier de config |
| Conflits Git | Merges uniquement par M1 aux points de synchro |

### Tests minimaux
- [ ] Base, bouclier OFF → les 5 retraits passent, graphe complet.
- [ ] Base, bouclier ON → 1er retrait en HOLD, groupe de 5 comptes en rouge, téléphone d'AG-007 alerté, 2 actions en attente de validation.
- [ ] Validation → 5 comptes FROZEN, AG-007 SUSPENDED, retraits suivants refusés, KPI à jour.
- [ ] « J'ai déjà payé » sur le téléphone d'AG-007 → score de l'agent +30, nouvelle alerte.
- [ ] Compte prêté (Jonathan) → score ≥ 70 sans la règle « compte récent » ; « Oui, quelqu'un me l'a demandé » → témoignage au dossier, compte toujours gelé ; « Non » → requalifié en piratage. Sarah : contactée par SMS ou centre d'appels, jamais dans l'app.
- [ ] Évasion → passe au 1er essai ; règle proposée avec backtest ; activée ; bloquée au 2e essai.
- [ ] LLM coupé → tout fonctionne.
- [ ] 15 clients normaux → aucun bloqué.
- [ ] `/demo/reset` → retour à zéro complet.

### Checklist avant la scène
- [ ] Base remise à zéro, bouclier sur OFF.
- [ ] Dashboard en plein écran, zoom vérifié.
- [ ] Vidéo de secours ouverte dans un autre onglet.
- [ ] Notifications de l'ordinateur coupées, chargeur branché.
- [ ] Chaque orateur connaît sa partie et ses transitions.

---

*MOKENGELI — prototype de simulation pour le hackathon Rawbank. Données entièrement fictives.*
