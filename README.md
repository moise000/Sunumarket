# SunuMarket — supermarché en ligne (Sénégal)

Boutique + administration. **Node 22, zéro dépendance npm**, SQLite (`node:sqlite`), pages rendues côté serveur, images sur **Cloudinary**.
« SunuMarket » est un nom provisoire : changez-le dans Administration > Paramètres.

## Démarrer
```bash
cp .env.example .env     # renseignez SESSION_SECRET (32+ caractères aléatoires), ADMIN_EMAIL, ADMIN_PASSWORD
npm start                # http://localhost:3000  — administration : /admin
npm test                 # 14 tests
```
Au premier démarrage : base créée, compte administrateur créé (ADMIN_EMAIL / ADMIN_PASSWORD) et **catalogue de démonstration fictif** chargé (SEED_DEMO=false pour le désactiver). Supprimez-le en un clic : Paramètres > « Supprimer les contenus de démonstration ».

## Images avec Cloudinary
1. Compte sur cloudinary.com > Console > *Settings > API Keys* : copiez la valeur « API Environment variable ».
2. Dans `.env` : `CLOUDINARY_URL=cloudinary://API_KEY:API_SECRET@CLOUD_NAME` (dossier : `CLOUDINARY_FOLDER`).
3. Redémarrez. Les images téléversées dans l'admin (produit, packs, catégories, logo, galerie de produit) partent vers Cloudinary (envoi signé côté serveur : le secret ne quitte jamais le serveur) ; l'URL https est stockée, et la boutique affiche des versions optimisées (WebP/AVIF automatiques, tailles adaptées).
4. Sans ces variables : repli automatique sur le disque (`UPLOAD_DIR`).

## Fonctionnalités
- **Client** : accueil, rayons, recherche, filtres/tri, promotions, packs, fiche produit (galerie), panier (cookie), code promo, commande sans compte (zone de livraison avec frais, paiement à la livraison / Wave / Orange Money par référence), confirmation, suivi par numéro + téléphone, contact, pages légales, sitemap.
- **Admin** : tableau de bord (ventes, alertes de stock), commandes (statuts, livreur, paiement, bon de livraison imprimable), clients, livreurs, zones de livraison, produits (prix promo avec date de fin, stock, galerie), packs composés (stock calculé), catégories, stock (ajustement groupé + historique), codes promo, messages, statistiques, paramètres, utilisateurs.
- **Sécurité** : CSP stricte, sessions + CSRF, mots de passe scrypt, limitation de débit, validation des images par octets magiques, prix et stock revérifiés côté serveur à chaque commande, transaction atomique (stock/coupon).

