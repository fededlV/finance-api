export interface AuthUser {
  id: number;
  email: string;
}

export interface Env {
  financeDB: D1Database;
  JWT_SECRET: string;
  ALLOWED_ORIGINS?: string;
  OWNER_EMAIL?: string;
  OWNER_CLAIM_TOKEN?: string;
  AUTH_RATE_LIMITER?: RateLimit;
}

export interface AppVariables {
  validatedBody?: unknown;
  authUser?: AuthUser;
}
