import jwt from 'jsonwebtoken';
import { query } from '../config/database.js';
import { logger } from '../utils/logger.js';

// Verify JWT token middleware
export const authenticate = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ message: 'Authentication required' });
    }

    const token = authHeader.split(' ')[1];
    
    const decoded = jwt.verify(token, process.env.ACCESS_TOKEN_SECRET);
    
    // Get user from database
    const userResult = await query(
      'SELECT * FROM users WHERE id = $1',
      [decoded.userId]
    );

    if (userResult.rows.length === 0) {
      return res.status(401).json({ message: 'User not found' });
    }

    const user = userResult.rows[0];

    // Check if user is banned
    if (user.status === 'BANNED') {
      logger.warn('Banned user attempted to access protected resource', { 
        userId: user.id,
        email: user.email,
        category: 'AUTHORIZATION'
      });
      return res.status(403).json({ message: 'Your account has been banned' });
    }

    // Add user to request object
    req.user = {
      id: user.id,
      email: user.email,
      role: user.role,
      status: user.status
    };

    next();
  } catch (error) {
    if (error.name === 'JsonWebTokenError' || error.name === 'TokenExpiredError') {
      return res.status(401).json({ message: 'Invalid or expired token' });
    }

    logger.error('Authentication error', { 
      error: error.message,
      category: 'AUTHORIZATION'
    });
    return res.status(500).json({ message: 'Internal server error' });
  }
};

// Check if user is admin
export const isAdmin = (req, res, next) => {
  if (req.user && req.user.role === 'ADMIN') {
    return next();
  }
  
  logger.warn('Non-admin user attempted to access admin resource', { 
    userId: req.user?.id,
    category: 'AUTHORIZATION'
  });
  return res.status(403).json({ message: 'Admin access required' });
};