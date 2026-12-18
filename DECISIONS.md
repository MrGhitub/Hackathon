# Décisions — MOKENGELI v2

## État actuel (18/12, soir) : backend de `main` + module Bleu/Vert
Le backend est celui de l'équipe (`main`, NestJS 10 / Prisma 5, port 3001). Nos ajouts sont dans `apps/api/src/bleu-vert/` et
`apps/api/src/red/defense/` ; aucun service de l'équipe n'est modifié. Seuls fichiers de l'équipe touchés (ajouts uniquement) :
`app.module.ts` (2 modules importés), `schema.prisma` (colonnes optionnelles + 3 tables), `apps/api/package.json` (`pdf-parse`),
`package.json` racine (`apps/web` dans les workspaces). `packages/shared` n'est pas modifié : nos types (métriques de comportement,
playbooks) sont dans `bleu-vert/contract.ts`, et nos types d'événements (ACTION_EXECUTED, DEVICE_FLAGGED…) passent dans le flux sans être ajoutés à l'union.

Comment le module se branche :
- après chaque décision de l'agent Bleu de l'équipe (événement BLUE_DECISION), il applique les playbooks actifs et fixe la gravité de l'alerte ;
  les demandes créées par l'agent de l'équipe prennent ce niveau (3 : un ingénieur décide ; 2 : exécutée seule après le délai ; 1 : tout de suite, annulable) ;
- une demande validée par la route de l'équipe (`POST /alerts/:id/approve`) est aussi journalisée pour pouvoir être annulée ;
- à chaque ouverture de compte ou re-liaison, l'empreinte d'appareil est vérifiée (bouclier ON) ; un émulateur gèle les comptes (niveau 1, annulable), un vrai téléphone partagé au niveau 2 ;
- le transfert protégé (`POST /bv/transfers`) applique les contrôles du Gardien puis appelle `IllicoService.transfer` de l'équipe ;
- le plafond 24 h porte sur l'ensemble des nouveaux bénéficiaires (un plafond par bénéficiaire se contournait en dispersant sur plusieurs mules : attaque COOLING_BYPASS).

Les sections plus bas décrivent les choix faits sur notre première version du backend ; ils restent valables pour les fonctions reprises dans le module.

Chaque écart par rapport à la spec v2 est listé ici. Les points marqués **[contrat]** touchent `packages/shared` ou les endpoints figés : à valider par les 5 membres.

## Corrections de la spec

1. **Liens du graphe (bug M7).** La spec lie deux comptes par un transfert si « les deux ont moins de 7 jours ». Or les 4 transferts
   d'empilement passent tous par Jonathan ou Sarah (comptes anciens) : aucun lien, M7 ne se déclenche jamais et Mule 1 tombe à 50 (VERIFY).
   **Choix :** deux comptes sont liés si les deux sont « suspects » d'après des signaux visibles : compte de moins de 7 jours,
   re-lié à un téléphone depuis moins de 48 h, ou compte ancien qui reçoit au moins 5 × sa moyenne. Les victimes ne sont jamais liées.
   Résultat vérifié par les tests : Mule 1 = 80, Jonathan = 75, Sarah = 90.
2. **M4 (compte de passage).** Le retrait en cours d'évaluation compte dans l'argent qui ressort (sinon Mule 1 n'est qu'à 200/700).
3. **`sync_cashout_accounts_2h`.** La spec cite les comptes « prêtés », qui sont de la vérité terrain jamais lue par le moteur.
   **Choix :** comptes « suspects » (définition du point 1) alimentés uniquement par des expéditeurs jamais vus.
   Pour le backtest, la fenêtre de 2 h est prise avant et après chaque retrait (6/6 fraudes de la variante, 0 % de faux positifs).
4. **Prompt de l'agent Bleu.** « ouverts en série depuis le même téléphone » contredisait la règle « un téléphone par compte » : corrigé.
5. **KPI.** La maquette affichait « 6 comptes gelés » ; le scénario en gèle 5.

## Ajouts

- **Victimes de la variante** : 3 victimes supplémentaires (Bijou T., Dieudonné L., Chantal M.), pour que la variante ait « un seul expéditeur par mule »
  sans vider les comptes des victimes du scénario de base.
- **Agent suspendu évité** : si AG-007 a été suspendu, le Rouge répartit la variante sur les agents actifs de la zone TSHANGU.
- **Suspension du float** proposée dès que 3 comptes du groupe ont retiré chez le même agent (au 3e retrait, pas au 1er) :
  à la fin du scénario, 2 actions attendent la validation, comme le demande le test de la spec.
