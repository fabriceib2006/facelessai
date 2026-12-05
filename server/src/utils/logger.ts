export type LogLevel = 'INFO' | 'WARN' | 'ERROR' | 'DEBUG';

export interface Logger {
  info: (message: string, meta?: Record<string, unknown>) => void;
  warn: (message: string, meta?: Record<string, unknown>) => void;
  error: (message: string, meta?: Record<string, unknown>) => void;
  debug: (message: string, meta?: Record<string, unknown>) => void;
}

function formatLine(
  level: LogLevel,
  moduleName: string,
  message: string,
  meta?: Record<string, unknown>
): string {
  const timestamp = new Date().toISOString();
  const base = `[${timestamp}] [${level}] [${moduleName}] ${message}`;
  if (!meta || Object.keys(meta).length === 0) {
    return base;
  }
  return `${base} ${JSON.stringify(meta)}`;
}

export function createLogger(moduleName: string): Logger {
  return {
    info: (message, meta) => {
      console.log(formatLine('INFO', moduleName, message, meta));
    },
    warn: (message, meta) => {
      console.warn(formatLine('WARN', moduleName, message, meta));
    },
    error: (message, meta) => {
      console.error(formatLine('ERROR', moduleName, message, meta));
    },
    debug: (message, meta) => {
      if (process.env.NODE_ENV !== 'production') {
        console.debug(formatLine('DEBUG', moduleName, message, meta));
      }
    },
  };
}
