// JSON-lines logger (T-005). Every line goes through redactValue, so callers cannot log personal
// data by mistake; the request id comes from the request context. Used as Nest's logger too.
import type { LoggerService } from '@nestjs/common';
import type { LogLevel } from '../../config/config.js';
import { currentRequest } from '../http/request-context.js';
import { redactString, redactValue } from './redact.js';

const ORDER: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };

export type LogSink = (line: string) => void;
export type LogFields = Record<string, unknown>;

const stdoutSink: LogSink = (line) => {
  process.stdout.write(line + '\n');
};

export class JsonLogger implements LoggerService {
  constructor(
    private readonly level: LogLevel = 'info',
    private readonly sink: LogSink = stdoutSink,
  ) {}

  debug(message: unknown, ...rest: unknown[]): void {
    this.write('debug', message, rest);
  }
  verbose(message: unknown, ...rest: unknown[]): void {
    this.write('debug', message, rest);
  }
  info(message: unknown, ...rest: unknown[]): void {
    this.write('info', message, rest);
  }
  log(message: unknown, ...rest: unknown[]): void {
    this.write('info', message, rest);
  }
  warn(message: unknown, ...rest: unknown[]): void {
    this.write('warn', message, rest);
  }
  error(message: unknown, ...rest: unknown[]): void {
    this.write('error', message, rest);
  }
  fatal(message: unknown, ...rest: unknown[]): void {
    this.write('error', message, rest);
  }

  /**
   * Accepts both our form `(msg, fields?)` and Nest's `(msg, stack?, context?)` / `(msg, context?)`.
   */
  private write(level: LogLevel, message: unknown, rest: unknown[]): void {
    if (ORDER[level] < ORDER[this.level]) return;
    const fields: LogFields = {};
    const strings: string[] = [];
    for (const r of rest) {
      if (r !== null && typeof r === 'object' && !(r instanceof Error)) Object.assign(fields, r);
      else if (r instanceof Error) fields.err = r;
      else if (typeof r === 'string') strings.push(r);
    }
    // Nest passes the context last; an error's stack comes before it.
    if (strings.length > 0) fields.context = strings[strings.length - 1];
    // Keep only the frames of a stack string: its first line repeats the error message.
    if (strings.length > 1) {
      fields.frames = strings
        .slice(0, -1)
        .join('\n')
        .split('\n')
        .filter((l) => /^\s+at /.test(l))
        .map((l) => l.trim());
    }

    let msg: string;
    if (typeof message === 'string') msg = message;
    else if (message instanceof Error) {
      msg = message.name; // never the message (see redactValue)
      fields.err = message;
    } else {
      msg = '';
      if (message !== null && typeof message === 'object') Object.assign(fields, message);
    }

    const line = {
      time: new Date().toISOString(),
      level,
      msg: redactString(msg),
      ...(currentRequest() ? { requestId: currentRequest()?.requestId } : {}),
      ...(redactValue(fields) as LogFields),
    };
    this.sink(JSON.stringify(line));
  }
}
