# MOKENGELI : fonctionnalités, attaques et défenses

> **SIMULATION** : prototype pour le hackathon Rawbank–UPC (18–19 décembre 2026). Toutes les données sont fictives. Ce n'est pas l'application illicocash.

Ce document sert à préparer la présentation. Il liste ce que fait le système, les attaques qu'on peut lancer et les défenses qui y répondent.

## 1. En une phrase

MOKENGELI protège un service de mobile money contre les réseaux de mules. Une **IA Bleue** surveille les opérations, applique la politique de sécurité de la banque et agit selon trois niveaux d'autonomie. Le **Gardien (Vert)** protège le client directement sur son téléphone. Un **agent Rouge** attaque le système pour prouver que les défenses tiennent.

## 2. Architecture

| Bloc | Rôle | Qui |
|---|---|---|
| Backend de l'équipe (NestJS, Prisma, SQLite, port 3001) | Comptes, transferts, retraits, règles M3 à M9, alertes, graphe, flux d'événements en direct | Équipe (branche main), **non remplacé** |
| Module Bleu/Vert (`/bv/*`) | Playbooks, niveaux 1/2/3, journal et annulation des actions, Gardien, scores, rapport, copilote | Ajout de Mufasa |
| Agent Rouge de l'équipe (`/red/run`) | Scénarios BASE et EVASION | Équipe |
| Attaques sur nos défenses (`/red/defense/run`) | 4 attaques qui visent chacune une défense Bleu/Vert | Ajout de Mufasa |
| Console web (port 5173) | Interface des ingénieurs et téléphone de démonstration | Générée, en attendant le front de l'équipe |

Le système fonctionne **sans IA** (règles déterministes). Avec l'IA activée, l'agent explique les incidents, convertit une politique en playbooks, rédige le résumé du rapport et répond au copilote.

## 3. Fonctionnalités de la console

### Incidents (page principale)
- Liste des incidents triée par **dernière mise à jour**, avec l'heure exacte (ex. « il y a 2 min · 16:30:09 »).
- Les incidents créés ou mis à jour par la dernière attaque sont marqués **« cette attaque »** et mis en évidence. Les anciens sont marqués « historique ».
- Lancement d'une attaque Rouge depuis la liste déroulante, et **remise à zéro** de la base de test en moins d'une seconde.
- Bandeau de la dernière attaque : heure de lancement, bouclier ON/OFF, montants arrêtés et passés, détail de chaque tentative. Si le bouclier est coupé, le bandeau dit que rien n'a été détecté.
- Fiche d'enquête avec 5 onglets : Vue d'ensemble (étapes de fraude, chronologie, signaux, sources, comptes, agents), Chronologie, Graphe du réseau, Comptes et artefacts, Exécutions (actions faites, en attente, annulables).
- Indicateur visible pendant chaque action : une barre fine en haut de l'écran et une bulle « Attaque en cours… », « Remise à zéro… », etc.

