import { AppError } from '../middlewares/error.middleware';
import type { LoginInput, RegisterInput } from '../schemas/auth.schema';
import type { Usuario, UsuarioPublico } from '../types/models';
import {
  ACCESS_TOKEN_TTL_SECONDS,
  generateRefreshToken,
  hashPassword,
  runDummyPasswordCheck,
  sha256Hex,
  signAccessToken,
  timingSafeEqualStrings,
  verifyPassword,
} from '../utils/crypto';

export interface AuthTokensResponse {
  access_token: string;
  refresh_token: string;
  expires_in: number;
}

export interface AuthSessionResponse extends AuthTokensResponse {
  usuario: UsuarioPublico;
}

interface RefreshTokenRow {
  id: number;
  usuario_id: number;
  email: string;
  familia_id: string;
  familia_creado_en: string;
  revocado_en: string | null;
  is_expired: number;
  is_family_expired: number;
  revoked_age_seconds: number | null;
}

const isUniqueError = (err: unknown): boolean =>
  err instanceof Error && err.message.includes('UNIQUE constraint failed');

const getChanges = (res: D1Result<unknown>): number =>
  (res.meta as { changes?: number } | undefined)?.changes ?? 0;

const cleanupStaleRefreshTokens = async (db: D1Database, usuarioId: number): Promise<void> => {
  await db
    .prepare(
      `DELETE FROM refresh_tokens
       WHERE usuario_id = ?
         AND julianday('now') - julianday(COALESCE(revocado_en, expira_en)) > 7`,
    )
    .bind(usuarioId)
    .run();
};

const issueInitialSession = async (
  db: D1Database,
  usuario: UsuarioPublico,
  jwtSecret: string | undefined,
): Promise<AuthSessionResponse> => {
  const refreshToken = generateRefreshToken();
  const [accessToken, tokenHash] = await Promise.all([
    signAccessToken({ id: usuario.id, email: usuario.email }, jwtSecret),
    sha256Hex(refreshToken),
  ]);
  const familiaId = crypto.randomUUID();

  await db
    .prepare(
      `INSERT INTO refresh_tokens (usuario_id, token_hash, familia_id, expira_en)
       VALUES (?, ?, ?, datetime('now', '+30 days'))`,
    )
    .bind(usuario.id, tokenHash, familiaId)
    .run();

  return {
    usuario,
    access_token: accessToken,
    refresh_token: refreshToken,
    expires_in: ACCESS_TOKEN_TTL_SECONDS,
  };
};

export const registerUser = async (
  db: D1Database,
  input: RegisterInput,
  config: { jwtSecret?: string; ownerEmail?: string; ownerClaimToken?: string },
): Promise<AuthSessionResponse> => {
  const email = input.email.trim().toLowerCase();
  const normalizedOwner = config.ownerEmail?.trim().toLowerCase();
  const isOwnerEmail = Boolean(normalizedOwner && email === normalizedOwner);

  if (isOwnerEmail) {
    const expectedToken = config.ownerClaimToken?.trim();
    if (
      !expectedToken ||
      !input.claim_token ||
      !timingSafeEqualStrings(input.claim_token, expectedToken)
    ) {
      throw new AppError('Token de reclamacion invalido.', 403);
    }
  }

  const passwordHash = await hashPassword(input.password);
  const insertStmt = db
    .prepare(`INSERT INTO usuarios (email, password_hash, nombre) VALUES (?, ?, ?)`)
    .bind(email, passwordHash, input.nombre);

  try {
    if (isOwnerEmail) {
      await db.batch([
        insertStmt,
        db.prepare(`UPDATE periodos SET usuario_id = last_insert_rowid() WHERE usuario_id IS NULL`),
      ]);
    } else {
      await insertStmt.run();
    }
  } catch (error: unknown) {
    if (isUniqueError(error)) {
      throw new AppError('El email ya esta registrado.', 409);
    }
    throw error;
  }

  const usuario = await db
    .prepare(`SELECT id, email, nombre, creado_en FROM usuarios WHERE email = ?`)
    .bind(email)
    .first<UsuarioPublico>();

  if (!usuario) {
    throw new AppError('No se pudo crear el usuario.', 500);
  }

  return issueInitialSession(db, usuario, config.jwtSecret);
};

