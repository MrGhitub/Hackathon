# AGENT.md — MOKENGELI (Agent Rouge)

Ce document synthétise le contexte technique, l'architecture et les conventions de développement issues de [contexte.md](file:///home/monga/code/hackathon/contexte.md) et [document.pdf](file:///home/monga/code/hackathon/document.pdf) pour la partie **Agent Rouge (`RedModule`)**.

---

## 1. Périmètre et principe fondamental
L'Agent Rouge simule des attaques réalistes contre le faux portefeuille mobile *illicocash* en pilotant directement les services NestJS réels (`IllicoService`, `EventsService`, `BlueService`, `LlmService`, `PrismaService`).

* **Séparation stricte des rôles** : l'Agent Rouge exécute **uniquement** des actions malveillantes et émet des événements `RED`. Il ne calcule pas de score de risque et ne bloque/retient jamais de transactions (`HELD` / `BLOCKED` relèvent exclusivement du `RiskEngine` / Agent Bleu).
  * Avec `shield: false` : les retraits simulés passent en `COMPLETED`.
  * Avec `shield: true` : l'Agent Rouge soumet les retraits ; le moteur de risque du backend peut les passer en `HELD` / `BLOCKED`. L'Agent Rouge n'émet jamais ces décisions.

---

## 2. Structure du projet
* [packages/shared/events.ts](file:///home/monga/code/hackathon/packages/shared/events.ts) — Contrat partagé (`Actor`, `EventType`, `MkEvent`, `RiskResult`).
* [apps/api/src/red/ports.ts](file:///home/monga/code/hackathon/apps/api/src/red/ports.ts) — Interfaces de découplage (`IllicoApi`, `EventBus`, `LlmClient`, `FraudLearningPort`, `ScenarioName`, `AVAILABLE_METRICS`).
* [apps/api/src/red/run-context.ts](file:///home/monga/code/hackathon/apps/api/src/red/run-context.ts) — Moteur d'exécution `RunCtx` (`SCENARIO_STARTED`, `SCENARIO_ENDED`, `step()`, délai configurable).
* [apps/api/src/red/scenarios.ts](file:///home/monga/code/hackathon/apps/api/src/red/scenarios.ts) — Scénarios d'attaque et helpers partagés (`performSimSwapLogin`, `createAndSpendVirtualCard`, `createAccounts`, `fundAccounts`).
* [apps/api/src/red/variant-generator.ts](file:///home/monga/code/hackathon/apps/api/src/red/variant-generator.ts) — Génération de variantes via LLM, validation JSON stricte (max 6 transferts, somme $\le$ solde) et repli vers `HARDCODED_A_VARIANT`.
* [apps/api/src/red/backend-adapter.ts](file:///home/monga/code/hackathon/apps/api/src/red/backend-adapter.ts) — Adaptateurs NestJS directs : actions Illico, bus d'événements, client LLM et boucle d'apprentissage Blue.
* [apps/api/src/red/red.service.ts](file:///home/monga/code/hackathon/apps/api/src/red/red.service.ts) — Orchestrateur injectable `RedService.run({ variant | scenario, shield })` et hook post-scénario pour l'apprentissage.
* [apps/api/src/red/red.controller.ts](file:///home/monga/code/hackathon/apps/api/src/red/red.controller.ts) — Endpoint `POST /red/run`.
* [apps/api/src/red/red.controller.dto.ts](file:///home/monga/code/hackathon/apps/api/src/red/red.controller.dto.ts) — Validation/normalisation du corps de requête.
* [apps/api/src/red/mocks/mock-backend.ts](file:///home/monga/code/hackathon/apps/api/src/red/mocks/mock-backend.ts) — Mocks historiques pour les tests autonomes (exclus du build NestJS).
* [apps/api/test/api.e2e.spec.ts](file:///home/monga/code/hackathon/apps/api/test/api.e2e.spec.ts) — Tests E2E du backend réel (scénarios, alertes, boucle d'apprentissage).

---

## 3. Commandes utiles (monorepo NestJS)
* `npm run prisma:push && npm run prisma:seed` — Initialise la base SQLite.
* `npm run test:api` (ou `npm test`) — Compile et exécute les tests E2E NestJS (`node --test`).
* `npm run build:api` — Compile le backend NestJS et l'Agent Rouge.
* `npm run dev:api` — Lance l'API sur `http://localhost:3001` (`POST /red/run`).

---

## 4. Scénarios implémentés
### v2 (contrat `POST /red/run { variant, shield }`)
1. **`BASE`** : 3 comptes récents (`40h`/`28h`/`16h`), Jonathan prêté sans changement de téléphone, Sarah re-liée à `dev-mule-04`, 1 300 $ envoyés par 3 victimes, empilement entre mules (5 mules regroupées), retraits chez `AG-007`.
2. **`EVASION`** : 6 nouvelles mules, 1 expéditeur jamais vu par mule (paramétrable via LLM), aucun empilement, retraits répartis sur 3 agents voisins (`2` max par agent), `85 %` du solde par défaut, plan LLM `{ agents, withdrawRatio, senderPerMule }` validé strictement avec repli `HARDCODED_EVASION_VARIANT`.

### Legacy (compatibilité `scenario`)
3. **`A`** : SIM swap sur `+243810000001`, OTP, nouvel appareil, transfert `800 $`, carte virtuelle `300 $`.
4. **`B`** : 5 mules avec même `selfieHash`, alimentées à `250 $`, retraits chez `AG-007`.
5. **`A_VARIANT`** : Variante LLM ou `HARDCODED_A_VARIANT` (4 × `190 $`, appareil > 24 h).
6. **`MONEY_LAUNDERING`** : 8 déposeurs + 1 collecteur, dépôts `200 $`, redirection, retrait + carte virtuelle.

---

## 5. Conventions de code et intégration NestJS
* **Compatibilité exécution native** : pour les scripts autonomes exécutés avec Node 26, éviter `enum` et *parameter properties* ; le code NestJS injectable est compilé via TypeScript (`tsc`).
* **Contrat partagé** : [packages/shared/events.ts](file:///home/monga/code/hackathon/packages/shared/events.ts) contient les événements et types graphe communs (`SCENARIO_PHASE`, `CLUSTER_DETECTED`, `DEVICE_REBOUND`, etc.).
* **Intégration NestJS directe** : `RedModule` importe `IllicoModule`, `BlueModule`, `LlmModule` et `RiskModule` ; `backend-adapter.ts` branche les ports sur les services réels (`IllicoService`, `EventsService`, `BlueService`, `LlmService`, `FeaturesService`, `PrismaService`) sans mock ni HTTP interne.
* **Endpoint** : `POST /red/run` accepte `{ variant: 'BASE' | 'EVASION', shield: boolean, stepDelayMs?: number }` (et `scenario` en compatibilité legacy) et retourne le résultat, les compteurs de retraits et la règle proposée par la boucle d'apprentissage.
