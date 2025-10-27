import winston from 'winston';
import { query } from '../config/database.js';

// Define log levels
const levels = {
  error: 0,
  warn: 1,
  info: 2,
  http: 3,
  debug: 4,
};

// Define log colors
const colors = {
  error: 'red',
  warn: 'yellow',
  info: 'green',
  http: 'magenta',
  debug: 'blue',
};

// Add colors to winston
winston.addColors(colors);

// Create file transport
const fileTransport = new winston.transports.File({
  filename: process.env.LOG_FILE_PATH || './logs/app.log',
  format: winston.format.combine(
    winston.format.timestamp(),
    winston.format.json()
  ),
});

// Create console transport
const consoleTransport = new winston.transports.Console({
  format: winston.format.combine(
    winston.format.colorize({ all: true }),
    winston.format.timestamp({ format: 'YYYY-MM-DD HH:mm:ss' }),
    winston.format.printf(
      (info) => `${info.timestamp} ${info.level}: ${info.message}`
    )
  ),
});

// Create database logging function
const logToDatabase = async (level, message, meta) => {
  try {
    const sql = `
      INSERT INTO logs (category, level, message, meta, timestamp)
      VALUES ($1, $2, $3, $4, NOW())
    `;
    await query(sql, ['system', level, message, JSON.stringify(meta || {})]);
  } catch (error) {
    console.error('Failed to write log to database:', error);
  }
};

// Create winston logger
const logger = winston.createLogger({
  level: process.env.LOG_LEVEL || 'info',
  levels,
  transports: [fileTransport, consoleTransport],
  exitOnError: false,
});

// Create a wrapper that includes database logging
const wrapLogMethod = (originalMethod, level) => {
  return function(message, ...args) {
    // Call the original winston logger method
    originalMethod.call(logger, message, ...args);
    
    // Log to database (except debug logs)
    if (level !== 'debug') {
      const meta = args.length > 0 ? args[args.length - 1] : {};
      logToDatabase(level, message, meta).catch(console.error);
    }
  };
};

// Create wrapped logger with database logging
export const wrappedLogger = {
  error: wrapLogMethod(logger.error, 'error'),
  warn: wrapLogMethod(logger.warn, 'warn'),
  info: wrapLogMethod(logger.info, 'info'),
  http: wrapLogMethod(logger.http, 'http'),
  debug: wrapLogMethod(logger.debug, 'debug')
};

export { wrappedLogger as logger };