export const loginUser = async (
  db: D1Database,
  input: LoginInput,
  jwtSecret: string | undefined,
): Promise<AuthSessionResponse> => {
  const email = input.email.trim().toLowerCase();
  const user = await db
    .prepare(
      `SELECT id, email, nombre, password_hash, creado_en, modificado_en FROM usuarios WHERE email = ?`,
    )
    .bind(email)
    .first<Usuario>();

  if (!user) {
    await runDummyPasswordCheck(input.password);
    throw new AppError('Credenciales invalidas.', 401);
  }

  const valid = await verifyPassword(input.password, user.password_hash);
  if (!valid) {
    throw new AppError('Credenciales invalidas.', 401);
  }

  await cleanupStaleRefreshTokens(db, user.id);
  const publicUser: UsuarioPublico = {
    id: user.id,
    email: user.email,
    nombre: user.nombre,
    creado_en: user.creado_en,
  };
  return issueInitialSession(db, publicUser, jwtSecret);
};

export const refreshSession = async (
  db: D1Database,
  refreshToken: string,
  jwtSecret: string | undefined,
): Promise<AuthTokensResponse> => {
  const tokenHash = await sha256Hex(refreshToken);
  const row = await db
    .prepare(
      `SELECT rt.id, rt.usuario_id, u.email, rt.familia_id, rt.familia_creado_en, rt.revocado_en,
              (julianday(rt.expira_en) <= julianday('now')) AS is_expired,
              ((julianday('now') - julianday(rt.familia_creado_en)) >= 90.0) AS is_family_expired,
              CASE WHEN rt.revocado_en IS NULL THEN NULL
                   ELSE (julianday('now') - julianday(rt.revocado_en)) * 86400.0 END AS revoked_age_seconds
       FROM refresh_tokens rt
       JOIN usuarios u ON u.id = rt.usuario_id
       WHERE rt.token_hash = ?`,
    )
    .bind(tokenHash)
    .first<RefreshTokenRow>();

  if (!row || row.is_expired === 1 || row.is_family_expired === 1) {
    throw new AppError('Token de refresco invalido o expirado.', 401);
  }

  if (row.revocado_en !== null) {
    if (row.revoked_age_seconds !== null && row.revoked_age_seconds >= 10) {
      await db
        .prepare(
          `UPDATE refresh_tokens SET revocado_en = datetime('now')
           WHERE usuario_id = ? AND familia_id = ? AND revocado_en IS NULL`,
        )
        .bind(row.usuario_id, row.familia_id)
        .run();
    }
    throw new AppError('Token de refresco invalido o revocado.', 401);
  }

  const nextRefreshToken = generateRefreshToken();
  const [nextAccessToken, nextTokenHash] = await Promise.all([
    signAccessToken({ id: row.usuario_id, email: row.email }, jwtSecret),
    sha256Hex(nextRefreshToken),
  ]);

  const [revokeResult] = await db.batch([
    db
      .prepare(
        `UPDATE refresh_tokens SET revocado_en = datetime('now') WHERE id = ? AND revocado_en IS NULL`,
      )
      .bind(row.id),
    db
      .prepare(
        `INSERT INTO refresh_tokens (usuario_id, token_hash, familia_id, familia_creado_en, expira_en)
         SELECT ?, ?, ?, ?, MIN(datetime('now', '+30 days'), datetime(?, '+90 days'))
         WHERE changes() = 1`,
      )
      .bind(
        row.usuario_id,
        nextTokenHash,
        row.familia_id,
        row.familia_creado_en,
        row.familia_creado_en,
      ),
  ]);

  if (getChanges(revokeResult) === 0) {
    throw new AppError('Token de refresco invalido o revocado.', 401);
  }

  await cleanupStaleRefreshTokens(db, row.usuario_id);
  return {
    access_token: nextAccessToken,
    refresh_token: nextRefreshToken,
    expires_in: ACCESS_TOKEN_TTL_SECONDS,
  };
};

export const logoutSession = async (db: D1Database, refreshToken: string): Promise<void> => {
  const tokenHash = await sha256Hex(refreshToken);
  await db
    .prepare(
      `UPDATE refresh_tokens SET revocado_en = datetime('now') WHERE token_hash = ? AND revocado_en IS NULL`,
    )
    .bind(tokenHash)
    .run();
};

export const logoutAllSessions = async (db: D1Database, usuarioId: number): Promise<void> => {
  await db
    .prepare(
      `UPDATE refresh_tokens SET revocado_en = datetime('now') WHERE usuario_id = ? AND revocado_en IS NULL`,
    )
    .bind(usuarioId)
    .run();
};

export const getUsuarioPublicoById = async (
  db: D1Database,
  usuarioId: number,
): Promise<UsuarioPublico> => {
  const user = await db
    .prepare(`SELECT id, email, nombre, creado_en FROM usuarios WHERE id = ?`)
    .bind(usuarioId)
    .first<UsuarioPublico>();

  if (!user) {
    throw new AppError('No autorizado.', 401);
  }
  return user;
};
