import pino from 'pino';

export const logger = pino({ name: 'phlux-agent', level: process.env.LOG_LEVEL ?? 'info' });
export type Logger = typeof logger;
