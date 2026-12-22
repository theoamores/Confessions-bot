# Murmure : conception

Nom provisoire. Bot Discord de confessions anonymes avec dashboard web, pour les serveurs de son propriétaire.

## Intention

Offrir les fonctions d'un bot de confessions complet, sans abonnement ni fonction verrouillée.

**Objectifs**
- Toutes les fonctions sont ouvertes sur tous les serveurs autorisés.
- Tout réglage du dashboard s'applique au bot sans redémarrage.
- L'anonymat est réel et ses limites sont annoncées aux membres.

**Hors périmètre**
- Paiement, premium, quotas commerciaux, votes.
- Intégration Miki (service tiers).
- Reprise du nom, du logo, des textes, de la mise en page ou du code de confessions.bot. Murmure a sa propre identité.

## Commandes

| Commande | Accès | Effet |
|---|---|---|
| `/confess` | Membres | Confession, pièce jointe facultative, choix du salon s'il y en a plusieurs |
| `/poll` | Membres | Sondage anonyme, 2 à 10 choix |
| `/reply` | Membres | Réponse anonyme, par lien de message |
| `/delete` | Auteur | Supprime sa propre confession |
| `/report` | Membres | Signale une confession au staff |
| `/confessban user, confession, list, clear` | Staff | Gère les blocages |
| `/confessunban user, confession` | Staff | Lève un blocage |
| `/config` | Gestion du serveur | Salons, validation, logs, résumé, lien du dashboard |
| `/checklogs` | Membres | Indique si l'identité des auteurs est journalisée |
| `/appeal` | Membres bloqués | Conteste un blocage |
| `/help` | Tous | Aide |

« Staff » : permission Expulser, Bannir ou Gérer le serveur.

## Déroulement d'une confession

1. Le membre utilise la commande ou un bouton, qui ouvre un formulaire.
2. Contrôles, dans l'ordre : fonction active, blocage, âge du compte, cooldown, filtre, pièce jointe.
3. Si la validation est active, la demande part dans le salon de validation avec Approuver et Refuser. Sinon elle est publiée.
4. À la publication, elle reçoit le numéro suivant du serveur et une couleur (aléatoire ou fixe).
5. Les boutons Confession, Sondage et Réponse sont placés sous la dernière publication, puis retirés de la précédente.
6. Les réponses anonymes vont dans un fil rattaché à la confession, créé à la première réponse.

Deux publications simultanées dans un serveur sont traitées l'une après l'autre : numéros uniques, un seul message avec boutons par salon.

## Réglages

| Réglage | Défaut | Limite |
|---|---|---|
| Salons de confession | aucun | pas de plafond |
| Mode avancé (réglages propres à chaque salon) | désactivé | |
| Salon de validation, anonyme ou nominatif | désactivé, anonyme | |
| Salon de logs | désactivé | |
| Webhook de logs, en plus ou à la place du salon | désactivé | URL de webhook Discord uniquement |
| Informations affichées dans les logs | voir « Logs » | une case par information |
| Événements journalisés | tous | une case par événement |
| Membres et rôles exemptés de logs | aucun | pas de plafond |
| Confessions, sondages, pièces jointes | activés | |
| Cooldown, âge minimum du compte | désactivés | minutes, heures ou jours |
| Filtre : mots exacts, fragments, regex | vide | une entrée par ligne |
| En-têtes de confession et de réponse | textes Murmure | 150 caractères |
| Pied de page | vide | 1 500 caractères |
| Couleur | aléatoire | hexadécimal |
| Texte des trois boutons | textes Murmure | 80 caractères, vide = masqué |
| Couleur des boutons | choix Murmure | 4 styles Discord |
| Bouton Réponse sous les réponses | activé | |
| Alias de `/confess` et `/reply` | aucun | règles de nommage Discord |
| Profil du bot par serveur : pseudo, avatar, bannière, bio | aucun | selon l'API Discord, à vérifier |
| Langue | français | français, anglais |

Les regex passent par un moteur à temps linéaire (RE2), pour qu'un motif ne puisse pas bloquer le bot.

## Logs

Chaque information s'active séparément : mention de l'auteur, pseudo, identifiant, avatar, âge du compte, date d'arrivée, texte, pièces jointes, salon, lien du message, modérateur. Quand les logs sont activés, l'auteur est affiché par défaut.

Événements : confession, réponse, sondage, validation, refus, suppression, signalement, blocage, filtre déclenché, réglage modifié.

