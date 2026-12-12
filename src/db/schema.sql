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

CREATE TABLE IF NOT EXISTS categorias (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  nombre    TEXT    NOT NULL UNIQUE,
  icono     TEXT    NOT NULL,
  color     TEXT    NOT NULL
);

CREATE TABLE IF NOT EXISTS periodos (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  usuario_id      INTEGER DEFAULT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  mes             INTEGER NOT NULL,
  anio            INTEGER NOT NULL,
  dinero_inicial  INTEGER NOT NULL DEFAULT 0,
  tipo_cambio_usd REAL    DEFAULT NULL,
  creado_en       TEXT    NOT NULL DEFAULT (datetime('now')),
  UNIQUE(usuario_id, mes, anio)
);

CREATE TABLE IF NOT EXISTS gastos (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  periodo_id    INTEGER NOT NULL REFERENCES periodos(id) ON DELETE CASCADE,
  categoria_id  INTEGER NOT NULL REFERENCES categorias(id),
  descripcion   TEXT    NOT NULL,
  monto         INTEGER NOT NULL CHECK(monto > 0),
  fecha         TEXT    NOT NULL,
  nota          TEXT    DEFAULT NULL,
  creado_en     TEXT    NOT NULL DEFAULT (datetime('now')),
  modificado_en TEXT    DEFAULT NULL
);

CREATE TABLE IF NOT EXISTS ahorros (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  periodo_id   INTEGER NOT NULL REFERENCES periodos(id) ON DELETE CASCADE,
  descripcion  TEXT    NOT NULL,
  monto        INTEGER NOT NULL CHECK(monto > 0),
  moneda       TEXT    NOT NULL DEFAULT 'ARS' CHECK(moneda IN ('ARS', 'USD')),
  origen       TEXT    DEFAULT NULL,
  fecha        TEXT    NOT NULL,
  nota         TEXT    DEFAULT NULL,
  creado_en    TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS presupuestos (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  periodo_id    INTEGER NOT NULL REFERENCES periodos(id) ON DELETE CASCADE,
  categoria_id  INTEGER NOT NULL REFERENCES categorias(id),
  monto_limite  INTEGER NOT NULL CHECK(monto_limite > 0),
  UNIQUE(periodo_id, categoria_id)
);

CREATE TABLE IF NOT EXISTS ingresos (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  periodo_id    INTEGER NOT NULL REFERENCES periodos(id) ON DELETE CASCADE,
  descripcion   TEXT    NOT NULL,
  monto         INTEGER NOT NULL CHECK(monto > 0),
  fecha         TEXT    NOT NULL,
  nota          TEXT    DEFAULT NULL,
  creado_en     TEXT    NOT NULL DEFAULT (datetime('now')),
  modificado_en TEXT    DEFAULT NULL
);

CREATE INDEX IF NOT EXISTS idx_refresh_tokens_usuario ON refresh_tokens(usuario_id);
CREATE INDEX IF NOT EXISTS idx_refresh_tokens_familia ON refresh_tokens(familia_id);
CREATE INDEX IF NOT EXISTS idx_periodos_usuario       ON periodos(usuario_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_periodos_legacy_mes_anio
  ON periodos(mes, anio)
  WHERE usuario_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_gastos_periodo         ON gastos(periodo_id);
CREATE INDEX IF NOT EXISTS idx_gastos_categoria       ON gastos(categoria_id);
CREATE INDEX IF NOT EXISTS idx_gastos_fecha           ON gastos(fecha);
CREATE INDEX IF NOT EXISTS idx_ahorros_periodo        ON ahorros(periodo_id);
CREATE INDEX IF NOT EXISTS idx_ahorros_moneda         ON ahorros(moneda);
CREATE INDEX IF NOT EXISTS idx_ingresos_periodo       ON ingresos(periodo_id);

INSERT OR IGNORE INTO categorias (nombre, icono, color) VALUES
  ('Alimentación',     'cart',                  '#FF6B6B'),
  ('Transporte',       'car',                   '#4ECDC4'),
  ('Salud',            'heart',                 '#FF8C42'),
  ('Entretenimiento',  'game-controller',        '#A855F7'),
  ('Servicios',        'flash',                 '#3B82F6'),
  ('Indumentaria',     'shirt',                 '#EC4899'),
  ('Educación',        'book',                  '#F59E0B'),
  ('Otros',            'ellipsis-horizontal',   '#6B7280');
