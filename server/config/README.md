# PMS Multi-Database Config (`tenants.json`)

This folder contains **`tenants.json`** — a zero-secret manifest (safe to commit to Git) that maps each **Domain / Login Code** to its own dedicated PostgreSQL database on the server's `DATABASE_URL` cluster.

## Adding a New Tenant Database (Local & Production)

1. Add a new entry in `server/config/tenants.json`:
   ```json
   "003": {
     "domains": ["junction"],
     "database": "pms_junction",
     "autoCreate": true,
     "seed": {
       "code": "JUNCTION",
       "name": "Junction City",
       "adminEmail": "admin@junction.com",
       "currency": "MMK",
       "timezone": "Asia/Yangon",
       "mustChangePassword": true
     }
   }
   ```
2. Restart local dev server (`npm run dev`) or push to GitHub (`git push`) for DigitalOcean auto-deploy.
3. On startup, `bootstrapDatabases` automatically:
   - Creates the PostgreSQL database if it does not exist yet
   - Runs `prisma db push --skip-generate` across every configured database
   - Seeds the new company, full permissions catalog, and initial Super Admin user (initial password: `DEFAULT_TENANT_ADMIN_PASSWORD` env or `Admin@123`, forcing password change on first login) — only when the DB is empty (never overwrites existing data)

## Optional Separate-Host Override

If a tenant ever needs a completely separate PostgreSQL server/host, you can optionally place `domains.json` + `databases.json` in `FOLDER_CFG` (or set `PMS_DOMAINS_JSON` / `PMS_DATABASES_JSON` env vars). Those override `tenants.json` automatically without changing code.
