# BDSBET — Plateforme de paris sportifs football

Trois parties séparées :

```
bds-bet/
├── database/   schema.sql + seed.sql (MySQL 8 / MariaDB 10.4+)
├── backend/    API Node.js + Express + Socket.IO (port 4000)
└── frontend/   Next.js 16 (App Router, JS, Tailwind 4) (port 3000)
```

## Rôles

| Rôle | Peut… |
|---|---|
| **Superadmin** | créer des admins, charger/retirer leur crédit (solde illimité), régler commission + limites du groupe de chaque admin, fixer des limites individuelles aux joueurs, gérer ligues/cotes/résultats, annuler des tickets, payer les commissions, paramètres globaux, journal d'audit |
| **Admin (caisse)** | créer ses joueurs, les recharger **à partir de son propre solde**, leur reprendre du crédit (retour sur son solde), voir leurs tickets/transactions, suivre sa commission |
| **Joueur** | parier (simple, combiné, live) sur 1X2, double chance, plus/moins 0.5→4.5, les deux équipes marquent ; voir ses paris et son historique |

Limites appliquées à chaque ticket : **limite individuelle du joueur** (superadmin) > **limite du groupe** (admin) > **limite globale**.
Commission admin configurable : aucune, % des mises, ou % du GGR (mises − gains).

## Couverture des matchs

- **`LEAGUES=all` (par défaut)** : toutes les compétitions ESPN (≈ 220 : championnats, 2es/3es divisions, coupes, sélections, amicaux, féminines, jeunes, universitaires), en un seul flux par jour.
- **API-Football** (payant, ≈ 1 200 compétitions, cotes réelles Bet365) : `FIXTURE_PROVIDER=apifootball` + `APIFOOTBALL_KEY` dans `backend/.env`, puis redémarrer le backend.
- Seuls ~15 % des matchs ESPN ont des cotes réelles ; les autres sont cotés par le moteur interne. Le superadmin peut fermer les paris sur ces matchs : *Paramètres → Matchs sans cotes réelles* (ouverts par défaut).

## Données football (100 % gratuit)

Par défaut `FIXTURE_PROVIDER=espn` : API publique ESPN, **sans clé** — calendrier, scores en direct et cotes 1X2 réelles (DraftKings) pour les grands championnats.
Le moteur interne (loi de Poisson) calibre les buts attendus sur ces cotes, génère tous les autres marchés et recalcule les **cotes live** selon le score et la minute (suspension 20 s après un but).
Autres fournisseurs : `footballdata` (football-data.org, clé gratuite, sans cotes) ou `mock` (matchs simulés hors-ligne).

> L'API ESPN n'est pas officiellement documentée : elle peut changer sans préavis. Le superadmin peut toujours saisir un résultat ou une cote à la main.

## Installation

Prérequis : Node.js 20+, MySQL/MariaDB (ex. XAMPP).

```bash
cd backend
npm install
cp .env.example .env        # renseigner DB_USER / DB_PASSWORD, changer les secrets JWT
npm run seed                # crée la base bdsbet (ATTENTION : efface les données existantes)
npm run dev                 # http://localhost:4000
```

```bash
cd frontend
npm install
cp .env.example .env.local  # NEXT_PUBLIC_API_URL=http://localhost:4000
npm run dev                 # http://localhost:3000
```

### Deux interfaces de connexion séparées

| Qui | Où | Comment |
|---|---|---|
| **Joueurs** | site public `http://localhost:3000` | bouton « Se connecter » de l'en-tête (modale). Accueil style casino (`/`), paris sportifs (`/sport`), live (`/live`) |
| **Admins / superadmin** | `http://localhost:3000/<STAFF_LOGIN_PATH>` | chemin secret défini dans `frontend/.env.local` (`STAFF_LOGIN_PATH=...`), jamais lié depuis le site ni envoyé au navigateur. `/staff-login` répond 404 |

Le backend applique la même séparation : `POST /api/auth/login` exige `portal: "player" | "staff"` et refuse (« Identifiants incorrects ») un compte staff sur le site joueur et inversement. Après modification de `STAFF_LOGIN_PATH`, redémarrer `npm run dev`.

Le casino est un aperçu « bientôt disponible » : aucun jeu n'est jouable.

### Mise à jour d'une base existante

```bash
cd backend
npm run migrate   # ajoute les nouvelles tables/colonnes sans toucher aux données (peut être relancé)
```

### Paris sportifs (`/sport`, sur le modèle de sport.maaxbet)

- 3 colonnes à défilement indépendant : menu (recherche, Pré-match / Live, Aujourd'hui / Demain / Semaine / Tout, top compétitions, Football → pays → ligues), contenu, et colonne de droite.
- Contenu : Super promotions, Top ligues (1X2, DC, O/U), Paris en direct, Événements à venir ; pages Événements live, Multi View, Calendrier, Résultats ; calculatrice, impression et réglages.
- **Live Info** : terrain avec la dernière action réelle transmise par ESPN (tir, corner, coup franc, hors-jeu, carton, but…) à sa position, chrono, score et statistiques réelles (possession, tirs, cadrés, corners, cartons, coups francs, buts). Aucune donnée n'est simulée avec ESPN ; mises à jour toutes les 30 s.
- **Vérificateur de ticket** (code du ticket, sans info joueur), **Générateur de pari** (cote visée, type, plage de cotes), **Coupon flottant** avec **coupons réservés** (numéro valable 48 h).
- **Multi bet du jour** (combinés boostés) : **désactivé par défaut**. Le superadmin l'active et le règle dans *Promotions* (boost %, nombre de combinés, sélections, cotes min/max, mise max, horizon). Le boost est réellement appliqué au gain.

Connexion initiale (via le chemin secret) : **superadmin / superadmin123** — à changer tout de suite (Paramètres → Changer le mot de passe).

## Tests

```bash
cd backend
npm test    # base dédiée bdsbet_test recréée à chaque exécution, fournisseur mock
```

Couvre : refresh token, hiérarchie et droits, dépôts/retraits (solde insuffisant), limites groupe vs individuelle, cotes modifiées, combiné gagnant, match annulé (remboursement), pari perdu, commissions.

## Tâches automatiques (backend)

| Fréquence | Tâche |
|---|---|
| 30 s | scores live, cotes live, règlement des matchs terminés |
| 10 min | calendrier + cotes pré-match |
| 5 min | rattrapage des règlements |
| 1er du mois | génération des commissions du mois précédent (à payer par le superadmin) |
