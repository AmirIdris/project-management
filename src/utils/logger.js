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

// Custom format to include userId in audit log
const auditLogFormat = winston.format.combine(
  winston.format.timestamp(),
  winston.format.json(),
  winston.format.printf((info) => {
    const logEntry = {
      timestamp: info.timestamp,
      level: info.level,
      message: info.message,
      userId: info.userId || null,
      ...(info.ipAddress && { ipAddress: info.ipAddress }),
      ...(info.action && { action: info.action }),
      ...(info.category && { category: info.category }),
      ...(info.details && { details: info.details })
    };
    return JSON.stringify(logEntry);
  })
);

// Create audit log file transport (Destination 1: Secure Log File)
const auditFileTransport = new winston.transports.File({
  filename: process.env.AUDIT_LOG_FILE_PATH || './logs/audit.log',
  format: auditLogFormat,
  maxsize: 5242880, // 5MB
  maxFiles: 5,
});

// Create console transport (for development)
const consoleTransport = new winston.transports.Console({
  format: winston.format.combine(
    winston.format.colorize({ all: true }),
    winston.format.timestamp({ format: 'YYYY-MM-DD HH:mm:ss' }),
    winston.format.printf(
      (info) => `${info.timestamp} ${info.level}: ${info.message}${info.userId ? ` [User: ${info.userId}]` : ''}`
    )
  ),
});

// Log category mappings
export const LOG_CATEGORIES = {
  USER_LOG: 'USER_LOG',
  SYSTEM_LOG: 'SYSTEM_LOG',
  ACTIVITY_TRACKER: 'ACTIVITY_TRACKER',
};

// Create winston logger
const logger = winston.createLogger({
  level: process.env.LOG_LEVEL || 'info',
  levels,
  transports: [auditFileTransport, consoleTransport],
  exitOnError: false,
});

// Determine log category based on context or explicit category
const determineCategory = (meta, defaultCategory = LOG_CATEGORIES.SYSTEM_LOG) => {
  if (meta?.category) {
    return meta.category;
  }
  
  // Auto-detect category from action/message if possible
  const action = meta?.action || '';
  const message = meta?.message || '';
  
  if (action.includes('LOGIN') || action.includes('LOGOUT') || action.includes('PASSWORD') || action.includes('SESSION')) {
    return LOG_CATEGORIES.USER_LOG;
  }
  
  if (action.includes('TASK_STATUS') || action.includes('WORKSPACE') || action.includes('PROJECT') || action.includes('BOARD')) {
    return LOG_CATEGORIES.ACTIVITY_TRACKER;
  }
  
  return defaultCategory;
};

// Create database logging function (existing app logs table)
const logToDatabase = async (level, message, meta) => {
  try {
    const category = determineCategory(meta);
    
    // Structure meta data with required fields
    const structuredMeta = {
      userId: meta?.userId || null,
      ipAddress: meta?.ipAddress || null,
      action: meta?.action || null,
      details: meta?.details || {},
      ...(meta?.targetUserId && { targetUserId: meta.targetUserId }),
      ...(meta?.workspaceId && { workspaceId: meta.workspaceId }),
      ...(meta?.projectId && { projectId: meta.projectId }),
      ...(meta?.taskId && { taskId: meta.taskId }),
      // Include any other meta fields
      ...Object.keys(meta || {}).reduce((acc, key) => {
        if (!['userId', 'ipAddress', 'action', 'details', 'category'].includes(key)) {
          acc[key] = meta[key];
        }
        return acc;
      }, {})
    };

    const sql = `
      INSERT INTO logs (category, level, message, meta, timestamp)
      VALUES ($1, $2, $3, $4, NOW())
    `;
    await query(sql, [category, level, message, JSON.stringify(structuredMeta)]);
  } catch (error) {
    console.error('Failed to write log to database:', error);
  }
};

// Destination 2: Dedicated Compliance Audit Collection
const writeAuditLog = async ({ level, category, userId, ipAddress, action, details }) => {
  try {
    const sql = `
      INSERT INTO audit_logs (timestamp, level, category, user_id, ip_address, action, details)
      VALUES (NOW(), $1, $2, $3, $4, $5, $6)
    `;
    await query(sql, [
      level,
      category,
      userId ?? null,
      ipAddress ?? null,
      action || 'UNKNOWN',
      JSON.stringify(details || {})
    ]);
  } catch (error) {
    // Never throw from audit path
    // Last-resort output to stderr to avoid recursive logging
    console.error('Failed to write audit log:', error?.message || error);
  }
};

// Enhanced wrapper that properly handles structured logging
const wrapLogMethod = (originalMethod, level) => {
  return function(message, meta = {}) {
    // Prepare log info with structured data
    const logInfo = {
      message,
      userId: meta?.userId || null,
      ...(meta?.ipAddress && { ipAddress: meta.ipAddress }),
      ...(meta?.action && { action: meta.action }),
      ...(meta?.category && { category: meta.category }),
      ...(meta?.details && { details: meta.details }),
      ...meta // Include any other metadata
    };

    // Call the original winston logger method with structured data
    originalMethod.call(logger, logInfo);

    // Log to standard DB logs (except debug)
    if (level !== 'debug') {
      logToDatabase(level, message, meta).catch(console.error);
    }

    // Always write to compliance audit_logs with decoupled audit level
    const auditLevel = meta?.auditLevel || (level === 'warn' && meta?.action?.includes('LOGIN')) ? 'security' : level;
    const category = determineCategory(meta);
    writeAuditLog({
      level: auditLevel,
      category,
      userId: meta?.userId,
      ipAddress: meta?.ipAddress,
      action: meta?.action,
      details: meta?.details || {}
    }).catch(() => {});
  };
};

// Create wrapped logger with database logging
const wrappedLogger = {
  error: wrapLogMethod(logger.error, 'error'),
  warn: wrapLogMethod(logger.warn, 'warn'),
  info: wrapLogMethod(logger.info, 'info'),
  http: wrapLogMethod(logger.http, 'http'),
  debug: wrapLogMethod(logger.debug, 'debug'),
};

// Helper methods for specific log categories
export const logUserActivity = (level, message, options = {}) => {
  wrappedLogger[level](message, {
    ...options,
    category: LOG_CATEGORIES.USER_LOG
  });
};

export const logSystemEvent = (level, message, options = {}) => {
  wrappedLogger[level](message, {
    ...options,
    category: LOG_CATEGORIES.SYSTEM_LOG
  });
};

export const logActivity = (level, message, options = {}) => {
  wrappedLogger[level](message, {
    ...options,
    category: LOG_CATEGORIES.ACTIVITY_TRACKER
  });
};

export { wrappedLogger as logger };
