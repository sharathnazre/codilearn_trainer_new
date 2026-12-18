# Hostinger Node.js + MySQL Deployment Guide (codiLearn Training Management System)

This project is pre-configured for **GitHub -> Hostinger Node.js Web App** deployment using **Node.js + TypeScript + Express + Vite + `mysql2/promise`**.

---

## 1. Required Hostinger Environment Variables

In **Hostinger hPanel**, open your Node.js Web App settings -> **Environment Variables** and configure the following exact variables:

```env
MYSQL_HOST=srv1408.hstgr.io
MYSQL_PORT=3306
MYSQL_DATABASE=u732498060_trainerdb
MYSQL_USER=u732498060_trainer
MYSQL_PASSWORD=ENTER_YOUR_NEW_PASSWORD
```

### Important Security Notes
- **Enter `MYSQL_PASSWORD` securely inside Hostinger's Environment Variables panel only.**
- **Never commit real passwords or a `.env` file to GitHub.** (`.gitignore` already excludes `.env*` while keeping `.env.example`).
- Application code **cannot** create or modify Hostinger hosting-level hPanel environment variables automatically — setting these 5 variables in Hostinger hPanel is a required **one-time manual configuration**.
- In production (`NODE_ENV=production`), the server reads `process.env` directly from Hostinger's Node.js runtime and does **not** depend on a `.env` file. Local `.env` files are loaded only during local development (`NODE_ENV !== 'production'`).

---

## 2. Hostinger Build & Start Configuration

Configure your Hostinger Node.js Web App deployment settings as follows:

- **Node.js Version**: `20.x` or `22.x` (`>=20.0.0`)
- **Build Command**:
  ```bash
  npm run build
  ```
  This builds the React/Vite client into `dist/` and bundles `server.ts` into `dist/server.js` using `esbuild` with `mysql2/promise` and zero native SQLite bindings.
- **Start Command**:
  ```bash
  npm start
  ```
  (`npm start` runs `NODE_ENV=production node dist/server.js`.)
- **Port & Host Binding**:
  The server automatically binds to `0.0.0.0` and listens on Hostinger's dynamically injected `process.env.PORT` (defaulting to `3000` only if `PORT` is unset).

---

## 3. Automatic Startup & Idempotent Database Initialization

On every startup, `dist/server.js`:
1. Validates that `MYSQL_HOST`, `MYSQL_PORT`, `MYSQL_DATABASE`, `MYSQL_USER`, and `MYSQL_PASSWORD` are present and logs `configured` / `missing` status without printing any passwords or values.
2. Initializes a single shared `mysql2/promise` connection pool (never creating a pool per request).
3. Verifies connectivity (`SELECT 1 AS connection_test`) and confirms the active database (`SELECT DATABASE()`).
4. Runs `initializeSchema()` (`CREATE TABLE IF NOT EXISTS ...`, safe `ensureColumn()`, and safe `ensureIndex()` checks).
5. Seeds default roles, permissions, sidebar items, and sample data **only** if `user_roles` is empty (`seedDatabaseIfEmpty()`), preserving all existing records.
6. Checks `schema_migrations` and applies any pending **non-destructive** migrations safely (`applyPendingNonDestructiveMigrations()`).
7. Never drops, truncates, or resets tables automatically.

---

## 4. Health Check Verification

After deploying and starting the app, verify:

```text
GET https://trainer.codilearn.com/api/health
```

- **Healthy response (`200 OK`)**:
  Returns `"status": "ok"`, `"database": { "connected": true, "type": "mysql", ... }`, `"version"`, and `"timestamp"`.
- **Disconnected / Misconfigured response (`503 Service Unavailable`)**:
  Returns `"status": "degraded"` with a safe `errorCode` (`MISSING_ENV_VARIABLE`, `ER_ACCESS_DENIED_ERROR`, `ER_BAD_DB_ERROR`, `ECONNREFUSED`, `ETIMEDOUT`, `ENOTFOUND`, or `UNKNOWN_DATABASE_ERROR`) without exposing passwords or secrets.