### Téléphone de démonstration (à droite)
- On choisit qui tient le téléphone : un client, une victime ou un agent de terrain.
- Onglet **Direct** : pendant une attaque, les ouvertures de compte, **dépôts**, **transferts**, **retraits**, blocages, plafonds et questions « Est-ce une arnaque ? » s'affichent en direct avec l'heure et le montant.
- Onglet Accueil : solde et opérations des dernières 24 h.
- Onglet Envoyer : faire un transfert (avec l'option « je viens de raccrocher un appel »).
- Onglet Messages : alertes du Gardien, avec les boutons de réponse.

### Autres pages
- **Alertes** : les incidents de niveau 3 qui attendent un ingénieur, avec compte à rebours pour le niveau 2.
- **Politique** : import d'une politique de sécurité (PDF, texte) convertie en playbooks ; activation, désactivation, changement de niveau ; test de chaque playbook sur l'historique (fraudes rattrapées, faux positifs).
- **Scores** : score de risque de chaque client (0 à 100), avec le détail des points.
- **Labo Guardian** : tester les protections du Gardien à la main (réputation d'un bénéficiaire, plafond 24 h).
- **Journal** : toutes les actions de l'IA et des ingénieurs, avec **annulation** (rollback) et motif.
- **Copilote** : question en langage naturel sur un client, un agent ou un incident.
- **Rapport d'incident** pour la conformité, téléchargeable en **PDF** ou en **Markdown (.md)**.
- Connexion de démonstration (ingenieur ou analyste, mot de passe `mokengeli`), boutons Bouclier ON/OFF et IA ON/OFF, indicateur « BASE TEST ».

## 4. Défenses de l'IA Bleue

### Règles de détection (backend de l'équipe)
| Règle | Ce qu'elle repère |
|---|---|
| M3 | Compte créé il y a moins de 7 jours |
| M4 | Compte de passage : au moins 90 % des entrées des 24 h ressortent |
| M5 | Au moins 3 expéditeurs différents en 24 h |
| M6 | Agent : au moins 3 comptes récents retirent chez lui en 60 min |
| M7 | Compte membre d'un groupe lié d'au moins 4 comptes |
| M8 | Compte ancien (plus de 30 j) qui reçoit au moins 5 fois sa moyenne en 24 h |
| M9 | Compte ancien re-lié à un nouveau téléphone il y a moins de 48 h |
| L… | Règle apprise par l'IA après une attaque qui est passée, à activer par un ingénieur |

### Playbooks de la politique de sécurité
| Playbook | Déclencheur | Niveau | Actions |
|---|---|---|---|
| PB-01 Réseau de mules | Groupe d'au moins 4 comptes, l'argent ressort aussitôt | 3 | Retenir les opérations, prévenir l'agent, prévenir les victimes, interroger les titulaires, geler le groupe |
| PB-02 Agent ciblé | Au moins 3 comptes d'un groupe retirent chez le même agent | 3 | Suspendre la caisse de l'agent |
| PB-03 Compte ancien qui change brutalement | Compte de plus de 30 j qui reçoit 5 fois sa moyenne | 2 | Retenir, interroger le titulaire, geler le compte |
| PB-04 Compte repris sur un nouveau téléphone | Re-lié depuis moins de 48 h et l'argent ressort | 1 | Retenir, interroger le titulaire, geler le compte |

### Autonomie graduée
- **Niveau 1** : l'IA agit seule, l'action est annulable.
- **Niveau 2** : l'IA agit seule après un délai (60 s par défaut) si personne ne s'y oppose.
- **Niveau 3** : un ingénieur doit valider. L'incident est escaladé.
- Chaque action est inscrite au journal et peut être annulée avec un motif.

## 5. Défenses du Gardien (Vert)

Elles s'appliquent quand le bouclier est activé.

| Défense | Ce qu'elle fait |
|---|---|
| Empreinte d'appareil | Plusieurs comptes sur un même téléphone : gel au niveau 2. Téléphone émulé : gel immédiat au niveau 1 (annulable). |
| Réputation du bénéficiaire | Un bénéficiaire signalé ou payé par beaucoup de nouveaux expéditeurs obtient un score. À partir de 60, le client doit confirmer. |
| « Est-ce une arnaque ? » | Juste après un appel, ou vers un bénéficiaire douteux, le transfert est suspendu et le client confirme ou annule sur son téléphone. |
| Plafond 24 h | Au plus 100 $ sur 24 h vers l'ensemble des bénéficiaires jamais payés avant. |
| Alertes aux agents de terrain | L'agent reçoit un message avant de remettre du cash à un compte suspect. |
| SMS aux victimes et questions aux titulaires | Les victimes sont prévenues, les titulaires de comptes anciens sont interrogés (compte prêté ou piraté). |

Chaque intervention du Gardien crée un **incident « Gardien »** visible dans la console.

## 6. Attaques Rouges

### Scénarios de l'équipe
| Attaque | Description | Défenses visées |
|---|---|---|
| BASE : Réseau de mules | Des victimes envoient de l'argent à un groupe de comptes neufs, qui retirent chez un agent | M3 à M7, PB-01, PB-02 |
| EVASION : Variante d'évasion | Le réseau s'adapte pour passer sous les règles | Apprentissage d'une règle L…, PB-03, PB-04 |

### Attaques ajoutées sur nos défenses
| Attaque | Description | Défense visée | Bouclier OFF | Bouclier ON |
|---|---|---|---|---|
| Ferme de comptes sur un téléphone émulé | 4 comptes ouverts depuis un émulateur, puis retraits | Empreinte d'appareil | 800 $ passent | 0 $ passe |
| Faux agent Rawbank au téléphone | La victime envoie juste après l'appel ; 2 victimes sur 3 annulent | « Est-ce une arnaque ? » | 900 $ passent | 300 $ passent (la victime a confirmé) |
| Vider un compte volé en petits montants | Le compte volé envoie de petits montants à plusieurs mules | Plafond 24 h | 735 $ passent | 95 $ passent (sous le plafond) |
| Mule déjà signalée, nouvelles victimes | Une mule connue sollicite de nouvelles victimes | Réputation du bénéficiaire | 600 $ passent | 0 $ passe |

## 7. Déroulé conseillé pour la présentation

1. Remettre à zéro, bouclier **OFF**, lancer « Réseau de mules » : l'argent sort en cash, rien n'est détecté.
2. Bouclier **ON**, relancer : l'incident apparaît en niveau 3, l'ingénieur valide le gel, on montre l'annulation possible.
3. Lancer « Faux agent Rawbank au téléphone » en regardant l'onglet **Direct** du téléphone : la victime reçoit « Est-ce une arnaque ? » et annule.
4. Lancer « Ferme de comptes » : gel immédiat des comptes de l'émulateur.
5. Ouvrir un incident et télécharger le **rapport PDF**.
6. Montrer la page Politique : import d'un texte de politique, création de playbooks, test sur l'historique.

## 8. Limites connues

- La base est une base de test (SQLite) ; la base réelle de présentation n'est pas encore branchée.
- L'IA n'a été testée qu'avec des réponses simulées ; tout fonctionne sans IA.
- Le texte en lingala doit être relu par un locuteur.
- La console est provisoire en attendant le front de l'équipe.