- **Alerte unique par réseau** : les retraits suivants d'un groupe déjà signalé sont rattachés à l'alerte ouverte (pas de nouvel appel LLM).
- **Garde-fou** : même avec le LLM, l'agent de terrain est toujours prévenu.
- **[contrat] Endpoints ajoutés** : `GET /events`, `GET /guardian/notifications`, `GET /illico/agents`, `GET /health`,
  `POST /demo/shield { enabled }`, `POST /demo/llm { enabled }`. `POST /alerts/:id/approve|reject` accepte `{ actionId }` (sinon toutes les actions).
- **[contrat] `GraphEdge.blocked`** (facultatif) pour les retraits en pointillés.
- **Schéma Prisma** : `DeviceLink.rebound`, `Notification.channel` (APP | SMS), `Notification.kind`, `Notification.title`.
- **LLM** : Claude par défaut (`claude-opus-5-5`, SDK officiel) ou Ollama local (API compatible OpenAI). Tout marche LLM coupé.
- **Lingala** : message victime en lingala rédigé comme brouillon : **à faire valider par un membre qui parle lingala**.

## Politique de sécurité, playbooks, niveaux de gravité, annulation (demande de Mufasa, 18/12, agents Bleu + Gardien)

Réintroduit à la demande de Mufasa (la v2 les avait mis hors périmètre). **À valider par l'équipe : plusieurs points touchent le contrat commun.**

- **Politique → playbooks.** `POST /policies` (fichier PDF, TXT, MD dans le champ `file`, ou JSON `{ name, text }`). Le LLM traduit chaque règle
  avec l'outil `create_playbook` (validé, liste fermée). Sans LLM ou en cas d'échec : traducteur à règles (`policy/translator.ts`).
  Les playbooks arrivent **À relire** (PROPOSED) : rien n'agit avant qu'un ingénieur active. Doublons et passages sans seuil sont signalés, jamais inventés.
  La politique par défaut (PB-01 à PB-04) est restaurée à chaque reset ; les politiques importées sont gardées (supprimables).
- **Niveaux de gravité = autonomie.** Niveau 1 : l'IA exécute (annulable). Niveau 2 : l'IA exécute seule après `level2DelaySec` (60 s, réglable)
  si aucun ingénieur n'a décidé. Niveau 3 : l'alerte est relayée aux ingénieurs (`escalated`), les actions lourdes attendent leur décision.
  Mettre en attente et prévenir (agent, victimes, titulaires) sont toujours faits tout de suite, à tout niveau : ce sont des mesures réversibles.
  Une action lourde proposée par le LLM hors politique est toujours de niveau 3 : l'IA ne peut pas dépasser la politique.
- **Effet sur le scénario de base** : Sarah (re-liée + argent qui ressort, PB-04) est gelée au niveau 1 ; le gel de Jonathan (PB-03) part au niveau 2 ;
  le gel du réseau (PB-01) et la suspension d'AG-007 (PB-02) restent au niveau 3. Les 5 retraits ne sortent toujours pas (celui de Sarah est BLOQUÉ, plus EN ATTENTE).
- **Annulation.** Toute action exécutée est journalisée (`ActionLog`) avec de quoi l'annuler : `POST /actions/:id/rollback { note }`.
  Mise en attente → retrait libéré (cash remis) ; gel → comptes réactivés, retraits bloqués remis en attente ; suspension → float rétabli ;
  alerte agent → message « fausse alerte » ; règle → désactivée. Les messages déjà envoyés aux victimes ou titulaires ne sont pas annulables (affiché).
- **Mesures de comportement** (écart du compte à sa propre habitude, 90 jours) : `GET /profiles`, `GET /profiles/:id`, indice d'écart 0 à 100 (heuristique lisible).
- **[contrat] `METRICS`** : + `amount_zscore`, `new_counterparty_ratio_24h`, `minutes_in_to_out`, `new_zone`, `unusual_hour`, `burst_ratio_1h`,
  `cluster_cashouts_at_agent`. Les règles M3 à M9 et L1 ne changent pas : les scores des tests sont identiques.
- **[contrat] `packages/shared/src/policy.ts`** (nouveau) : `Severity`, `PLAYBOOK_ACTIONS` (liste fermée, + `freeze_account`), `LIGHT_ACTIONS`,
  `ACTION_LABELS`, `PlaybookDef`, `validatePlaybook`, `matchesAll`.
- **[contrat] Événements** : + `ACTION_EXECUTED`, `ACTION_ROLLED_BACK`, `ALERT_ESCALATED`, `POLICY_UPLOADED`, `PLAYBOOK_PROPOSED`, `PLAYBOOK_ACTIVATED`, `PLAYBOOK_DISABLED`.
- **[contrat] Endpoints** : `GET|POST /policies`, `DELETE /policies/:id`, `POST /policies/:id/activate-all`, `GET /playbooks`,
  `POST /playbooks/:id/activate|disable|severity`, `GET /actions`, `POST /actions/:id/rollback`, `POST /alerts/:id/resolve`, `GET /profiles[/:id]`.
