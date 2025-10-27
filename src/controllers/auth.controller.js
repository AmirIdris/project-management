import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { query } from '../config/database.js';
import { logger } from '../utils/logger.js';

// Login user
export const login = async (req, res) => {
  try {
    const { email, password } = req.body;
    console.log(req.body, "Request Body");

    // Validate input
    if (!email || !password) {
      return res.status(400).json({ message: 'Email and password are required' });
    }

    // Find user by email
    const userResult = await query(
      'SELECT * FROM users WHERE email = $1',
      [email]
    );

    const user = userResult.rows[0];

    // Check if user exists
    if (!user) {
      return res.status(401).json({ message: 'Invalid credentials' });
    }

    // Check if user is banned
    if (user.status === 'BANNED') {
      logger.warn('Banned user attempted to login', { 
        userId: user.id,
        email: user.email,
        ipAddress: req.ip
      });
      return res.status(403).json({ message: 'Your account has been banned' });
    }

    // Check password
    const isPasswordValid = await bcrypt.compare(password, user.password);
    if (!isPasswordValid) {
      return res.status(401).json({ message: 'Invalid credentials' });
    }

    // Generate tokens
    const accessToken = jwt.sign(
      { userId: user.id, role: user.role },
      process.env.ACCESS_TOKEN_SECRET,
      { expiresIn: process.env.ACCESS_TOKEN_EXPIRY || '15m' }
    );

    const refreshToken = jwt.sign(
      { userId: user.id },
      process.env.REFRESH_TOKEN_SECRET,
      { expiresIn: process.env.REFRESH_TOKEN_EXPIRY || '7d' }
    );

    // Save device info
    const userAgent = req.headers['user-agent'];
    const ipAddress = req.ip;

    await query(
      `INSERT INTO user_devices (user_id, refresh_token, ip_address, user_agent, login_time, is_revoked)
       VALUES ($1, $2, $3, $4, NOW(), false)`,
      [user.id, refreshToken, ipAddress, userAgent]
    );

    // Log successful login
    logger.info('User logged in successfully', {
      userId: user.id,
      email: user.email,
      ipAddress,
      category: 'AUTHENTICATION'
    });

    // Set refresh token as HTTP-only cookie
    res.cookie('refreshToken', refreshToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'strict',
      maxAge: 7 * 24 * 60 * 60 * 1000 // 7 days
    });

    // Return access token and user info
    return res.status(200).json({
      accessToken,
      user: {
        id: user.id,
        email: user.email,
        firstName: user.first_name,
        lastName: user.last_name,
        role: user.role
      }
    });
  } catch (error) {
    logger.error('Login error', { 
      error: error.message,
      category: 'AUTHENTICATION'
    });
    return res.status(500).json({ message: 'Internal server error' });
  }
};

// Logout user
export const logout = async (req, res) => {
  try {
    const refreshToken = req.cookies.refreshToken;

    if (!refreshToken) {
      return res.status(200).json({ message: 'Logged out successfully' });
    }

    // Invalidate refresh token
    await query(
      'UPDATE user_devices SET is_revoked = true WHERE refresh_token = $1',
      [refreshToken]
    );

    // Clear cookie
    res.clearCookie('refreshToken');

    return res.status(200).json({ message: 'Logged out successfully' });
  } catch (error) {
    logger.error('Logout error', { 
      error: error.message,
      category: 'AUTHENTICATION'
    });
    return res.status(500).json({ message: 'Internal server error' });
  }
};

// Refresh access token
export const refreshToken = async (req, res) => {
  try {
    const refreshToken = req.cookies.refreshToken;

    if (!refreshToken) {
      return res.status(401).json({ message: 'Refresh token is required' });
    }

    // Check if token is valid in database
    const deviceResult = await query(
      'SELECT * FROM user_devices WHERE refresh_token = $1 AND is_revoked = false',
      [refreshToken]
    );

    if (deviceResult.rows.length === 0) {
      return res.status(401).json({ message: 'Invalid refresh token' });
    }

    // Verify token
    const decoded = jwt.verify(refreshToken, process.env.REFRESH_TOKEN_SECRET);
    
    // Get user
    const userResult = await query(
      'SELECT * FROM users WHERE id = $1',
      [decoded.userId]
    );

    const user = userResult.rows[0];

    if (!user) {
      return res.status(401).json({ message: 'User not found' });
    }

    // Check if user is banned
    if (user.status === 'BANNED') {
      logger.warn('Banned user attempted to refresh token', { 
        userId: user.id,
        email: user.email,
        category: 'AUTHENTICATION'
      });
      return res.status(403).json({ message: 'Your account has been banned' });
    }

    // Generate new access token
    const accessToken = jwt.sign(
      { userId: user.id, role: user.role },
      process.env.ACCESS_TOKEN_SECRET,
      { expiresIn: process.env.ACCESS_TOKEN_EXPIRY || '15m' }
    );

    return res.status(200).json({ accessToken });
  } catch (error) {
    if (error.name === 'JsonWebTokenError' || error.name === 'TokenExpiredError') {
      return res.status(401).json({ message: 'Invalid or expired refresh token' });
    }

    logger.error('Token refresh error', { 
      error: error.message,
      category: 'AUTHENTICATION'
    });
    return res.status(500).json({ message: 'Internal server error' });
  }
};