**Destinations.** Salon et webhook sont indépendants et reçoivent le même contenu. L'échec de l'un ne bloque ni l'autre, ni la publication. Le dashboard propose un bouton de test et affiche la dernière erreur.

**Exemptions.** Un membre exempté, directement ou par l'un de ses rôles, n'est pas identifié dans le salon de logs. Le webhook, lui, montre tous les auteurs, et le formulaire en informe le membre avant l'envoi. Dans le salon : l'événement apparaît avec « Auteur exempté », sans pseudo, identifiant, avatar ni dates. L'exemption est évaluée à l'envoi. Elle vaut aussi pour la validation nominative. Elle ne dispense ni du filtre, ni du cooldown, ni des blocages.

**Webhook.** Seules les adresses HTTPS de webhook des domaines Discord sont acceptées. L'URL est chiffrée en base, masquée après enregistrement et jamais écrite dans les journaux techniques. Les mentions sont neutralisées dans tous les envois.

## Améliorations

- Réglages par salon, avec héritage de ceux du serveur.
- Motif de refus facultatif, envoyé à l'auteur en privé si ses messages privés sont ouverts.
- Blocages temporaires ou définitifs, avec motif.
- Filtre à trois actions : refuser, envoyer en validation, ou masquer le mot. Zone d'essai dans le dashboard.
- Rôles autorisés ou interdits de confession.
- Sondages : durée, choix multiple, résultats masqués jusqu'à la fin.
- Export et import des réglages, sans secret ni identité.
- Statistiques agrégées, sans auteur.
- Historique des modifications de réglages.

## Dashboard

Connexion Discord, puis choix d'un serveur où l'utilisateur a la permission Gérer le serveur. Cette permission est revérifiée côté serveur à chaque enregistrement.

Navigation originale en quatre espaces :
- **Publier** : salons, mode avancé, activation des fonctions.
- **Protéger** : validation, filtre, cooldown, âge du compte, blocages.
- **Personnaliser** : textes, couleurs, boutons, alias, profil, aperçu en direct.
- **Journal** : salon, webhook, informations affichées, exemptions, signalements, contestations, historique.

Un assistant guide la première configuration. Il ne remplace les réglages existants qu'à la dernière étape, après confirmation.

Rendu côté serveur : Express et EJS, avec un peu de JavaScript pour l'aperçu en direct. Sessions en cookie HttpOnly, jeton CSRF sur chaque formulaire, échappement EJS par défaut.

Direction visuelle : ambiance papier et encre, navigation horizontale, thèmes clair et sombre, icônes et textes créés pour Murmure.

## Anonymat et données

- L'identifiant de l'auteur est chiffré en base (AES-256-GCM). Il sert aux blocages, au cooldown et à `/delete`.
- Une empreinte HMAC permet de retrouver un blocage sans déchiffrer.
- L'auteur est visible dans les logs selon les réglages, sauf exemption. Les autres pages du dashboard ne l'affichent pas. Un blocage par confession n'affiche que son numéro.
- Si la validation nominative ou les logs d'identité sont actifs, le membre est averti **avant** l'envoi, et `/checklogs` lui indique s'il est identifié ou exempté. L'activation n'est jamais rétroactive.
- Le texte n'est conservé que pour une confession en attente ou signalée, puis effacé après décision.
- L'hébergeur du bot possède la clé et peut donc techniquement retrouver un auteur. L'aide le dit clairement.

## Approches étudiées

1. **Un projet TypeScript, bot et dashboard séparés en deux processus, SQLite partagé (retenue)** : discord.js, Express et EJS. Simple à héberger, règles communes.
2. **PostgreSQL et deux dépôts** : mieux à très grande échelle, inutilement lourd ici.
3. **Bot sans dashboard** : plus rapide, mais ne répond pas à la demande.

## Vérification

- Tests unitaires : contrôles, filtre, chiffrement, numérotation, permissions.
- Tests d'intégration avec un faux client Discord : publication, déplacement des boutons, fil de réponses, validation.
- Tests des logs : chaque information, exemption par membre et par rôle, échec d'une destination, URL de webhook refusée.
- Tests des routes du dashboard, dont les refus d'accès et le CSRF.
- Essai réel sur un serveur de test avec l'application Discord du propriétaire.

## Points non observés

- Le bas de la page Salons et le détail du mode avancé d'origine : le mode avancé ci-dessus est une proposition.
- Les formulaires, le message de validation et le format des logs : conçus pour Murmure.

## À fournir par le propriétaire

Une application Discord : token, identifiant client et secret client, placés dans un fichier `.env` local et jamais partagés.
