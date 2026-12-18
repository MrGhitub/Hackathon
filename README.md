# MOKENGELI — le bouclier agentique qui démantèle les réseaux de mules d'illicocash

Prototype de **SIMULATION** pour le hackathon Rawbank–UPC. Données 100 % fictives. Ce n'est pas l'application illicocash.
Spécification : `MOKENGELI_SPEC_v2.pdf` (v2, scénario unique : réseau de mules).

## Démarrer (Node 20+)

**Sous Windows : double-cliquez sur `demarrer.bat`.** Il installe, prépare la base, lance l'API et le dashboard, puis ouvre le navigateur sur http://localhost:5173.
Connexion de démo : identifiant `ingenieur` (ou `analyste`), mot de passe `mokengeli`.

À la main :

```bash
npm install
cp apps/api/.env.example apps/api/.env      # puis renseigner LLM_API_KEY (facultatif)
npm run setup                               # crée la base SQLite et charge les données de test
npm run dev:api                             # API sur http://localhost:3000
npm run dev:web                             # dashboard sur http://localhost:5173 (2e terminal)
```

Sous Windows (PowerShell) : `copy apps\api\.env.example apps\api\.env`.

Sans clé LLM, tout fonctionne : l'agent Bleu, le Gardien et la boucle d'apprentissage utilisent leurs fallbacks déterministes.
Avec une clé Claude (`LLM_PROVIDER=anthropic`, modèle par défaut `claude-opus-5-5`) ou Ollama en local
(`LLM_PROVIDER=ollama`, `LLM_MODEL=qwen2.5:7b`, `LLM_BASE_URL=http://localhost:11434/v1`), l'agent Bleu raisonne avec ses 10 outils.
L'interrupteur « LLM » du dashboard coupe le LLM en direct.

## Déroulé de la démo (spec §16)

1. **Bouclier OFF** → « Scénario de base » : le réseau se dessine, 1 300 $ sortent en cash.
2. **Remettre à zéro**, **Bouclier ON** → « Scénario de base » : au 1er retrait (score 80), le réseau de 5 comptes passe au rouge,
   l'agent Bleu explique, le téléphone d'AG-007 affiche « Ne remettez pas l'argent », les victimes sont prévenues.
   Cliquer **Valider** sur le gel et la suspension du float.
3. « Variante d'évasion » : elle passe. L'agent Bleu propose la règle L1 (backtest 6/6, 0 % de faux positifs). Cliquer **Activer**.
4. Rejouer « Variante d'évasion » : bloquée.

### Politique de sécurité, niveaux de gravité et annulation (agents Bleu + Gardien)

Le dashboard a 5 vues : **Surveillance**, **Alertes ingénieurs**, **Politique & playbooks**, **Profils de comportement**, **Journal des actions**.

1. Après le scénario de base (bouclier ON), ouvrir **Alertes ingénieurs** : l'alerte est de **niveau 3**, relayée aux ingénieurs.
   - Niveau 1 : le compte de Sarah (re-lié à un nouveau téléphone) est déjà gelé par l'IA, avec un bouton **Annuler**.
   - Niveau 2 : le gel du compte de Jonathan part seul dans 60 s (compte à rebours) sauf si un ingénieur clique **Empêcher**.
   - Niveau 3 : le gel du réseau et la suspension d'AG-007 attendent **Valider** / **Refuser**.
2. Cliquer **Annuler** sur le gel de Sarah, donner un motif : elle est dégelée, son retrait revient en attente.
3. **Politique & playbooks** : déposer `docs/politique-securite-v2.pdf`. Sans clé LLM, le traducteur sans IA propose 4 playbooks,
   signale les 2 règles déjà couvertes et les passages sans seuil. Relire, régler le niveau (N1/N2/N3), **Activer**.
