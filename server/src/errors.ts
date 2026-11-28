export type ErrorDetail = { field: string; message: string };

/** Error de aplicación que se traduce a `{ error: { code, message, details? } }`. */
export class AppError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
    public readonly details?: ErrorDetail[],
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export const notFound = (what = 'Recurso') =>
  new AppError(404, 'NOT_FOUND', `${what} no encontrado`);

export const validationError = (details: ErrorDetail[], message = 'Datos no válidos') =>
  new AppError(422, 'VALIDATION_ERROR', message, details);

export const conflict = (code: string, message: string) => new AppError(409, code, message);
