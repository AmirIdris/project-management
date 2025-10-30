import { query } from '../../config/database.js';
import { logger, logActivity, logSystemEvent } from '../../utils/logger.js';
import { AuthenticationError, ForbiddenError, UserInputError } from 'apollo-server-express';
import {
  checkWorkspaceOwner,
  checkWorkspaceRole,
  checkWorkspaceMember,
  isWorkspaceMember,
  getWorkspaceRole
} from '../../middleware/authorization.middleware.js';

export const workspaceResolvers = {
  Query: {
    // Get workspace by ID (requires at least VIEWER role)
    workspace: async (_, { id }, { req }) => {
      if (!req.user) {
        throw new AuthenticationError('Authentication required');
      }

      // Check workspace membership
      await checkWorkspaceRole(id, req.user.id, 'VIEWER');

      // Get workspace
      const workspaceResult = await query(
        'SELECT id, name, description, created_at, updated_at FROM workspaces WHERE id = $1',
        [id]
      );

      if (workspaceResult.rows.length === 0) {
        throw new UserInputError('Workspace not found');
      }

      const workspace = workspaceResult.rows[0];
      return {
        id: workspace.id,
        name: workspace.name,
        description: workspace.description,
        createdAt: workspace.created_at,
        updatedAt: workspace.updated_at
      };
    },

    // Get all workspaces user is a member of
    workspaces: async (_, __, { req }) => {
      if (!req.user) {
        throw new AuthenticationError('Authentication required');
      }

      const result = await query(
        `SELECT DISTINCT w.id, w.name, w.description, w.created_at, w.updated_at
         FROM workspaces w
         INNER JOIN workspace_members wm ON w.id = wm.workspace_id
         WHERE wm.user_id = $1
         ORDER BY w.created_at DESC`,
        [req.user.id]
      );

      return result.rows.map(ws => ({
        id: ws.id,
        name: ws.name,
        description: ws.description,
        createdAt: ws.created_at,
        updatedAt: ws.updated_at
      }));
    },

    // Get ALL workspaces (ADMIN only)
    getAllWorkspaces: async (_, __, { req }) => {
      if (!req.user) {
        throw new AuthenticationError('Authentication required');
      }

      if (req.user.role !== 'ADMIN') {
        throw new ForbiddenError('Admin access required');
      }

      const result = await query(
        'SELECT id, name, description, created_at, updated_at FROM workspaces ORDER BY created_at DESC'
      );

      return result.rows.map(ws => ({
        id: ws.id,
        name: ws.name,
        description: ws.description,
        createdAt: ws.created_at,
        updatedAt: ws.updated_at
      }));
    }
  },

  Mutation: {
    // Create workspace (auto-assign creator as OWNER)
    createWorkspace: async (_, { input }, { req }) => {
      try {
        if (!req.user) {
          throw new AuthenticationError('Authentication required');
        }

        const { name, description } = input;

        // Create workspace
        const workspaceResult = await query(
          `INSERT INTO workspaces (name, description, created_at)
           VALUES ($1, $2, NOW())
           RETURNING id, name, description, created_at, updated_at`,
          [name, description]
        );

        if (!workspaceResult.rows || workspaceResult.rows.length === 0) {
          logSystemEvent('error', 'Failed to create workspace - no rows returned', {
            userId: req.user.id,
            action: 'WORKSPACE_CREATION_ERROR',
            details: { name, description }
          });
          throw new Error('Failed to create workspace');
        }

        const workspace = workspaceResult.rows[0];

        // Auto-assign creator as OWNER
        await query(
          `INSERT INTO workspace_members (workspace_id, user_id, role, joined_at)
           VALUES ($1, $2, 'OWNER', NOW())`,
          [workspace.id, req.user.id]
        );

        // Log workspace creation (Activity Tracker)
        logActivity('info', 'Workspace created', {
          userId: req.user.id,
          workspaceId: workspace.id,
          action: 'WORKSPACE_CREATED',
          details: { workspaceName: name, description }
        });

        return {
          id: workspace.id,
          name: workspace.name,
          description: workspace.description,
          createdAt: workspace.created_at,
          updatedAt: workspace.updated_at
        };
      } catch (error) {
        logSystemEvent('error', 'Error in createWorkspace', {
          userId: req.user?.id,
          action: 'WORKSPACE_CREATION_ERROR',
          details: { error: error.message, stack: error.stack }
        });
        throw error;
      }
    },

    // Update workspace (requires OWNER role)
    updateWorkspace: async (_, { input }, { req }) => {
      if (!req.user) {
        throw new AuthenticationError('Authentication required');
      }

      const { id, name, description } = input;

      // Check if user is owner
      await checkWorkspaceOwner(id, req.user.id);

      // Update workspace
      const updateFields = [];
      const updateValues = [];
      let paramIndex = 1;

      if (name !== undefined) {
        updateFields.push(`name = $${paramIndex++}`);
        updateValues.push(name);
      }
      if (description !== undefined) {
        updateFields.push(`description = $${paramIndex++}`);
        updateValues.push(description);
      }

      updateFields.push(`updated_at = NOW()`);
      updateValues.push(id);

      const result = await query(
        `UPDATE workspaces 
         SET ${updateFields.join(', ')} 
         WHERE id = $${paramIndex}
         RETURNING id, name, description, created_at, updated_at`,
        updateValues
      );

      const workspace = result.rows[0];
      return {
        id: workspace.id,
        name: workspace.name,
        description: workspace.description,
        createdAt: workspace.created_at,
        updatedAt: workspace.updated_at
      };
    },

    // Add workspace member (requires OWNER role)
    addWorkspaceMember: async (_, { input }, { req }) => {
      if (!req.user) {
        throw new AuthenticationError('Authentication required');
      }

      const { workspaceId, userId, role } = input;

      // Check if user is owner
      await checkWorkspaceOwner(workspaceId, req.user.id);

      // Check if user exists
      const userResult = await query(
        'SELECT id, email FROM users WHERE id = $1',
        [userId]
      );

      if (userResult.rows.length === 0) {
        throw new UserInputError('User not found');
      }

      // Check if user is already a member
      const isMember = await isWorkspaceMember(workspaceId, userId);
      if (isMember) {
        throw new UserInputError('User is already a member of this workspace');
      }

      // Add member
      const memberResult = await query(
        `INSERT INTO workspace_members (workspace_id, user_id, role, joined_at)
         VALUES ($1, $2, $3, NOW())
         RETURNING id, workspace_id, user_id, role, joined_at`,
        [workspaceId, userId, role]
      );

      const member = memberResult.rows[0];

      // Log workspace member addition (Activity Tracker)
      logActivity('info', 'Workspace member added', {
        userId: req.user.id,
        workspaceId,
        action: 'WORKSPACE_MEMBER_ADDED',
        details: { addedUserId: userId, role }
      });

      return {
        id: member.id,
        workspaceId: member.workspace_id,
        userId: member.user_id,
        role: member.role,
        joinedAt: member.joined_at
      };
    },

    // Remove workspace member (requires OWNER role, cannot remove owner)
    removeWorkspaceMember: async (_, { workspaceId, userId }, { req }) => {
      if (!req.user) {
        throw new AuthenticationError('Authentication required');
      }

      // Check if user is owner
      await checkWorkspaceOwner(workspaceId, req.user.id);

      // Get member's role
      const role = await getWorkspaceRole(workspaceId, userId);

      if (!role) {
        throw new UserInputError('User is not a member of this workspace');
      }

      // Cannot remove owner
      if (role === 'OWNER') {
        throw new ForbiddenError('Cannot remove workspace owner');
      }

      // Remove member
      await query(
        'DELETE FROM workspace_members WHERE workspace_id = $1 AND user_id = $2',
        [workspaceId, userId]
      );

      // Log workspace member removal (Activity Tracker)
      logActivity('info', 'Workspace member removed', {
        userId: req.user.id,
        workspaceId,
        action: 'WORKSPACE_MEMBER_REMOVED',
        details: { removedUserId: userId, role }
      });

      return true;
    },

    // Update workspace member role (requires OWNER role, cannot change owner's role)
    updateWorkspaceMemberRole: async (_, { input }, { req }) => {
      if (!req.user) {
        throw new AuthenticationError('Authentication required');
      }

      const { workspaceId, userId, role } = input;

      // Check if user is owner
      await checkWorkspaceOwner(workspaceId, req.user.id);

      // Get current member's role
      const currentRole = await getWorkspaceRole(workspaceId, userId);

      if (!currentRole) {
        throw new UserInputError('User is not a member of this workspace');
      }

      // Cannot change owner's role
      if (currentRole === 'OWNER') {
        throw new ForbiddenError('Cannot change owner\'s role');
      }

      // Update role
      const result = await query(
        `UPDATE workspace_members 
         SET role = $1 
         WHERE workspace_id = $2 AND user_id = $3
         RETURNING id, workspace_id, user_id, role, joined_at`,
        [role, workspaceId, userId]
      );

      const member = result.rows[0];

      // Log role change (Activity Tracker)
      logActivity('info', 'Workspace member role updated', {
        userId: req.user.id,
        workspaceId,
        action: 'WORKSPACE_MEMBER_ROLE_UPDATED',
        details: { targetUserId: userId, oldRole: currentRole, newRole: role }
      });

      return {
        id: member.id,
        workspaceId: member.workspace_id,
        userId: member.user_id,
        role: member.role,
        joinedAt: member.joined_at
      };
    }
  },

  // Nested resolvers
  Workspace: {
    members: async (parent) => {
      const result = await query(
        `SELECT wm.id, wm.workspace_id, wm.user_id, wm.role, wm.joined_at
         FROM workspace_members wm
         WHERE wm.workspace_id = $1
         ORDER BY wm.joined_at ASC`,
        [parent.id]
      );

      return result.rows.map(m => ({
        id: m.id,
        workspaceId: m.workspace_id,
        userId: m.user_id,
        role: m.role,
        joinedAt: m.joined_at
      }));
    },

    projects: async (parent) => {
      const result = await query(
        'SELECT id, name, description, workspace_id, owner_id, created_at, updated_at FROM projects WHERE workspace_id = $1',
        [parent.id]
      );

      return result.rows.map(p => ({
        id: p.id,
        name: p.name,
        description: p.description,
        workspaceId: p.workspace_id,
        ownerId: p.owner_id,
        createdAt: p.created_at,
        updatedAt: p.updated_at
      }));
    }
  },

  WorkspaceMember: {
    user: async (parent) => {
      const result = await query(
        'SELECT id, email, first_name, last_name, role, status, created_at, updated_at FROM users WHERE id = $1',
        [parent.userId || parent.user_id]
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
