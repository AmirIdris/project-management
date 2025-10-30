import { query } from '../../config/database.js';
import { logger, logUserActivity } from '../../utils/logger.js';
import { AuthenticationError, ForbiddenError, UserInputError } from 'apollo-server-express';

export const notificationResolvers = {
  Query: {
    // Get notifications for current user
    notifications: async (_, __, { req }) => {
      if (!req.user) {
        throw new AuthenticationError('Authentication required');
      }

      const result = await query(
        `SELECT id, title, body, recipient_id, status, related_entity_id, created_at
         FROM notifications 
         WHERE recipient_id = $1 
         ORDER BY created_at DESC`,
        [req.user.id]
      );

      return result.rows.map(n => ({
        id: n.id,
        title: n.title,
        body: n.body,
        recipientId: n.recipient_id,
        status: n.status,
        relatedEntityId: n.related_entity_id,
        createdAt: n.created_at
      }));
    }
  },

  Mutation: {
    // Mark notification as seen
    markNotificationAsSeen: async (_, { input }, { req }) => {
      if (!req.user) {
        throw new AuthenticationError('Authentication required');
      }

      const { notificationId } = input;

      // Get notification to verify ownership
      const notificationResult = await query(
        'SELECT id, recipient_id, status FROM notifications WHERE id = $1',
        [notificationId]
      );

      if (notificationResult.rows.length === 0) {
        throw new UserInputError('Notification not found');
      }

      const notification = notificationResult.rows[0];

      // Only allow recipient to mark as seen
      if (notification.recipient_id !== req.user.id) {
        throw new ForbiddenError('You can only manage your own notifications');
      }

      // Update notification status to SEEN
      await query(
        'UPDATE notifications SET status = $1 WHERE id = $2',
        ['SEEN', notificationId]
      );

      // Log notification status change (User Activity)
      logUserActivity('info', 'Notification marked as seen', {
        userId: req.user.id,
        action: 'NOTIFICATION_MARKED_SEEN',
        details: { notificationId }
      });

      return true;
    }
  },

  // Nested resolvers
  Notification: {
    recipient: async (parent) => {
      const result = await query(
        'SELECT id, email, first_name, last_name, role, status, created_at, updated_at FROM users WHERE id = $1',
        [parent.recipientId || parent.recipient_id]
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
    }
  }
};