## À savoir
- Le paiement Wave / Orange Money est **manuel** (le client paie au numéro de la boutique et indique sa référence ; vous marquez « Payé » dans l'admin). Un paiement en ligne automatique (API Wave / Orange Money, PayDunya, CinetPay…) est l'étape suivante.
- Pas de compte client ni de notifications SMS/WhatsApp automatiques dans cette version.
- Hébergement : un serveur Node 22 avec disque persistant (données : `DATABASE_URL`). Mettez `APP_URL` en https et `TRUST_PROXY=true` derrière un proxy. Sauvegarde : `npm run backup`.


## Sécurité

**Déjà en place**
- Mots de passe hachés (scrypt), sessions stockées hachées, cookies `HttpOnly` / `Secure` / `SameSite` (Strict pour l’admin), expiration par inactivité (2 h) et absolue (12 h).
- Protection CSRF (jeton + contrôle d’origine), CSP stricte sans script en ligne, `X-Frame-Options`, `nosniff`, HSTS, `Referrer-Policy`, `Permissions-Policy`.
- Envois d’images contrôlés (octets magiques, taille, extension) ; aucun fichier téléversé n’est exécuté.
- Limitation de débit : connexion (par IP et par e-mail), formulaires publics, codes promo, suivi de commande, et **limiteur global par IP** (360 lectures / 90 écritures par minute).
- **Anti-abus des commandes** : le stock étant réservé dès la commande, un même numéro est limité à 4 commandes par heure et 5 commandes « nouvelles » simultanées.
- **Données clients protégées** : la page de confirmation n’est visible que par le navigateur qui a passé la commande (cookie signé) ; sinon le suivi exige le code ET le téléphone. Les pages de commande, de suivi et d’admin ne sont jamais mises en cache et n’envoient aucun `Referer` à d’autres sites.
- **Double authentification (TOTP)** pour l’admin : Administration > Mon compte > Double authentification (Google Authenticator, Microsoft Authenticator, Authy…). Codes à usage unique ; un administrateur peut réinitialiser la 2FA d’un collègue (Utilisateurs).
- **Journal de sécurité** (Administration > Journal de sécurité) : connexions, échecs, blocages, changements de statut, de paiement, de produits, de paramètres et de comptes (12 mois).
- Mots de passe refusés s’ils sont courants, trop simples ou contiennent l’e-mail.

**À faire avant la mise en ligne**
1. `SESSION_SECRET` : nouvelle valeur aléatoire de 48 octets (`node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`). Ne réutilisez jamais une valeur déjà partagée.
2. Changez le mot de passe administrateur (Mon compte) et **activez la 2FA**.
3. `APP_URL` en `https://…` et `TRUST_PROXY=true` derrière Railway/Render/Nginx (sinon toutes les limitations partagent la même IP).
4. Base et images sur un **volume persistant** + sauvegardes régulières de `data/`. Cloudinary pour les images.
5. Ne committez jamais `.env` ; supprimez les données de démonstration (Paramètres > Supprimer la démo).

## Exploitation (tenir dans la durée)

- **Supervision** : `GET /sante` renvoie `{ok:true}` (503 si la base ne répond pas). Branchez-y UptimeRobot ou le contrôle de santé de l’hébergeur.
- **Sauvegardes automatiques** : une par jour (base via `VACUUM INTO` + images privées), les `BACKUP_KEEP` (14) dernières sont gardées dans `data/backups`. `BACKUP_EVERY_HOURS` (24) règle la fréquence. Page **Admin → Système et sauvegardes** : état, sauvegarde immédiate, téléchargement. **Téléchargez-en régulièrement une copie hors du serveur.**
- **Restauration** : arrêter le serveur, remplacer `data/marche.db` par le `marche.db` de la sauvegarde, supprimer `marche.db-wal` et `marche.db-shm`, redémarrer.
- **Contrôle** : `npm run check` (intégrité SQLite, clés étrangères, stocks négatifs, cohérence des totaux de commandes).
- **Nettoyage automatique** (toutes les heures) : sessions expirées, limiteurs, journal > 1 an, statistiques > 400 jours, notifications lues > 120 jours, `PRAGMA optimize`.
- **Erreurs** : chaque erreur serveur affiche une référence (`[erreur REF]` dans les journaux) à communiquer pour diagnostiquer.
- **Photos** : réduites à 1600 px et converties en WebP dans le navigateur avant l’envoi (≈ 5× plus légères) ; avec Cloudinary, l’original est aussi réduit à l’envoi et servi en AVIF/WebP automatique (`f_auto,q_auto`).
- **Exports** : commandes et clients en CSV (Excel, `;`, UTF-8) depuis la liste des commandes. **Import** du catalogue : Admin → Import CSV (modèle téléchargeable).
- **Production** : `SEED_DEMO=false`, `APP_URL` en https, `TRUST_PROXY=true` derrière un proxy, disque persistant pour `data/`, nouveau `SESSION_SECRET`, mot de passe admin changé, 2FA activée.
- **WhatsApp client** : un message est préparé à la réception et à chaque changement de statut (page de la commande → « Messages WhatsApp au client »). Sans configuration, l'admin l'envoie d'un clic. Avec `WHATSAPP_TOKEN` + `WHATSAPP_PHONE_ID` (API WhatsApp Business de Meta, voir `.env.example`), l'envoi est automatique (3 essais, puis « Échec » avec renvoi manuel). Pour écrire à un client qui n'a pas contacté la boutique depuis 24 h, Meta impose un modèle approuvé : renseignez `WHATSAPP_TEMPLATE` (une variable `{{1}}`).

## Déploiement sur Render (+ GitHub)

1. Poussez le dossier sur GitHub. Le fichier `.gitignore` empêche d'envoyer `.env`, la base `data/` et les images `uploads/` : **vérifiez qu'aucun de ces éléments n'est déjà sur GitHub** (sinon changez SESSION_SECRET et les mots de passe).
2. Sur Render : New → Blueprint → choisissez le dépôt (le fichier `render.yaml` crée le service, le disque persistant `/var/data` et les variables).
3. Renseignez les variables « à saisir » : `APP_URL` (https://votre-domaine), `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `CLOUDINARY_URL`. `SESSION_SECRET` est généré automatiquement.
4. Les sauvegardes sont écrites à côté de la base (`/var/data/backups`). Téléchargez-en une régulièrement depuis Admin → Système.
5. Offre gratuite de Render : pas de disque persistant, donc les commandes seraient perdues à chaque redémarrage — prenez au minimum l'offre « Starter » avec disque.
6. Au premier lancement, le tableau de bord de l'admin affiche la liste « Pour ouvrir la boutique » (produits, zones de livraison, paiement, contact, 2FA…).

## Alertes de nouvelle commande

- **Dans l'admin (toujours actif, gratuit)** : toutes les 15 s, le tableau de bord vérifie les nouveautés. Une bannière s'affiche, la pastille de la cloche se met à jour, le titre de l'onglet clignote si la page est en arrière-plan et, si le bouton haut-parleur est activé, un son retentit. Laisser l'admin ouvert sur le téléphone ou l'ordinateur de la boutique.
- **WhatsApp à l'équipe (avec l'envoi automatique Meta)** : chaque nouvelle commande envoie un message aux numéros listés dans Paramètres → Contact → « Alertes WhatsApp ». Nécessite `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_ID` et `WHATSAPP_AUTO` (voir plus haut) ; le modèle de message (`WHATSAPP_TEMPLATE`) doit avoir une seule variable `{{1}}`.
