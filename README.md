# Murmure

Bot Discord de confessions anonymes, avec dashboard web. Toutes les fonctions sont ouvertes.

## Installation

Il faut Node.js 20.12 ou plus récent. Garde la même version pour `npm install` et pour le lancement.

1. Crée une application sur <https://discord.com/developers/applications>.
2. Dans **Bot**, génère le token. Aucun « Privileged Intent » n'est nécessaire.
3. Dans **OAuth2**, copie l'identifiant et le secret client, puis ajoute la redirection `http://localhost:3000/callback`.
4. Dans ce dossier :

   ```sh
   npm install
   cp .env.example .env
   chmod 600 .env
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```

5. Remplis `.env`. La valeur affichée par la dernière commande va dans `MURMURE_KEY`.

## Lancement

```sh
node index.js
```

Le bot et le dashboard démarrent ensemble. `npm run bot` et `npm run web` les lancent séparément, si besoin (Node.js 24 ou plus récent).

Ouvre <http://localhost:3000>, invite Murmure, puis suis l'**Assistant**.

## Accès au dashboard

- Un membre voit seulement les serveurs qu'il gère **et** où Murmure est présent.
- Le propriétaire de l'application Discord (ou les membres de son équipe) est reconnu comme développeur. Il peut régler tous les serveurs et ouvrir la page **Développeur** : pause générale, statut, blocage général, départ d'un serveur.
- Pour ajouter d'autres développeurs, mets leurs identifiants dans `DEVELOPER_IDS`, séparés par des virgules. Cet accès est total : ne le donne qu'à des personnes de confiance.

## Régler Murmure depuis Discord

Une seule commande : `/config` (permission « Gérer le serveur », ou développeur du bot). Elle ouvre un panneau privé avec un menu de pages, des boutons et des formulaires. Il partage la même base que le dashboard.

- Chaque choix est enregistré aussitôt.
- Active **Publier → Réglages par salon** pour régler un salon à part.
- La page **Développeur** n'apparaît que pour le développeur du bot.

## Boutons et avertissements

- Les boutons restent sous toutes les confessions. Pour en garder moins : `/config` → **Personnaliser**.
- `/config` → **Remettre les boutons disparus** remet ceux qui ont disparu sous les derniers messages.
- L'auteur reçoit un message privé quand on lui fait écho. Il le coupe avec le bouton du message ou `/notify` ; le serveur le coupe pour tous avec `/config` → **Publier**.

## Logs

Dans **Journal** :
- choisis un salon, un webhook, ou les deux ;
- coche les informations à afficher (auteur, identifiant, texte…) ;
- ajoute les rôles et les membres à masquer dans le salon de logs (le webhook montre toujours tous les auteurs, et le formulaire l'indique) ;
- vérifie avec **Envoyer un test**.

Quand l'auteur est visible, le membre en est averti dans le formulaire, avant l'envoi. Un message envoyé sans cet avertissement ne révèle jamais son auteur par la suite.

Le bot doit pouvoir voir les salons de logs et de relecture, et y écrire.

## Hébergement

- Mets l'adresse publique en `https://` dans `BASE_URL`, et ajoute `<BASE_URL>/callback` aux redirections Discord.
- Place le dashboard derrière un proxy HTTPS (Caddy, Nginx).
- Le bot et le dashboard doivent partager le même fichier `DATABASE_PATH`, sur la même machine.
- Sauvegarde `data/` **et** `MURMURE_KEY`, séparément. Sans la clé, les identités et le webhook sont illisibles.

La personne qui héberge Murmure détient la clé et peut techniquement retrouver un auteur.

## Vérification

```sh
npm run check
npm test
```
