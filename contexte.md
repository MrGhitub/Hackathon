# Contexte de développement — Agent Rouge (MOKENGELI)

Ce fichier enregistre le plan, les décisions techniques et l'avancement étape par étape du développement autonome de la partie **Agent Rouge** (`RedModule`) selon les spécifications de `document.pdf`.

---

## Objectif
Développer l'intégralité de la logique de l'Agent Rouge de manière **autonome et testable sans le reste de la codebase**, tout en respectant strictement le contrat commun (`packages/shared/events.ts`, endpoints §6.2, schémas §7.1, règles §8) pour une intégration directe dans le futur monorepo NestJS.

---

## Plan de développement

1. **Étape 1 — Initialisation & Contrat partagé (`packages/shared/events.ts`, `package.json`, `tsconfig.json`)**
   - Créer les types exacts `Actor`, `EventType`, `MkEvent`, `RiskResult` du §6.1.
   - Configurer TypeScript et les scripts de test (Node 26 natif / `node --test`).
2. **Étape 2 — Interfaces de découplage & Mocks (`apps/api/src/red/ports.ts`, `apps/api/src/red/mocks/`)**
   - Définir les ports/interfaces : `IllicoApi` (opérations illicocash + telco avec `ctx: { shield, runId, isFraud }`), `EventBus`, `FraudLearningPort` (lecture des fraudes passées + notification de l'agent Bleu), `LlmClient`.
   - Implémenter `MockIllicoApi`, `MockEventBus`, `MockFraudLearningPort` pour simuler les scénarios en mémoire sans base de données ni serveur HTTP.
3. **Étape 3 — Moteur d'exécution (`RunCtx`) et Scénarios (`apps/api/src/red/run-context.ts`, `apps/api/src/red/scenarios.ts`)**
   - Implémenter `RunCtx` avec `run.step()`, émission de `SCENARIO_STARTED` / `SCENARIO_ENDED`, délai configurable (1,5 s par défaut en démo, 0 ms en test), et marquage `isFraud: true`.
   - Implémenter `scenarioA`, `scenarioB` et la variante de secours codée en dur `A_VARIANT`.
4. **Étape 4 — Générateur de variantes LLM, Validateur JSON & Fallback (`apps/api/src/red/variant-generator.ts`)**
   - Implémenter le prompt du §11.2, l'appel LLM avec `withTimeout`, le parseur/validateur JSON strict (`splits` $\le$ solde, max 6 transferts, `delaySeconds`, `beneficiaries`), et le fallback automatique vers `A_VARIANT`.
5. **Étape 5 — Orchestrateur `RedService` & Boucle d'apprentissage (`apps/api/src/red/red.service.ts`)**
   - Implémenter `run({ scenario, shield })`, la gestion du bouclier `shieldEnabled`, la comparaison post-scénario vérité terrain (`isFraud: true`) vs transactions `COMPLETED`, et le déclenchement de l'agent Bleu pour `propose_rule`.
   - Préparer un adaptateur HTTP/NestJS léger (`red.controller.dto.ts` / types d'entrée-sortie conformes à `POST /red/run`).
6. **Étape 6 — Tests automatisés & Vérification (`apps/api/src/red/__tests__/red.test.ts`)**
   - Tester `scenarioA`, `scenarioB`, `A_VARIANT` (avec et sans bouclier), la validation JSON du LLM (cas valides et invalides), le fallback sur timeout/erreur/LLM coupé, et la boucle d'apprentissage.

---

## Journal d'exécution

### Étape 0 — Initialisation du document de suivi
- **Statut** : Terminée
- **Actions** : Création de `contexte.md` avec le plan complet et les conventions de suivi.

### Étape 1 — Contrat partagé & Configuration TypeScript
- **Statut** : Terminée
- **Actions** :
  - Création de `packages/shared/events.ts` avec les types `Actor`, `EventType`, `MkEvent`, `RiskResult` conformes au §6.1 de `document.pdf`.
  - Création de `package.json` et `tsconfig.json` compatibles avec Node 26 natif (`node --test`).

### Étape 2 — Interfaces de découplage & Mocks backend
- **Statut** : Terminée
- **Actions** :
  - Création de `apps/api/src/red/ports.ts` (`IllicoApi`, `EventBus`, `LlmClient`, `FraudLearningPort`, `AVAILABLE_METRICS`).
  - Création de `apps/api/src/red/mocks/mock-backend.ts` (`MockEventBus`, `MockIllicoApi`, `MockFraudLearningPort`) pour exécuter les scénarios en mémoire sans base de données ni serveur HTTP.

### Étape 3 — Moteur d'exécution (`RunCtx`) & Scénarios (`A`, `B`, `A_VARIANT`)
- **Statut** : Terminée
- **Actions** :
  - Création de `apps/api/src/red/run-context.ts` (`RunCtx` avec `SCENARIO_STARTED`, `SCENARIO_ENDED`, `step()` avec délai configurable).
  - Création de `apps/api/src/red/scenarios.ts` (`scenarioA`, `scenarioB`, `runAVariant`, `HARDCODED_A_VARIANT`).

### Étape 4 — Générateur de variantes LLM, Validateur JSON & Fallback
- **Statut** : Terminée
- **Actions** :
  - Création de `apps/api/src/red/variant-generator.ts` (`validateVariantJson`, `generateAVariant`, `RED_VARIANT_SYSTEM_PROMPT`).
  - Validation stricte : format JSON (avec nettoyage des blocs markdown), `splits` > 0, max 6 transferts, somme $\le$ solde, `delaySeconds` $\ge 0$, `beneficiaries` non vide, et repli automatique vers `HARDCODED_A_VARIANT`.

### Étape 5 — Orchestrateur `RedService` & Boucle d'apprentissage
- **Statut** : Terminée
- **Actions** :
  - Création de `apps/api/src/red/red.service.ts` (`RedService` avec `run({ scenario, shield })`, gestion de `shieldEnabled` / `llmEnabled`, et boucle d'apprentissage post-scénario comparant `isFraud: true` vs `COMPLETED`).
  - Création de `apps/api/src/red/demo.ts` pour démontrer l'enchaînement complet en ligne de commande.

### Étape 6 — Tests automatisés & Vérification
- **Statut** : Terminée
- **Actions** :
  - Création de `apps/api/src/red/__tests__/red.test.ts` (6 tests couvrant Scénario A OFF/ON, Scénario B, validation JSON LLM, fallback sur timeout/erreur, et boucle d'apprentissage sur `A_VARIANT`).
  - Exécution de `npm test` : **6/6 tests réussis** (`0` échec).
  - Exécution de `npm run demo` : simulation complète validée (bouclier OFF, bouclier ON, `A_VARIANT` avant et après activation de la règle `L1`).

---

## Guide d'intégration rapide dans le futur monorepo NestJS
1. Conserver `packages/shared/events.ts` tel quel.
2. Dans `apps/api/src/red/`, remplacer les mocks (`MockIllicoApi`, `MockEventBus`, `MockFraudLearningPort`) par des adaptateurs injectant les vrais services NestJS (`IllicoService`, `TelcoService`, `EventsService`, `BlueService`, `PrismaService`) via les interfaces de `ports.ts`.
3. Exposer `POST /red/run` dans un `RedController` appelant `RedService.run(dto)`.

### Étape 7 — Création de comptes & Scénario de blanchiment d'argent (`MONEY_LAUNDERING`)
- **Statut** : Terminée
- **Actions** :
  - Ajout de `'MONEY_LAUNDERING'` dans `ScenarioName` ([ports.ts](file:///home/monga/code/hackathon/apps/api/src/red/ports.ts)) et routage dans `RedService.run()` ([red.service.ts](file:///home/monga/code/hackathon/apps/api/src/red/red.service.ts)).
  - Implémentation de `scenarioMoneyLaundering` dans [scenarios.ts](file:///home/monga/code/hackathon/apps/api/src/red/scenarios.ts) en 3 phases :
    1. **Placement** : création de 4 comptes écrans (`api.onboarding`) et dépôts fractionnés de 450 $ sur les 3 comptes déposeurs (`api.cashin`).
    2. **Empilage (layering)** : transferts en cascade (450 $ → 900 $ → 1 350 $) vers le 4e compte collecteur (`api.transfer`).
    3. **Intégration** : retrait de 700 $ chez `AG-007` (`api.cashout`), création d'une carte virtuelle (`api.createCard`) et achat en ligne de 600 $ (`api.spendCard`).
  - Mise à jour de `MockIllicoApi` ([mock-backend.ts](file:///home/monga/code/hackathon/apps/api/src/red/mocks/mock-backend.ts)) pour créditer le destinataire lors des transferts complétés et évaluer R7/R8/R9 sur les retraits.
  - Ajout du test `MONEY_LAUNDERING` dans [red.test.ts](file:///home/monga/code/hackathon/apps/api/src/red/__tests__/red.test.ts) : **7/7 tests réussis** via `npm test`.

### Étape 8 — Extension du blanchiment (nombreux comptes → compte final) & Refactoring DRY
- **Statut** : Terminée
- **Actions** :
  - Extension de `scenarioMoneyLaundering` dans [scenarios.ts](file:///home/monga/code/hackathon/apps/api/src/red/scenarios.ts) : création de 8 comptes déposeurs (paramétrable via `depositorCount` / `depositAmount`) + 1 compte final collecteur (`+243839999999`), dépôts fractionnés de `200 $`, redirection des 8 comptes vers le compte final (`1 600 $`), puis intégration (retrait `800 $` chez `AG-007` + carte virtuelle `800 $`).
  - Refactoring de [scenarios.ts](file:///home/monga/code/hackathon/apps/api/src/red/scenarios.ts) avec 4 helpers réutilisables pour supprimer les répétitions : `performSimSwapLogin`, `createAndSpendVirtualCard`, `createAccounts`, `fundAccounts`.
  - Simplification de `MockIllicoApi.transfer` dans [mock-backend.ts](file:///home/monga/code/hackathon/apps/api/src/red/mocks/mock-backend.ts) en unifiant le chemin d'enregistrement et d'émission d'événement entre les modes bouclier ON et OFF.
  - Validation : `npm test` (**7/7 tests réussis**) et `npm run demo` exécutés sans erreur.

### Étape 9 — Dashboard Web de l'Agent Rouge (`dashboard.ts`)
- **Statut** : Terminée
- **Actions** :
  - Création de [dashboard.ts](file:///home/monga/code/hackathon/apps/api/src/red/dashboard.ts) (serveur Node `http` sans dépendance externe + interface web temps réel via SSE).
  - Fonctionnalités du dashboard :
    - **Exécution des tests automatisés** (`POST /api/tests/run` via `runRedTests()`) avec résumé pass/fail, durée et sortie complète.
    - **Lancement des 4 scénarios** (`A`, `B`, `A_VARIANT`, `MONEY_LAUNDERING`) avec interrupteurs **Bouclier ON/OFF**, **Règle L1 ON/OFF** et bouton **Reset**.
    - **KPIs, chronologie SSE en direct** (`/api/stream`) et tableau des dernières transactions.
  - Ajout du script `"dashboard"` dans [package.json](file:///home/monga/code/hackathon/package.json) (`npm run dashboard`, port `3030` par défaut).
  - Validation : **8/8 tests réussis** (`npm test`) et vérification directe de `runRedTests()` (`exitCode: 0, passed: 8, failed: 0, total: 8`).

### Étape 10 — Séparation stricte : retrait de la logique Risk/Bleu du mock
- **Statut** : Terminée
- **Actions** :
  - Suppression du calcul de score et du statut `HELD` dans `MockIllicoApi` ([mock-backend.ts](file:///home/monga/code/hackathon/apps/api/src/red/mocks/mock-backend.ts)) : l'Agent Rouge exécute uniquement des actions malveillantes et émet des événements `RED`. Sans Agent Bleu connecté, les transactions restent en `PENDING` (si `shield: true`, en attente d'analyse) ou passent en `COMPLETED` (si `shield: false`).
  - Nettoyage de [dashboard.ts](file:///home/monga/code/hackathon/apps/api/src/red/dashboard.ts) : suppression du bouton `Règle L1` et des KPIs de blocage (`HELD` / `sauvés`), remplacés par les KPIs Red (`En attente d'analyse (PENDING)`, `Exécutées sans bouclier`, `Montant attaqué`).
  - Mise à jour de [red.test.ts](file:///home/monga/code/hackathon/apps/api/src/red/__tests__/red.test.ts) et [demo.ts](file:///home/monga/code/hackathon/apps/api/src/red/demo.ts) : **8/8 tests réussis** (`npm test`).

### Étape 11 — Alignement Agent Rouge sur hackathon.pdf v2 (réseau de mules BASE / EVASION)
- **Statut** : Terminée
- **Actions** :
  - Extension additive de [packages/shared/events.ts](file:///home/monga/code/hackathon/packages/shared/events.ts) : `DEVICE_REBOUND`, `SCENARIO_PHASE`, `CLUSTER_DETECTED`, `CLUSTER_FROZEN`, `AGENT_FLOAT_SUSPENDED`, `FIELD_AGENT_RESPONDED`, `GraphNode`, `GraphEdge` (types v1 conservés).
  - `RunCtx.phase()` émet `SCENARIO_PHASE`.
  - [scenarios.ts](file:///home/monga/code/hackathon/apps/api/src/red/scenarios.ts) : `muleNetworkBase` / `scenarioBase` (3 phases : 3 comptes récents 40h/28h/16h, Jonathan `LENT`, Sarah re-liée `dev-mule-04` à 20h, victimes → 1 300 $, empilement, 5 retraits AG-007 total 1 300 $) et `muleNetworkEvasion` / `scenarioEvasion` (5 nouvelles mules, 1 expéditeur jamais vu par mule, pas d'empilement, retraits AG-007/AG-008/AG-009 à 2 max par agent, 85 % du solde).
  - [variant-generator.ts](file:///home/monga/code/hackathon/apps/api/src/red/variant-generator.ts) : `validateEvasionVariantJson` (`agents` existants, `withdrawRatio` 0.5–0.9, `senderPerMule` entier ≥ 1), `generateEvasionVariant` avec `withTimeout` et repli `HARDCODED_EVASION_VARIANT`.
  - [mock-backend.ts](file:///home/monga/code/hackathon/apps/api/src/red/mocks/mock-backend.ts) : seed v2 (3 victimes, Jonathan, Sarah, 15 clients normaux, 6 agents/zones, expéditeurs inconnus), `createAccount`/`markRole`/`rebind`, métriques v2 (`account_age_hours`, `rebind_age_hours`, `passthrough_ratio_24h`, `distinct_senders_24h`, `inflow_ratio_avg_24h`, `cluster_size`, `sync_cashout_accounts_2h`, `amount`) et règle `L1` proposée (`sync_cashout_accounts_2h >= 3`, poids 60).
  - [red.service.ts](file:///home/monga/code/hackathon/apps/api/src/red/red.service.ts) : `run({ variant: 'BASE' | 'EVASION', shield })` + rétro-compatibilité `{ scenario }`, filtre v2 des fraudes passées sur les `CASHOUT`.
  - Ajout de [red.controller.dto.ts](file:///home/monga/code/hackathon/apps/api/src/red/red.controller.dto.ts) et [red.controller.ts](file:///home/monga/code/hackathon/apps/api/src/red/red.controller.ts) pour `POST /red/run`.
  - [dashboard.ts](file:///home/monga/code/hackathon/apps/api/src/red/dashboard.ts) : routes `/red/run`, `/stream`, `/demo/reset` + boutons BASE/EVASION ; [demo.ts](file:///home/monga/code/hackathon/apps/api/src/red/demo.ts) mis à jour.
  - Validation : `npm test` (**14/14 tests réussis**) et `npm run demo` sans erreur.