4. **Profils de comportement** : chaque compte comparé à sa propre habitude (indice d'écart 0 à 100).

Le délai du niveau 2 se règle dans `apps/api/src/demo.config.ts` (`level2DelaySec`) ou avec la variable `LEVEL2_DELAY_SEC`.

## Console XDR (onglet « Incidents »)
Liste d’incidents à gauche (score, gravité H/M/L, statut, responsable), enquête à droite : étapes de la fraude, chronologie, signaux, sources, comptes, agents, graphe du réseau, artefacts et exécutions. Le téléphone de démonstration à droite remplace les deux anciens : choisissez qui le tient (client ou agent de terrain), puis Accueil, Envoyer ou Messages.

La base de test contient un historique fictif (40 clients de plus, 8 agents, 5 incidents passés). Pour le retrouver après un essai : bouton « Remettre à zéro ». Pour une base minimale : `SEED_HISTORY=false` dans `apps/api/.env`.

## Les six protections (onglet « Labo Guardian »)
1. Bouclier ON. Onglet **Labo Guardian** : expéditeur, bénéficiaire, 250 $, case « sort d’un appel » cochée, **Envoyer** : le téléphone à droite affiche « Est-ce une arnaque ? ». Répondez.
2. Activez **Délai de sécurité**, décochez l’appel, renvoyez 250 $ : transfert plafonné, 100 $ maximum vers un nouveau bénéficiaire.
3. La carte **Réputation** montre le score du bénéficiaire (lancez d’abord le scénario de base pour voir une mule).
4. **Ouvrir un compte** avec « Émulateur » ou « Même téléphone que l’expéditeur » : alerte appareil de niveau 2.
5. Onglet **Alertes ingénieurs**, bouton **Rapport d’incident** : fiche pour la conformité, à copier ou télécharger.
6. Bouton **Copilote** en bas à droite, sur tous les écrans : « Pourquoi Sarah est-elle bloquée ? ».

## Base de test et base de présentation

On travaille sur une **base de test** : un fichier SQLite local (`apps/api/prisma/dev.db`), données fictives,
recréé à chaque `npm run setup` (donc à chaque lancement de `demarrer.bat`). Le bandeau du haut affiche « BASE TEST ».

Pour passer plus tard à la base de présentation :
1. Si c'est un autre fichier SQLite : dans `apps/api/.env`, changer `DATABASE_URL="file:./presentation.db"` et `DB_LABEL=PRÉSENTATION`.
2. Si c'est PostgreSQL ou MySQL : changer aussi `provider = "sqlite"` dans `apps/api/prisma/schema.prisma` (`postgresql` ou `mysql`),
   puis `DATABASE_URL="postgresql://utilisateur:motdepasse@hote:5432/base"`.
3. `npm run setup` crée les tables. **Attention : `setup` recharge les données de démo**. Sur une vraie base, lancer seulement
   `npm run db:push -w apps/api`, et ne pas utiliser `demarrer.bat` (il remet tout à zéro).

## Tests

```bash
npm test      # 12 tests : les 8 de la spec §17 + niveaux 1/2/3, annulation, import de politique (texte et PDF), LLM coupé
```

## Structure

```
packages/shared/      contrat commun (événements, règles) — à modifier seulement avec l'accord des 5 membres
apps/api/             NestJS + Prisma/SQLite
  src/demo.config.ts  LE fichier de réglage : poids, seuils, délais, règle apprise par défaut
  src/illico/         faux illicocash : comptes, re-liaison, transferts, retraits, bouclier
  src/risk/           métriques M3–M9 + score (déterministe)
  src/graph/          groupes de comptes liés (union-find) + GET /graph
  src/blue/           agent Bleu : 10 outils, boucle LLM, fallback, apprentissage
  src/guardian/       téléphones : agent de terrain, victimes, comptes prêtés (SMS pour Sarah)
  src/red/            agent Rouge : scénario de base + variante
  src/llm/            client LLM (Claude ou Ollama), timeout
apps/web/             React + Vite + Tailwind + react-flow
```

Choix et écarts par rapport à la spec : voir `DECISIONS.md`.