- **Schéma Prisma** : modèles `Policy`, `Playbook`, `ActionLog` ; `Alert.severity`, `Alert.escalated`, `Alert.playbooks` ;
  `PendingAction.level`, `autoAt`, `playbookId`, `decidedBy` ; `Notification.target` peut valoir `ENGINEER` (escalade).
- **Dépendance** : `pdf-parse` 2.4.5 pour lire les PDF (un PDF scanné sans texte est refusé avec un message clair).

## Score de risque par compte

`GET /profiles` renvoie `score` (0 à 100) et `band` (FAIBLE < 40, MOYEN < 70, ÉLEVÉ), et `GET /profiles/:id` le détail :
60 % du score des règles sur le dernier retrait + 40 % de l'indice d'écart à l'habitude + 15 si le compte est dans un réseau signalé
+ 10 si le titulaire a reconnu avoir prêté son compte. Pondérations à discuter en équipe. Le bandeau affiche la base utilisée (`DB_LABEL`, « TEST » par défaut).

## Connexion de démo

Écran de connexion dans le navigateur : comptes fixes dans `demo.config.ts` (`ingenieur` / `analyste`, mot de passe `mokengeli`).
`POST /auth/login`, `GET /auth/me`, `POST /auth/logout`, jeton gardé en mémoire par l'API. **C'est une porte d'entrée de démo, pas une sécurité** :
les autres endpoints ne vérifient pas encore le jeton (sinon le Rouge et les tests devraient s'authentifier). À durcir si l'équipe le veut.

## Six protections ajoutées (demande de Mufasa, 18/12)
1. **Empreinte d'appareil** : à l'ouverture d'un compte ou à la re-liaison, si le téléphone sert déjà à d'autres comptes ou ressemble à un émulateur (`DEMO.emulatorPattern`), alerte `DEVICE` de niveau 2 et événement `DEVICE_FLAGGED`. Bouclier ON uniquement.
2. **Réputation du bénéficiaire** (0–100) : nouveaux expéditeurs sur 24 h (15 chacun, max 45), compte de moins de 7 jours (20), argent reçu qui ressort aussitôt (20), téléphone partagé ou émulé (15), compte gelé (40). Au-delà de 60, mule probable. `GET /illico/beneficiaries/:phone`.
3. **« Est-ce une arnaque ? »** : `POST /illico/transfers` accepte `callEndedMinutesAgo`. Appel terminé depuis moins de 15 min + bénéficiaire jamais payé + montant ≥ max(100 $, 3 × moyenne du client) : transfert en attente (`CONFIRM_REQUIRED`), notification `SCAM_CHECK` au client (choix `CANCEL_SCAM` / `CONFIRM`), événement `SCAM_CHECK_SENT`.
4. **Délai de sécurité** : quand il est activé (`POST /demo/cooling`, désactivé par défaut et à la remise à zéro), les envois vers un bénéficiaire inconnu depuis plus de 24 h sont plafonnés à 100 $ cumulés (`CAPPED`, événement `TRANSFER_CAPPED`).
5. **Rapport d'incident** : `GET /alerts/:id/report` renvoie une fiche Markdown (résumé IA ou gabarit, montants, comptes, preuves, actions, chronologie, points à vérifier). Événement `INCIDENT_REPORT`.
6. **Copilote ingénieur** : `POST /copilot { question }`. Avec LLM : outils en lecture seule. Sans LLM : réponse construite à partir du journal, des alertes et des signaux.

Changements du contrat partagé (à valider par l'équipe) : métriques `device_shared_accounts`, `emulator_device` ; événements `DEVICE_FLAGGED`, `SCAM_CHECK_SENT`, `TRANSFER_CAPPED`, `INCIDENT_REPORT`.

## Agent Rouge : celui de l'équipe, plus 4 attaques sur nos défenses (18/12)
`apps/api/src/red` est celui de `main`, inchangé (scénarios BASE, EVASION, A, B, A_VARIANT, MONEY_LAUNDERING ; `POST /red/run`).
Les attaques ajoutées sont dans `apps/api/src/red/defense/` et réutilisent `RunCtx` et `createBackendIllicoApi` de l'équipe :
DEVICE_FARM, SOCIAL_ENGINEERING, COOLING_BYPASS, MULE_REPUTATION (`POST /red/defense/run { attack, shield }`).
Les victimes simulées annulent quand le Gardien les prévient, sauf une (SOCIAL_ENGINEERING) qui confirme : le résultat montre ce qui passe quand même.

## Abandonnés (spec v2)

SIM swap, OTP, cartes virtuelles, vérification de visage, console XDR (playbooks et niveaux d'autonomie : réintroduits, voir plus haut) :
l'ancien dashboard est rangé dans `archive/`.
