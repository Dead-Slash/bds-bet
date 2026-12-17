# Déploiement BDSBET (même VPS que Soldivo : 57.131.196.9)

| Élément | Où |
|---|---|
| Site joueurs | http://57.131.196.9:8080 |
| Connexion admin / superadmin | http://57.131.196.9:8080/<STAFF_LOGIN_PATH> (valeur dans `/opt/bdsbet/frontend/.env.production`) |
| SSH | `ssh -i ~/.ssh/soldivo_vps ubuntu@57.131.196.9` |
| Code | `/opt/bdsbet` (backend, frontend, database, deploy) |
| Secrets | `/opt/bdsbet/backend/.env` (base, JWT, `SUPERADMIN_INITIAL_PASSWORD`), `/opt/bdsbet/frontend/.env.production` |
| Processus | pm2 : `bdsbet-api` (4100), `bdsbet-web` (3100), relancés au démarrage |
| Proxy | nginx `/etc/nginx/sites-available/bdsbet` (copie de `nginx-bdsbet.conf`), port 8080 |
| Base | MariaDB, base `bdsbet`, utilisateur `bdsbet` (séparée de Soldivo) |
| Pare-feu | ufw : 8080/tcp ouvert |

Soldivo n'est pas touché : il garde le port 80 et ses processus `soldivo-api` / `soldivo-web` (3000 / 4000).

Mot de passe initial du superadmin (à changer après la 1re connexion) :

```bash
ssh -i ~/.ssh/soldivo_vps ubuntu@57.131.196.9 "grep SUPERADMIN_INITIAL_PASSWORD /opt/bdsbet/backend/.env; grep STAFF_LOGIN_PATH /opt/bdsbet/frontend/.env.production"
```

Le site est en HTTP : `COOKIE_SECURE=false` dans `backend/.env`. À retirer lors du passage en HTTPS.

## Mettre à jour le site

```bash
tar czf /tmp/bdsbet.tgz --exclude=node_modules --exclude=.next --exclude=.env --exclude=.env.local --exclude=.git backend frontend database deploy
```

```bash
scp -i ~/.ssh/soldivo_vps /tmp/bdsbet.tgz ubuntu@57.131.196.9:/tmp/
```

```bash
ssh -i ~/.ssh/soldivo_vps ubuntu@57.131.196.9 'cd /opt/bdsbet && tar xzf /tmp/bdsbet.tgz && (cd backend && npm ci --omit=dev && npm run migrate) && (cd frontend && npm ci && npm run build) && pm2 restart bdsbet-api bdsbet-web'
```

Ne jamais lancer `npm run seed` en production : il efface toutes les données.

## Données des matchs

ESPN refuse l'adresse IP du VPS (HTTP 403 sur les calendriers) : avec `FIXTURE_PROVIDER=espn`, aucun match n'est importé.
Changer de fournisseur dans `/opt/bdsbet/backend/.env` puis `pm2 restart bdsbet-api` :

- `FIXTURE_PROVIDER=apifootball` + `APIFOOTBALL_KEY=...` (payant, cotes réelles), ou
- `FIXTURE_PROVIDER=footballdata` + `FOOTBALLDATA_KEY=...` (gratuit, peu de compétitions, sans cotes réelles), ou
- `FIXTURE_PROVIDER=mock` (matchs simulés, pour une démo).
