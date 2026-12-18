# AGENT.md — MOKENGELI (Agent Rouge)

Ce document synthétise le contexte technique, l'architecture et les conventions de développement issues de [contexte.md](file:///home/monga/code/hackathon/contexte.md) et [document.pdf](file:///home/monga/code/hackathon/document.pdf) pour la partie **Agent Rouge (`RedModule`)**.

---

## 1. Périmètre et principe fondamental
L'Agent Rouge simule des attaques réalistes contre le faux portefeuille mobile *illicocash* de manière **autonome** (sans dépendre du reste de la codebase).

* **Séparation stricte des rôles** : l'Agent Rouge exécute **uniquement** des actions malveillantes et émet des événements `RED`. Il ne calcule pas de score de risque et ne bloque/retient jamais de transactions (`HELD` / `BLOCKED` relèvent exclusivement du futur `RiskEngine` / Agent Bleu).
  * Avec `shield: false` : les transactions simulées passent en `COMPLETED`.
  * Avec `shield: true` (sans Agent Bleu branché) : les transactions restent en `PENDING` en attente d'analyse.

---

## 2. Structure du projet
* [packages/shared/events.ts](file:///home/monga/code/hackathon/packages/shared/events.ts) — Contrat partagé (`Actor`, `EventType`, `MkEvent`, `RiskResult`).
* [apps/api/src/red/ports.ts](file:///home/monga/code/hackathon/apps/api/src/red/ports.ts) — Interfaces de découplage (`IllicoApi`, `EventBus`, `LlmClient`, `FraudLearningPort`, `ScenarioName`, `AVAILABLE_METRICS`).
* [apps/api/src/red/run-context.ts](file:///home/monga/code/hackathon/apps/api/src/red/run-context.ts) — Moteur d'exécution `RunCtx` (`SCENARIO_STARTED`, `SCENARIO_ENDED`, `step()`, délai configurable).
* [apps/api/src/red/scenarios.ts](file:///home/monga/code/hackathon/apps/api/src/red/scenarios.ts) — Scénarios d'attaque et helpers partagés (`performSimSwapLogin`, `createAndSpendVirtualCard`, `createAccounts`, `fundAccounts`).
* [apps/api/src/red/variant-generator.ts](file:///home/monga/code/hackathon/apps/api/src/red/variant-generator.ts) — Génération de variantes via LLM, validation JSON stricte (max 6 transferts, somme $\le$ solde) et repli vers `HARDCODED_A_VARIANT`.
* [apps/api/src/red/red.service.ts](file:///home/monga/code/hackathon/apps/api/src/red/red.service.ts) — Orchestrateur `RedService.run({ scenario, shield })` et hook post-scénario pour l'apprentissage.
* [apps/api/src/red/mocks/mock-backend.ts](file:///home/monga/code/hackathon/apps/api/src/red/mocks/mock-backend.ts) — Mocks en mémoire (`MockIllicoApi`, `MockEventBus` avec `subscribe` SSE, `MockFraudLearningPort`).
* [apps/api/src/red/dashboard.ts](file:///home/monga/code/hackathon/apps/api/src/red/dashboard.ts) — Serveur HTTP natif + console web temps réel (lancement des tests, scénarios, SSE `/api/stream`).
* [apps/api/src/red/demo.ts](file:///home/monga/code/hackathon/apps/api/src/red/demo.ts) — Script CLI de démonstration.
* [apps/api/src/red/__tests__/red.test.ts](file:///home/monga/code/hackathon/apps/api/src/red/__tests__/red.test.ts) — Suite de tests automatisés (`node --test`).

---

## 3. Commandes utiles
Le projet s'exécute directement avec **Node 26** natif (sans installation de dépendances externes) :
* `npm test` — Lance les 8 tests automatisés (`node --test apps/api/src/red/__tests__/red.test.ts`).
* `npm run demo` — Exécute les scénarios de démonstration en ligne de commande.
* `npm run dashboard` — Démarre le dashboard web de l'Agent Rouge sur `http://localhost:3030` (configurable via `PORT`).

---

## 4. Scénarios implémentés
1. **`A`** : Vol de compte par SIM swap sur `+243810000001`, interception d'OTP, connexion sur nouvel appareil, transfert de `800 $`, création de carte virtuelle et achat de `300 $`.
2. **`B`** : Réseau de 5 mules créées avec le même `selfieHash`, alimentées à `250 $` puis retraits chez `AG-007`.
3. **`A_VARIANT`** : Variante générée par LLM (ou `HARDCODED_A_VARIANT` en fallback : 4 transferts de `190 $` depuis un appareil enregistré depuis > 24 h).
4. **`MONEY_LAUNDERING`** : Création de nombreux comptes déposeurs (8 par défaut, paramétrables) + 1 compte final collecteur (`+243839999999`), dépôts fractionnés (`200 $`), redirection de tous les fonds vers le compte final (`1 600 $`), puis intégration (retrait chez `AG-007` + carte virtuelle).

---

## 5. Conventions de code et intégration NestJS
* **Compatibilité Node 26 native** : ne pas utiliser de fonctionnalités TypeScript nécessitant une compilation préalable (pas d'`enum`, pas de *parameter properties* dans les constructeurs).
* **Contrat figé** : conserver [packages/shared/events.ts](file:///home/monga/code/hackathon/packages/shared/events.ts) intact pour rester compatible avec le reste du futur monorepo.
* **Intégration dans NestJS** :
  1. Remplacer `MockIllicoApi`, `MockEventBus` et `MockFraudLearningPort` par des adaptateurs injectant les vrais services (`IllicoService`, `TelcoService`, `EventsService`, `BlueService`, `PrismaService`) via [ports.ts](file:///home/monga/code/hackathon/apps/api/src/red/ports.ts).
  2. Exposer `POST /red/run` dans un `RedController` appelant `RedService.run(dto)`.
