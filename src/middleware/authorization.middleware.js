import { query } from '../config/database.js';
import { ForbiddenError } from 'apollo-server-express';

// Role hierarchy for workspace roles
const WORKSPACE_ROLES = {
  VIEWER: 1,
  MEMBER: 2,
  OWNER: 3
};

// Role hierarchy for project roles
const PROJECT_ROLES = {
  PROJECT_VIEWER: 1,
  CONTRIBUTOR: 2,
  PROJECT_LEAD: 3
};

/**
 * Check if user has minimum required role in workspace
 * Returns the user's role or null if not a member
 */
export const getWorkspaceRole = async (workspaceId, userId) => {
  const result = await query(
    'SELECT role FROM workspace_members WHERE workspace_id = $1 AND user_id = $2',
    [workspaceId, userId]
  );
  
  if (result.rows.length === 0) {
    return null;
  }
  
  return result.rows[0].role;
};

/**
 * Check if user is workspace owner
 */
export const checkWorkspaceOwner = async (workspaceId, userId) => {
  const role = await getWorkspaceRole(workspaceId, userId);
  
  if (role !== 'OWNER') {
    throw new ForbiddenError('Only workspace owner can perform this action');
  }
  
  return true;
};

/**
 * Check if user has minimum required workspace role
 * @param {number} workspaceId - Workspace ID
 * @param {number} userId - User ID
 * @param {string} minRole - Minimum required role (VIEWER, MEMBER, or OWNER)
 */
export const checkWorkspaceRole = async (workspaceId, userId, minRole = 'VIEWER') => {
  const role = await getWorkspaceRole(workspaceId, userId);
  
  if (!role) {
    throw new ForbiddenError('You are not a member of this workspace');
  }
  
  const userRoleLevel = WORKSPACE_ROLES[role];
  const requiredRoleLevel = WORKSPACE_ROLES[minRole];
  
  if (userRoleLevel < requiredRoleLevel) {
    throw new ForbiddenError(`Required role: ${minRole}. Your role: ${role}`);
  }
  
  return true;
};

/**
 * Check if user is workspace member (any role)
 */
export const checkWorkspaceMember = async (workspaceId, userId) => {
  const role = await getWorkspaceRole(workspaceId, userId);
  
  if (!role) {
    throw new ForbiddenError('You are not a member of this workspace');
  }
  
  return role;
};

/**
 * Get user's project role
 */
export const getProjectRole = async (projectId, userId) => {
  const result = await query(
    'SELECT role FROM project_membership WHERE project_id = $1 AND user_id = $2',
    [projectId, userId]
  );
  
  if (result.rows.length === 0) {
    return null;
  }
  
  return result.rows[0].role;
};

/**
 * Check if user has minimum required project role
 * @param {number} projectId - Project ID
 * @param {number} userId - User ID
 * @param {string} minRole - Minimum required role (PROJECT_VIEWER, CONTRIBUTOR, or PROJECT_LEAD)
 */
export const checkProjectRole = async (projectId, userId, minRole = 'PROJECT_VIEWER') => {
  const role = await getProjectRole(projectId, userId);
  
  if (!role) {
    throw new ForbiddenError('You are not a member of this project');
  }
  
  const userRoleLevel = PROJECT_ROLES[role];
  const requiredRoleLevel = PROJECT_ROLES[minRole];
  
  if (userRoleLevel < requiredRoleLevel) {
    throw new ForbiddenError(`Required role: ${minRole}. Your role: ${role}`);
  }
  
  return true;
};

/**
 * Check if user can perform project operations (has CONTRIBUTOR or higher role)
 */
export const checkProjectContributor = async (projectId, userId) => {
  return await checkProjectRole(projectId, userId, 'CONTRIBUTOR');
};

/**
 * Check if user is project lead or workspace owner
 * Used for operations that require elevated permissions
 */
export const checkProjectLeadOrWorkspaceOwner = async (projectId, workspaceId, userId) => {
  // First check if user is project lead
  const projectRole = await getProjectRole(projectId, userId);
  
  if (projectRole === 'PROJECT_LEAD') {
    return true;
  }
  
  // If not project lead, check if user is workspace owner
  const workspaceRole = await getWorkspaceRole(workspaceId, userId);
  
  if (workspaceRole === 'OWNER') {
    return true;
  }
  
  throw new ForbiddenError('Only project lead or workspace owner can perform this action');
};

/**
 * Check if user is already a workspace member
 */
export const isWorkspaceMember = async (workspaceId, userId) => {
  const role = await getWorkspaceRole(workspaceId, userId);
  return role !== null;
};

/**
 * Check if user is already a project member
 */
export const isProjectMember = async (projectId, userId) => {
  const role = await getProjectRole(projectId, userId);
  return role !== null;
};

export default {
  checkWorkspaceOwner,
  checkWorkspaceRole,
  checkWorkspaceMember,
  checkProjectRole,
  checkProjectContributor,
  checkProjectLeadOrWorkspaceOwner,
  isWorkspaceMember,
  isProjectMember
};
