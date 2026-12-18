import { LogContext, LogLevel } from './types';

export interface LoggingService {
  setLevel(level: LogLevel): void;
  getLevel(): LogLevel;
  debug(message: string, context?: LogContext): void;
  info(message: string, context?: LogContext): void;
  warn(message: string, context?: LogContext): void;
  error(message: string, context?: LogContext): void;
}
