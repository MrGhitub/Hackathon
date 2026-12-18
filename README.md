# Hackathon
## MOKENGELI — module Bleu/Vert (ajout de l'équipe Bleu + Gardien)

> **SIMULATION** : données fictives, prototype du hackathon Rawbank–UPC. Ce n'est pas l'application illicocash.

Liste complète des fonctionnalités, attaques et défenses (pour la présentation) : [`docs/FONCTIONNALITES.md`](docs/FONCTIONNALITES.md).

Le backend est **celui de `main`** (`apps/api`, NestJS 10, Prisma 5, port 3001), inchangé dans son fonctionnement.
Le module `apps/api/src/bleu-vert/` s'y ajoute **sans modifier ses services** : il écoute le flux d'événements
(`EventsService`) et ajoute ses propres routes sous `/bv/*`.

| Ajout | Où |
|---|---|
| Niveaux de gravité 1/2/3 (1 : l'IA agit seule, annulable ; 2 : seule après 60 s sans décision ; 3 : un ingénieur décide), playbooks issus d'une politique importée (PDF/TXT/MD), journal des actions et annulation | `bleu-vert/policy-engine.service.ts`, `actions.service.ts`, `policy.service.ts` |
| Gardien : empreinte d'appareil (téléphone partagé ou émulé), réputation du bénéficiaire, « Est-ce une arnaque ? » après un appel, plafond 24 h vers les nouveaux bénéficiaires | `bleu-vert/protection.service.ts` |
| Scores de comptes, rapport d'incident (.md), copilote ingénieur, connexion de démo | `profiles.service.ts`, `report.service.ts`, `copilot.service.ts`, `auth.ts` |
| Données de démo chargées au démarrage (base vide) : données de l'équipe + 40 clients, 8 agents, 5 incidents passés | `seed-bleu-vert.ts`, `seed-history.ts` |
| 4 attaques Rouges qui visent ces défenses, sur le même moteur que l'agent Rouge de l'équipe (`RunCtx`, `backend-adapter`) | `apps/api/src/red/defense/` — `POST /red/defense/run { attack, shield }` |

Schéma Prisma : colonnes optionnelles ajoutées (`Alert.severity/escalated/playbooks`, `PendingAction.level/autoAt/playbookId/decidedBy`,
`Notification.title`) et trois tables nouvelles (`Policy`, `Playbook`, `ActionLog`). `packages/shared` n'est pas modifié.

Interface générée en attendant le front de l'équipe : `apps/web` (console type XDR + téléphone de démonstration), branchée sur le port 3001.

### Lancer (Windows)
Double-cliquer `demarrer.bat`, puis se connecter avec `ingenieur` / `mokengeli` sur http://localhost:5173.

### Lancer (ligne de commande)
```
npm install
cp apps/api/.env.example apps/api/.env
npm run prisma:push
npm run dev:api      # http://localhost:3001 (la base se remplit seule au premier démarrage)
npm run dev:web      # http://localhost:5173
npm test             # tests de l'équipe + tests Bleu/Vert
```

### Attaques Rouges ajoutées
| Attaque | Défense visée | Bouclier OFF | Bouclier ON |
|---|---|---|---|
| `DEVICE_FARM` : 4 comptes ouverts sur un téléphone émulé | empreinte d'appareil (gel niveau 1, annulable) | 800 $ sortis | 0 $ |
| `SOCIAL_ENGINEERING` : faux agent Rawbank, la victime envoie juste après l'appel | « Est-ce une arnaque ? » | 900 $ partis | 300 $ (la victime qui confirme) |
| `COOLING_BYPASS` : compte volé vidé en petits montants vers 3 mules | plafond 24 h sur l'ensemble des nouveaux bénéficiaires | 735 $ | 95 $ (sous le plafond) |
| `MULE_REPUTATION` : mule déjà signalée, nouvelles victimes | réputation du bénéficiaire | 600 $ | 0 $ |
