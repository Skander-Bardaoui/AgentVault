import type { IpcErrorCode } from '../channels';

export class AppError extends Error {
  readonly code: IpcErrorCode;

  constructor(code: IpcErrorCode, message: string, options?: { cause?: unknown }) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    if (options?.cause !== undefined) {
      (this as { cause?: unknown }).cause = options.cause;
    }
  }
}

export class ValidationError extends AppError {
  constructor(message: string) {
    super('VALIDATION', message);
    this.name = 'ValidationError';
  }
}

export class NotFoundError extends AppError {
  constructor(message: string) {
    super('NOT_FOUND', message);
    this.name = 'NotFoundError';
  }
}

interface SqliteErrorLike {
  code?: string;
  message?: string;
}

function isSqliteError(error: unknown): error is SqliteErrorLike {
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  const code = (error as SqliteErrorLike).code;
  return typeof code === 'string' && code.startsWith('SQLITE_');
}

/**
 * Converts any thrown value into a sanitized AppError. Raw SQL and driver
 * messages are never forwarded to the renderer.
 */
export function toAppError(error: unknown): AppError {
  if (error instanceof AppError) {
    return error;
  }

  if (isSqliteError(error)) {
    if (error.code === 'SQLITE_CONSTRAINT_UNIQUE' || error.code === 'SQLITE_CONSTRAINT_PRIMARYKEY') {
      return new AppError('CONFLICT', 'A record with the same unique value already exists.', {
        cause: error,
      });
    }
    if (error.code === 'SQLITE_CONSTRAINT_FOREIGNKEY') {
      return new AppError('VALIDATION', 'The referenced record does not exist.', { cause: error });
    }
    if (error.code?.startsWith('SQLITE_CONSTRAINT')) {
      return new AppError('VALIDATION', 'The record violates a database constraint.', {
        cause: error,
      });
    }
    return new AppError('DATABASE', 'The database operation failed.', { cause: error });
  }

  return new AppError('INTERNAL', 'An unexpected error occurred.', { cause: error });
}

export function errorMessage(error: unknown): string {
  return toAppError(error).message;
}
