import type { NextFunction, Request, Response } from 'express';
import type { PipelineStage } from '../../../shared/src/index.js';
import { createLogger } from './logger.js';

const logger = createLogger('error-handler');

export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly stage?: PipelineStage;
  public readonly details?: string;

  constructor(
    code: string,
    message: string,
    statusCode = 500,
    stage?: PipelineStage,
    details?: string
  ) {
    super(message);
    this.name = new.target.name;
    this.code = code;
    this.statusCode = statusCode;
    this.stage = stage;
    this.details = details;
  }
}

export class PipelineStageError extends AppError {
  constructor(stage: PipelineStage, message: string, statusCode = 500) {
    super(`PIPELINE_${stage.toUpperCase()}_ERROR`, `[${stage}] ${message}`, statusCode, stage);
  }
}

export class ValidationError extends AppError {
  constructor(message: string) {
    super('VALIDATION_ERROR', message, 400);
  }
}

export class NotFoundError extends AppError {
  constructor(message: string) {
    super('NOT_FOUND', message, 404);
  }
}

export class ConfigurationError extends AppError {
  constructor(message: string) {
    super('CONFIGURATION_ERROR', message, 503);
  }
}

export class KeyPoolExhaustedError extends AppError {
  public readonly retryAt: number | null;

  constructor(provider: string, retryAt: number | null = null) {
    super(
      'KEY_POOL_EXHAUSTED',
      `All API keys for provider "${provider}" are currently in cooldown.`,
      429
    );
    this.retryAt = retryAt;
  }
}

export class AllKeysExhaustedError extends AppError {
  constructor(
    message = 'All API keys for all configured providers are currently exhausted or in cooldown.'
  ) {
    super('ALL_KEYS_EXHAUSTED', message, 429);
  }
}

export function isFirestorePreconditionError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const obj = err as { code?: unknown; message?: unknown };
  const code = obj.code;
  const message = typeof obj.message === 'string' ? obj.message : '';
  const lower = message.toLowerCase();
  return (
    code === 9 ||
    code === 'FAILED_PRECONDITION' ||
    code === 'failed-precondition' ||
    lower.includes('failed_precondition') ||
    lower.includes('requires an index')
  );
}

export function errorMiddleware(
  err: unknown,
  req: Request,
  res: Response,
  _next: NextFunction
): void {
  if (err instanceof AppError) {
    logger.warn(`${req.method} ${req.originalUrl} -> ${err.code}: ${err.message}`);
    res.status(err.statusCode).json({
      ok: false,
      error: {
        code: err.code,
        message: err.message,
        ...(err.stage ? { stage: err.stage } : {}),
        ...(err.details ? { details: err.details } : {}),
      },
    });
    return;
  }

  const message = err instanceof Error ? err.message : 'Unexpected server error';

  if (isFirestorePreconditionError(err)) {
    logger.warn(`${req.method} ${req.originalUrl} -> FAILED_PRECONDITION: ${message}`);
    res.status(503).json({
      ok: false,
      error: {
        code: 'FAILED_PRECONDITION',
        message: "We're preparing your data, try again in a few minutes",
        details: message,
      },
    });
    return;
  }

  logger.error(`${req.method} ${req.originalUrl} -> INTERNAL_ERROR: ${message}`);

  res.status(500).json({
    ok: false,
    error: {
      code: 'INTERNAL_ERROR',
      message: message || 'An unexpected internal error occurred.',
    },
  });
}
