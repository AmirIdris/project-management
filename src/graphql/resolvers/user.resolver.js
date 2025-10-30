import bcrypt from 'bcrypt';
import { query } from '../../config/database.js';
import { logger, logUserActivity, logSystemEvent } from '../../utils/logger.js';
import { AuthenticationError, ForbiddenError, UserInputError } from 'apollo-server-express';

export const userResolvers = {
  Query: {
    // Get current user
    me: async (_, __, { req }) => {
      if (!req.user) {
        throw new AuthenticationError('Authentication required');
      }

      const result = await query(
        'SELECT id, email, first_name, last_name, role, status, created_at, updated_at FROM users WHERE id = $1',
        [req.user.id]
      );

      if (result.rows.length === 0) {
        throw new AuthenticationError('User not found');
      }

      const user = result.rows[0];
      return {
        id: user.id,
        email: user.email,
        firstName: user.first_name,
        lastName: user.last_name,
        role: user.role,
        status: user.status,
        createdAt: user.created_at,
        updatedAt: user.updated_at
      };
    },

    // Get user by ID (admin only)
    user: async (_, { id }, { req }) => {
      if (!req.user) {
        throw new AuthenticationError('Authentication required');
      }

      if (req.user.role !== 'ADMIN' && req.user.id !== id) {
        throw new ForbiddenError('Access denied');
      }

      const result = await query(
        'SELECT id, email, first_name, last_name, role, status, created_at, updated_at FROM users WHERE id = $1',
        [id]
      );

      if (result.rows.length === 0) {
        return null;
      }

      const user = result.rows[0];
      return {
        id: user.id,
        email: user.email,
        firstName: user.first_name,
        lastName: user.last_name,
        role: user.role,
        status: user.status,
        createdAt: user.created_at,
        updatedAt: user.updated_at
      };
    },

    // Get all users (admin only)
    users: async (_, __, { req }) => {
      if (!req.user) {
        throw new AuthenticationError('Authentication required');
      }

      if (req.user.role !== 'ADMIN') {
        throw new ForbiddenError('Admin access required');
      }

      const result = await query(
        'SELECT id, email, first_name, last_name, role, status, created_at, updated_at FROM users ORDER BY created_at DESC'
      );

      return result.rows.map(user => ({
        id: user.id,
        email: user.email,
        firstName: user.first_name,
        lastName: user.last_name,
        role: user.role,
        status: user.status,
        createdAt: user.created_at,
        updatedAt: user.updated_at
      }));
    },

    // Get user devices (for current user)
    userDevices: async (_, __, { req }) => {
      if (!req.user) {
        throw new AuthenticationError('Authentication required');
      }

      const result = await query(
        'SELECT id, user_id, ip_address, user_agent, login_time, is_revoked FROM user_devices WHERE user_id = $1 ORDER BY login_time DESC',
        [req.user.id]
      );

      return result.rows.map(device => ({
        id: device.id,
        userId: device.user_id,
        ipAddress: device.ip_address,
        userAgent: device.user_agent,
        loginTime: device.login_time,
        isRevoked: device.is_revoked
      }));
    }
  },

  Mutation: {
    // Register new user
    register: async (_, { input }) => {
      const { email, password, firstName, lastName } = input;

      // Check if email already exists
      const existingUser = await query(
        'SELECT id FROM users WHERE email = $1',
        [email]
      );

      if (existingUser.rows.length > 0) {
        throw new UserInputError('Email already in use');
      }

      // Hash password
      const hashedPassword = await bcrypt.hash(password, 10);

      // Create user
      const result = await query(
        `INSERT INTO users (email, password, first_name, last_name, role, status, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, NOW())
         RETURNING id, email, first_name, last_name, role, status, created_at`,
        [email, hashedPassword, firstName, lastName, 'USER', 'ACTIVE']
      );

      const user = result.rows[0];

      // Log user creation
      logUserActivity('info', 'New user registered', {
        userId: user.id,
        action: 'USER_REGISTERED',
        details: { email: user.email, firstName: user.first_name, lastName: user.last_name }
      });

      return {
        id: user.id,
        email: user.email,
        firstName: user.first_name,
        lastName: user.last_name,
        role: user.role,
        status: user.status,
        createdAt: user.created_at
      };
    },

    // Forgot password
    forgotPassword: async (_, { input }) => {
      const { email } = input;

      // Check if user exists
      const userResult = await query(
        'SELECT id FROM users WHERE email = $1',
        [email]
      );

      if (userResult.rows.length === 0) {
        // Don't reveal that email doesn't exist
        return true;
      }

      const userId = userResult.rows[0].id;

      // Generate reset token
      const token = Math.random().toString(36).substring(2, 15) + 
                   Math.random().toString(36).substring(2, 15);
      
      // Set expiration to 1 hour from now
      const expiresAt = new Date();
      expiresAt.setHours(expiresAt.getHours() + 1);

      // Save token to database
      await query(
        `INSERT INTO password_reset_tokens (user_id, token, expires_at, created_at)
         VALUES ($1, $2, $3, NOW())`,
        [userId, token, expiresAt]
      );

      // Log password reset request
      logUserActivity('info', 'Password reset requested', {
        userId,
        action: 'PASSWORD_RESET_REQUESTED',
        details: { email }
      });

      // In a real application, send email with reset link
      console.log(`[MOCK EMAIL] Password reset link: /reset-password?token=${token}`);

      return true;
    },

    // Update password (for authenticated user)
    updatePassword: async (_, { input }, { req }) => {
      if (!req.user) {
        throw new AuthenticationError('Authentication required');
      }

      const { currentPassword, newPassword } = input;

      // Get user with password
      const userResult = await query(
        'SELECT password FROM users WHERE id = $1',
        [req.user.id]
      );

      if (userResult.rows.length === 0) {
        throw new AuthenticationError('User not found');
      }

      // Verify current password
      const isPasswordValid = await bcrypt.compare(
        currentPassword,
        userResult.rows[0].password
      );

      if (!isPasswordValid) {
        throw new UserInputError('Current password is incorrect');
      }

      // Hash new password
      const hashedPassword = await bcrypt.hash(newPassword, 10);

      // Update password
      await query(
        'UPDATE users SET password = $1, updated_at = NOW() WHERE id = $2',
        [hashedPassword, req.user.id]
      );

      // Revoke all refresh tokens
      await query(
        'UPDATE user_devices SET is_revoked = true WHERE user_id = $1',
        [req.user.id]
      );

      // Log password update
      logUserActivity('info', 'User updated password', {
        userId: req.user.id,
        action: 'PASSWORD_UPDATED',
        details: {}
      });

      return true;
    },

    // Ban user (admin only)
    banUser: async (_, { userId }, { req }) => {
      if (!req.user) {
        throw new AuthenticationError('Authentication required');
      }

      if (req.user.role !== 'ADMIN') {
        throw new ForbiddenError('Admin access required');
      }

      // Check if user exists
      const userResult = await query(
        'SELECT id, email, first_name, last_name, role FROM users WHERE id = $1',
        [userId]
      );

      if (userResult.rows.length === 0) {
        throw new UserInputError('User not found');
      }

      const user = userResult.rows[0];

      // Prevent banning other admins
      if (user.role === 'ADMIN') {
        throw new ForbiddenError('Cannot ban admin users');
      }

      // Update user status
      await query(
        'UPDATE users SET status = $1, updated_at = NOW() WHERE id = $2',
        ['BANNED', userId]
      );

      // Revoke all refresh tokens
      await query(
        'UPDATE user_devices SET is_revoked = true WHERE user_id = $1',
        [userId]
      );

      // Log security event (admin action)
      logSystemEvent('warn', 'User banned', {
        userId: req.user.id,
        action: 'USER_BANNED',
        auditLevel: 'security',
        details: { targetUserId: userId, targetUserEmail: user.email }
      });

      return {
        id: user.id,
        email: user.email,
        firstName: user.first_name,
        lastName: user.last_name,
        role: user.role,
        status: 'BANNED'
      };
    },

    // Unban user (admin only)
    unbanUser: async (_, { userId }, { req }) => {
      if (!req.user) {
        throw new AuthenticationError('Authentication required');
      }

      if (req.user.role !== 'ADMIN') {
        throw new ForbiddenError('Admin access required');
      }

      // Check if user exists
      const userResult = await query(
        'SELECT id, email, first_name, last_name, role FROM users WHERE id = $1',
        [userId]
      );

      if (userResult.rows.length === 0) {
        throw new UserInputError('User not found');
      }

      const user = userResult.rows[0];

      // Update user status
      await query(
        'UPDATE users SET status = $1, updated_at = NOW() WHERE id = $2',
        ['ACTIVE', userId]
      );

      // Log security event (admin action)
      logSystemEvent('info', 'User unbanned', {
        userId: req.user.id,
        action: 'USER_UNBANNED',
        auditLevel: 'security',
        details: { targetUserId: userId, targetUserEmail: user.email }
      });

      return {
        id: user.id,
        email: user.email,
        firstName: user.first_name,
        lastName: user.last_name,
        role: user.role,
        status: 'ACTIVE'
      };
    },

    // Admin reset password (admin only)
    adminResetPassword: async (_, { input }, { req }) => {
      if (!req.user) {
        throw new AuthenticationError('Authentication required');
      }

      if (req.user.role !== 'ADMIN') {
        throw new ForbiddenError('Admin access required');
      }

      const { userId, newPassword } = input;

      // Check if user exists
      const userResult = await query(
        'SELECT id, email FROM users WHERE id = $1',
        [userId]
      );

      if (userResult.rows.length === 0) {
        throw new UserInputError('User not found');
      }

      const user = userResult.rows[0];

      // Hash new password
      const hashedPassword = await bcrypt.hash(newPassword, 10);

      // Update password
      await query(
        'UPDATE users SET password = $1, updated_at = NOW() WHERE id = $2',
        [hashedPassword, userId]
      );

      // Revoke all refresh tokens
      await query(
        'UPDATE user_devices SET is_revoked = true WHERE user_id = $1',
        [userId]
      );

      // Log security event (admin action)
      logSystemEvent('warn', 'Admin reset user password', {
        userId: req.user.id,
        action: 'ADMIN_RESET_PASSWORD',
        auditLevel: 'security',
        details: { targetUserId: userId, targetUserEmail: user.email }
      });

      return true;
    }
  }
};