import { z } from 'zod';

const normalizedEmail = z
  .string()
  .trim()
  .toLowerCase()
  .email('Email invalido.')
  .max(254, 'Email demasiado largo.');

export const registerSchema = z.object({
  email: normalizedEmail,
  password: z
    .string()
    .min(8, 'La contrasena debe tener al menos 8 caracteres.')
    .max(128, 'La contrasena no puede superar 128 caracteres.'),
  nombre: z.string().trim().min(1, 'El nombre es requerido.').max(100, 'Nombre demasiado largo.'),
  claim_token: z.string().min(1).max(256).optional(),
});

export const loginSchema = z.object({
  email: normalizedEmail,
  password: z.string().min(1, 'La contrasena es requerida.').max(128),
});

export const refreshTokenSchema = z.object({
  refresh_token: z.string().min(1, 'refresh_token es requerido.').max(256),
});

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type RefreshTokenInput = z.infer<typeof refreshTokenSchema>;
