import { LoggingService } from '../LoggingService';
import { LogContext, LogLevel } from '../types';

const LEVEL_RANK: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

export class ConsoleLoggingService implements LoggingService {
  private level: LogLevel = 'info';
  private sinks: Array<(level: LogLevel, message: string, context?: LogContext) => void> = [];

  setLevel(level: LogLevel) {
    this.level = level;
  }

  getLevel() {
    return this.level;
  }

  addSink(sink: (level: LogLevel, message: string, context?: LogContext) => void) {
    this.sinks.push(sink);
  }

  debug(message: string, context?: LogContext) {
    this.write('debug', message, context);
  }

  info(message: string, context?: LogContext) {
    this.write('info', message, context);
  }

  warn(message: string, context?: LogContext) {
    this.write('warn', message, context);
  }

  error(message: string, context?: LogContext) {
    this.write('error', message, context);
  }

  private write(level: LogLevel, message: string, context?: LogContext) {
    if (LEVEL_RANK[level] < LEVEL_RANK[this.level]) return;
    const prefix = `[ops:${level}]`;
    if (level === 'error') console.error(prefix, message, context || '');
    else if (level === 'warn') console.warn(prefix, message, context || '');
    else console.log(prefix, message, context || '');
    for (const sink of this.sinks) {
      try {
        sink(level, message, context);
      } catch {
        // never throw from logging
      }
    }
  }
}
