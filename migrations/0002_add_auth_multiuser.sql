-- Migration number: 0002_add_auth_multiuser.sql
PRAGMA defer_foreign_keys = ON;

CREATE TABLE IF NOT EXISTS usuarios (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  email         TEXT    NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT    NOT NULL,
  nombre        TEXT    NOT NULL,
  creado_en     TEXT    NOT NULL DEFAULT (datetime('now')),
  modificado_en TEXT    DEFAULT NULL
);

CREATE TABLE IF NOT EXISTS refresh_tokens (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  usuario_id        INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  token_hash        TEXT    NOT NULL UNIQUE,
  familia_id        TEXT    NOT NULL,
  familia_creado_en TEXT    NOT NULL DEFAULT (datetime('now')),
  expira_en         TEXT    NOT NULL,
  revocado_en       TEXT    DEFAULT NULL,
  creado_en         TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_refresh_tokens_usuario ON refresh_tokens(usuario_id);
CREATE INDEX IF NOT EXISTS idx_refresh_tokens_familia ON refresh_tokens(familia_id);

CREATE TABLE gastos_bak AS SELECT * FROM gastos;
CREATE TABLE ingresos_bak AS SELECT * FROM ingresos;
CREATE TABLE ahorros_bak AS SELECT * FROM ahorros;
CREATE TABLE presupuestos_bak AS SELECT * FROM presupuestos;

CREATE TABLE periodos_new (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  usuario_id      INTEGER DEFAULT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  mes             INTEGER NOT NULL,
  anio            INTEGER NOT NULL,
  dinero_inicial  INTEGER NOT NULL DEFAULT 0,
  tipo_cambio_usd REAL    DEFAULT NULL,
  creado_en       TEXT    NOT NULL DEFAULT (datetime('now')),
  UNIQUE(usuario_id, mes, anio)
);

INSERT INTO periodos_new (id, usuario_id, mes, anio, dinero_inicial, tipo_cambio_usd, creado_en)
SELECT id, NULL, mes, anio, dinero_inicial, tipo_cambio_usd, creado_en
FROM periodos;

DROP TABLE periodos;
ALTER TABLE periodos_new RENAME TO periodos;

INSERT INTO gastos SELECT * FROM gastos_bak;
INSERT INTO ingresos SELECT * FROM ingresos_bak;
INSERT INTO ahorros SELECT * FROM ahorros_bak;
INSERT INTO presupuestos SELECT * FROM presupuestos_bak;

DROP TABLE gastos_bak;
DROP TABLE ingresos_bak;
DROP TABLE ahorros_bak;
DROP TABLE presupuestos_bak;

CREATE INDEX IF NOT EXISTS idx_periodos_usuario ON periodos(usuario_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_periodos_legacy_mes_anio
  ON periodos(mes, anio)
  WHERE usuario_id IS NULL;
