import { query } from '../../config/database.js';
import { logger, logActivity, logSystemEvent } from '../../utils/logger.js';
import { AuthenticationError, ForbiddenError, UserInputError } from 'apollo-server-express';
import {
  checkWorkspaceRole,
  checkProjectRole,
  checkProjectContributor,
  checkProjectLeadOrWorkspaceOwner,
  isProjectMember,
  getProjectRole
} from '../../middleware/authorization.middleware.js';

export const projectResolvers = {
  Query: {
    // Get project by ID
    project: async (_, { id }, { req }) => {
      if (!req.user) {
        throw new AuthenticationError('Authentication required');
      }

      // Get project
      const projectResult = await query(
        'SELECT id, name, description, workspace_id, owner_id, created_at, updated_at FROM projects WHERE id = $1',
        [id]
      );

      if (projectResult.rows.length === 0) {
        throw new UserInputError('Project not found');
      }

      const project = projectResult.rows[0];

      // Check if user is workspace member
      await checkWorkspaceRole(project.workspace_id, req.user.id, 'VIEWER');

      return {
        id: project.id,
        name: project.name,
        description: project.description,
        workspaceId: project.workspace_id,
        ownerId: project.owner_id,
        createdAt: project.created_at,
        updatedAt: project.updated_at
      };
    },

    // Get all projects
    projects: async (_, __, { req }) => {
      if (!req.user) {
        throw new AuthenticationError('Authentication required');
      }

      // Get projects from workspaces user is a member of
      const result = await query(
        `SELECT DISTINCT p.id, p.name, p.description, p.workspace_id, p.owner_id, p.created_at, p.updated_at
         FROM projects p
         INNER JOIN workspace_members wm ON p.workspace_id = wm.workspace_id
         WHERE wm.user_id = $1
         ORDER BY p.created_at DESC`,
        [req.user.id]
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
    },

    // Get projects by workspace
    projectsByWorkspace: async (_, { workspaceId }, { req }) => {
      if (!req.user) {
        throw new AuthenticationError('Authentication required');
      }

      // Check workspace membership
      await checkWorkspaceRole(workspaceId, req.user.id, 'VIEWER');

      const result = await query(
        'SELECT id, name, description, workspace_id, owner_id, created_at, updated_at FROM projects WHERE workspace_id = $1',
        [workspaceId]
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

  Mutation: {
    // Create project (requires workspace MEMBER or higher role)
    createProject: async (_, { input }, { req }) => {
      if (!req.user) {
        throw new AuthenticationError('Authentication required');
      }

      const { workspaceId, name, description } = input;

      // Check if user is workspace member
      await checkWorkspaceRole(workspaceId, req.user.id, 'MEMBER');

      // Create project
      const projectResult = await query(
        `INSERT INTO projects (name, description, workspace_id, owner_id, created_at)
         VALUES ($1, $2, $3, $4, NOW())
         RETURNING id, name, description, workspace_id, owner_id, created_at, updated_at`,
        [name, description, workspaceId, req.user.id]
      );

      const project = projectResult.rows[0];

      // Auto-add creator as PROJECT_LEAD
      await query(
        `INSERT INTO project_membership (project_id, user_id, role, joined_at)
         VALUES ($1, $2, 'PROJECT_LEAD', NOW())`,
        [project.id, req.user.id]
      );

      // Log project creation (Activity Tracker)
      logActivity('info', 'Project created', {
        userId: req.user.id,
        projectId: project.id,
        workspaceId,
        action: 'PROJECT_CREATED',
        details: { projectName: name, description }
      });

      return {
        id: project.id,
        name: project.name,
        description: project.description,
        workspaceId: project.workspace_id,
        ownerId: project.owner_id,
        createdAt: project.created_at,
        updatedAt: project.updated_at
      };
    },

    // Update project (requires workspace MEMBER role)
    updateProject: async (_, { input }, { req }) => {
      if (!req.user) {
        throw new AuthenticationError('Authentication required');
      }

      const { id, name, description } = input;

      // Get project
      const projectResult = await query(
        'SELECT id, name, description, workspace_id, owner_id, created_at, updated_at FROM projects WHERE id = $1',
        [id]
      );

      if (projectResult.rows.length === 0) {
        throw new UserInputError('Project not found');
      }

      const project = projectResult.rows[0];

      // Check workspace membership
      await checkWorkspaceRole(project.workspace_id, req.user.id, 'MEMBER');

      // Update project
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
        `UPDATE projects 
         SET ${updateFields.join(', ')} 
         WHERE id = $${paramIndex}
         RETURNING id, name, description, workspace_id, owner_id, created_at, updated_at`,
        updateValues
      );

      const updatedProject = result.rows[0];
      return {
        id: updatedProject.id,
        name: updatedProject.name,
        description: updatedProject.description,
        workspaceId: updatedProject.workspace_id,
        ownerId: updatedProject.owner_id,
        createdAt: updatedProject.created_at,
        updatedAt: updatedProject.updated_at
      };
    },

    // Delete project (requires project lead or workspace owner)
    deleteProject: async (_, { id }, { req }) => {
      if (!req.user) {
        throw new AuthenticationError('Authentication required');
      }

      // Get project
      const projectResult = await query(
        'SELECT id, name, workspace_id FROM projects WHERE id = $1',
        [id]
      );

      if (projectResult.rows.length === 0) {
        throw new UserInputError('Project not found');
      }

      const project = projectResult.rows[0];

      // Check if user is project lead or workspace owner
      await checkProjectLeadOrWorkspaceOwner(project.id, project.workspace_id, req.user.id);

      // Delete project (CASCADE will delete all related records)
      await query('DELETE FROM projects WHERE id = $1', [id]);

      // Log project deletion (Activity Tracker)
      logActivity('info', 'Project deleted', {
        userId: req.user.id,
        projectId: id,
        action: 'PROJECT_DELETED',
        details: { projectName: project.name }
      });

      return true;
    },

    // Add project member (requires workspace MEMBER, must be workspace member first)
    addProjectMember: async (_, { input }, { req }) => {
      if (!req.user) {
        throw new AuthenticationError('Authentication required');
      }

      const { projectId, userId, role } = input;

      // Get project
      const projectResult = await query(
        'SELECT id, name, workspace_id FROM projects WHERE id = $1',
        [projectId]
      );

      if (projectResult.rows.length === 0) {
        throw new UserInputError('Project not found');
      }

      const project = projectResult.rows[0];

      // Check if user adding member is workspace member
      await checkWorkspaceRole(project.workspace_id, req.user.id, 'MEMBER');

      // Check if user to be added is workspace member
      const checkMemberResult = await query(
        'SELECT role FROM workspace_members WHERE workspace_id = $1 AND user_id = $2',
        [project.workspace_id, userId]
      );

      if (checkMemberResult.rows.length === 0) {
        throw new UserInputError('User must be a workspace member first');
      }

      // Check if user exists
      const userResult = await query(
        'SELECT id, email FROM users WHERE id = $1',
        [userId]
      );

      if (userResult.rows.length === 0) {
        throw new UserInputError('User not found');
      }

      // Check if user is already a project member
      const isMember = await isProjectMember(projectId, userId);
      if (isMember) {
        throw new UserInputError('User is already a member of this project');
      }

      // Add member
      const memberResult = await query(
        `INSERT INTO project_membership (project_id, user_id, role, joined_at)
         VALUES ($1, $2, $3, NOW())
         RETURNING id, project_id, user_id, role, joined_at`,
        [projectId, userId, role]
      );

      const member = memberResult.rows[0];

      // Log project member addition (Activity Tracker)
      logActivity('info', 'Project member added', {
        userId: req.user.id,
        projectId,
        action: 'PROJECT_MEMBER_ADDED',
        details: { addedUserId: userId, role }
      });

      return {
        id: member.id,
        projectId: member.project_id,
        userId: member.user_id,
        role: member.role,
        joinedAt: member.joined_at
      };
    },

    // Remove project member (requires project lead or workspace owner)
    removeProjectMember: async (_, { projectId, userId }, { req }) => {
      if (!req.user) {
        throw new AuthenticationError('Authentication required');
      }

      // Get project
      const projectResult = await query(
        'SELECT id, name, workspace_id FROM projects WHERE id = $1',
        [projectId]
      );

      if (projectResult.rows.length === 0) {
        throw new UserInputError('Project not found');
      }

      const project = projectResult.rows[0];

      // Check if user is project lead or workspace owner
      await checkProjectLeadOrWorkspaceOwner(projectId, project.workspace_id, req.user.id);

      // Check if user is project member
      const role = await getProjectRole(projectId, userId);
      if (!role) {
        throw new UserInputError('User is not a member of this project');
      }

      // Remove member
      await query(
        'DELETE FROM project_membership WHERE project_id = $1 AND user_id = $2',
        [projectId, userId]
      );

      // Log project member removal (Activity Tracker)
      logActivity('info', 'Project member removed', {
        userId: req.user.id,
        projectId,
        action: 'PROJECT_MEMBER_REMOVED',
        details: { removedUserId: userId }
      });

      return true;
    },

    // Update project member role (requires project lead or workspace owner)
    updateProjectMemberRole: async (_, { input }, { req }) => {
      if (!req.user) {
        throw new AuthenticationError('Authentication required');
      }

      const { projectId, userId, role } = input;

      // Get project
      const projectResult = await query(
        'SELECT id, name, workspace_id FROM projects WHERE id = $1',
        [projectId]
      );

      if (projectResult.rows.length === 0) {
        throw new UserInputError('Project not found');
      }

      const project = projectResult.rows[0];

      // Check if user is project lead or workspace owner
      await checkProjectLeadOrWorkspaceOwner(projectId, project.workspace_id, req.user.id);

      // Get current member's role
      const currentRole = await getProjectRole(projectId, userId);

      if (!currentRole) {
        throw new UserInputError('User is not a member of this project');
      }

      // Update role
      const result = await query(
        `UPDATE project_membership 
         SET role = $1 
         WHERE project_id = $2 AND user_id = $3
         RETURNING id, project_id, user_id, role, joined_at`,
        [role, projectId, userId]
      );

      const member = result.rows[0];

      // Log role change (Activity Tracker)
      logActivity('info', 'Project member role updated', {
        userId: req.user.id,
        projectId,
        action: 'PROJECT_MEMBER_ROLE_UPDATED',
        details: { targetUserId: userId, oldRole: currentRole, newRole: role }
      });

      return {
        id: member.id,
        projectId: member.project_id,
        userId: member.user_id,
        role: member.role,
        joinedAt: member.joined_at
      };
    }
  },

  // Nested resolvers
  Project: {
    owner: async (parent) => {
      const result = await query(
        'SELECT id, email, first_name, last_name, role, status, created_at, updated_at FROM users WHERE id = $1',
        [parent.ownerId || parent.owner_id]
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

    members: async (parent) => {
      const result = await query(
        `SELECT pm.id, pm.project_id, pm.user_id, pm.role, pm.joined_at
         FROM project_membership pm
         WHERE pm.project_id = $1
         ORDER BY pm.joined_at ASC`,
        [parent.id]
      );

      return result.rows.map(m => ({
        id: m.id,
        projectId: m.project_id,
        userId: m.user_id,
        role: m.role,
        joinedAt: m.joined_at
      }));
    },

    workspace: async (parent) => {
      const result = await query(
        'SELECT id, name, description, created_at, updated_at FROM workspaces WHERE id = $1',
        [parent.workspaceId || parent.workspace_id]
      );

      const workspace = result.rows[0];
      return {
        id: workspace.id,
        name: workspace.name,
        description: workspace.description,
        createdAt: workspace.created_at,
        updatedAt: workspace.updated_at
      };
    }
  },

  ProjectMembership: {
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
