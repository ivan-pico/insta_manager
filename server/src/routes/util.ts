import type { z } from 'zod';
import { AppError, validationError } from '../errors.js';

/** Valida con zod y lanza 422 VALIDATION_ERROR con `details: [{ field, message }]`. */
export function parse<S extends z.ZodType>(schema: S, data: unknown): z.output<S> {
  const res = schema.safeParse(data ?? {});
  if (!res.success) {
    throw validationError(
      res.error.issues.map((i) => ({ field: i.path.map(String).join('.') || '(cuerpo)', message: i.message })),
    );
  }
  return res.data;
}

export function zodIssuesToDetails(error: z.ZodError) {
  return error.issues.map((i) => ({ field: i.path.map(String).join('.') || '(cuerpo)', message: i.message }));
}

export const badRequest = (message: string) => new AppError(400, 'BAD_REQUEST', message);
