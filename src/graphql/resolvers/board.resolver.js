import { query } from '../../config/database.js';
import { logger, logActivity } from '../../utils/logger.js';
import { AuthenticationError, ForbiddenError, UserInputError } from 'apollo-server-express';
import {
  checkWorkspaceRole,
  checkProjectRole,
  checkProjectContributor,
  isProjectMember,
  getProjectRole
} from '../../middleware/authorization.middleware.js';

export const boardResolvers = {
  Query: {
    // Get board by ID
    board: async (_, { id }, { req }) => {
      if (!req.user) {
        throw new AuthenticationError('Authentication required');
      }

      // Get board with project info
      const boardResult = await query(
        `SELECT b.id, b.name, b.description, b.project_id, b.created_at, b.updated_at,
                p.workspace_id
         FROM boards b
         INNER JOIN projects p ON b.project_id = p.id
         WHERE b.id = $1`,
        [id]
      );

      if (boardResult.rows.length === 0) {
        throw new UserInputError('Board not found');
      }

      const board = boardResult.rows[0];

      // Check if user is workspace member (at least VIEWER)
      await checkWorkspaceRole(board.workspace_id, req.user.id, 'VIEWER');

      return {
        id: board.id,
        name: board.name,
        description: board.description,
        projectId: board.project_id,
        createdAt: board.created_at,
        updatedAt: board.updated_at
      };
    },

    // Get boards by project
    boardsByProject: async (_, { projectId }, { req }) => {
      if (!req.user) {
        throw new AuthenticationError('Authentication required');
      }

      // Get project to check workspace membership
      const projectResult = await query(
        'SELECT workspace_id FROM projects WHERE id = $1',
        [projectId]
      );

      if (projectResult.rows.length === 0) {
        throw new UserInputError('Project not found');
      }

      const project = projectResult.rows[0];

      // Check workspace membership
      await checkWorkspaceRole(project.workspace_id, req.user.id, 'VIEWER');

      const result = await query(
        'SELECT id, name, description, project_id, created_at, updated_at FROM boards WHERE project_id = $1 ORDER BY created_at ASC',
        [projectId]
      );

      return result.rows.map(b => ({
        id: b.id,
        name: b.name,
        description: b.description,
        projectId: b.project_id,
        createdAt: b.created_at,
        updatedAt: b.updated_at
      }));
    }
  },

  Mutation: {
    // Create board (requires project CONTRIBUTOR role)
    createBoard: async (_, { input }, { req }) => {
      if (!req.user) {
        throw new AuthenticationError('Authentication required');
      }

      const { projectId, name, description } = input;

      // Get project to verify workspace membership
      const projectResult = await query(
        'SELECT workspace_id FROM projects WHERE id = $1',
        [projectId]
      );

      if (projectResult.rows.length === 0) {
        throw new UserInputError('Project not found');
      }

      const project = projectResult.rows[0];

      // Check if user is project contributor or has workspace MEMBER role
      try {
        await checkProjectContributor(projectId, req.user.id);
      } catch (error) {
        // If not project member, check workspace role
        await checkWorkspaceRole(project.workspace_id, req.user.id, 'MEMBER');
      }

      // Create board
      const result = await query(
        `INSERT INTO boards (project_id, name, description, created_at)
         VALUES ($1, $2, $3, NOW())
         RETURNING id, name, description, project_id, created_at, updated_at`,
        [projectId, name, description]
      );

      const board = result.rows[0];

      // Log board creation (Activity Tracker)
      logActivity('info', 'Board created', {
        userId: req.user.id,
        boardId: board.id,
        projectId,
        action: 'BOARD_CREATED',
        details: { boardName: name, description }
      });

      return {
        id: board.id,
        name: board.name,
        description: board.description,
        projectId: board.project_id,
        createdAt: board.created_at,
        updatedAt: board.updated_at
      };
    },

    // Update board (requires project CONTRIBUTOR role)
    updateBoard: async (_, { id, name, description }, { req }) => {
      if (!req.user) {
        throw new AuthenticationError('Authentication required');
      }

      // Get board with project info
      const boardResult = await query(
        `SELECT b.id, b.name, b.project_id, p.workspace_id
         FROM boards b
         INNER JOIN projects p ON b.project_id = p.id
         WHERE b.id = $1`,
        [id]
      );

      if (boardResult.rows.length === 0) {
        throw new UserInputError('Board not found');
      }

      const board = boardResult.rows[0];

      // Check if user is project contributor or has workspace MEMBER role
      try {
        await checkProjectContributor(board.project_id, req.user.id);
      } catch (error) {
        await checkWorkspaceRole(board.workspace_id, req.user.id, 'MEMBER');
      }

      // Update board
      const result = await query(
        `UPDATE boards 
         SET name = $1, description = $2, updated_at = NOW()
         WHERE id = $3
         RETURNING id, name, description, project_id, created_at, updated_at`,
        [name, description, id]
      );

      const updatedBoard = result.rows[0];

      // Log board update (Activity Tracker)
      logActivity('info', 'Board updated', {
        userId: req.user.id,
        boardId: id,
        action: 'BOARD_UPDATED',
        details: { boardName: name, description }
      });

      return {
        id: updatedBoard.id,
        name: updatedBoard.name,
        description: updatedBoard.description,
        projectId: updatedBoard.project_id,
        createdAt: updatedBoard.created_at,
        updatedAt: updatedBoard.updated_at
      };
    },

    // Delete board (requires project CONTRIBUTOR role)
    deleteBoard: async (_, { id }, { req }) => {
      if (!req.user) {
        throw new AuthenticationError('Authentication required');
      }

      // Get board with project info
      const boardResult = await query(
        `SELECT b.id, b.name, b.project_id, p.workspace_id
         FROM boards b
         INNER JOIN projects p ON b.project_id = p.id
         WHERE b.id = $1`,
        [id]
      );

      if (boardResult.rows.length === 0) {
        throw new UserInputError('Board not found');
      }

      const board = boardResult.rows[0];

      // Check if user is project contributor or has workspace MEMBER role
      try {
        await checkProjectContributor(board.project_id, req.user.id);
      } catch (error) {
        await checkWorkspaceRole(board.workspace_id, req.user.id, 'MEMBER');
      }

      // Delete board (CASCADE will delete columns and tasks)
      await query('DELETE FROM boards WHERE id = $1', [id]);

      // Log board deletion (Activity Tracker)
      logActivity('info', 'Board deleted', {
        userId: req.user.id,
        boardId: id,
        action: 'BOARD_DELETED',
        details: { boardName: board.name }
      });

      return true;
    },

    // Create board column
    createBoardColumn: async (_, { input }, { req }) => {
      if (!req.user) {
        throw new AuthenticationError('Authentication required');
      }

      const { boardId, name, position } = input;

      // Get board with project info
      const boardResult = await query(
        `SELECT b.id, b.project_id, p.workspace_id
         FROM boards b
         INNER JOIN projects p ON b.project_id = p.id
         WHERE b.id = $1`,
        [boardId]
      );

      if (boardResult.rows.length === 0) {
        throw new UserInputError('Board not found');
      }

      const board = boardResult.rows[0];

      // Check if user is project contributor or has workspace MEMBER role
      try {
        await checkProjectContributor(board.project_id, req.user.id);
      } catch (error) {
        await checkWorkspaceRole(board.workspace_id, req.user.id, 'MEMBER');
      }

      // Handle position conflicts by shifting existing columns
      await query(
        'UPDATE board_columns SET position = position + 1 WHERE board_id = $1 AND position >= $2',
        [boardId, position]
      );

      // Create column
      const result = await query(
        `INSERT INTO board_columns (board_id, name, position, created_at)
         VALUES ($1, $2, $3, NOW())
         RETURNING id, board_id, name, position, created_at, updated_at`,
        [boardId, name, position]
      );

      const column = result.rows[0];

      // Log column creation (Activity Tracker)
      logActivity('info', 'Board column created', {
        userId: req.user.id,
        columnId: column.id,
        boardId,
        action: 'BOARD_COLUMN_CREATED',
        details: { columnName: name, position }
      });

      return {
        id: column.id,
        boardId: column.board_id,
        name: column.name,
        position: column.position,
        createdAt: column.created_at,
        updatedAt: column.updated_at
      };
    },

    // Update board column
    updateBoardColumn: async (_, { id, name, position }, { req }) => {
      if (!req.user) {
        throw new AuthenticationError('Authentication required');
      }

      // Get column with board and project info
      const columnResult = await query(
        `SELECT bc.id, bc.board_id, bc.name, bc.position, b.project_id, p.workspace_id
         FROM board_columns bc
         INNER JOIN boards b ON bc.board_id = b.id
         INNER JOIN projects p ON b.project_id = p.id
         WHERE bc.id = $1`,
        [id]
      );

      if (columnResult.rows.length === 0) {
        throw new UserInputError('Board column not found');
      }

      const column = columnResult.rows[0];

      // Check if user is project contributor or has workspace MEMBER role
      try {
        await checkProjectContributor(column.project_id, req.user.id);
      } catch (error) {
        await checkWorkspaceRole(column.workspace_id, req.user.id, 'MEMBER');
      }

      // Build dynamic update query
      const updateFields = [];
      const updateValues = [];
      let paramIndex = 1;

      if (name !== undefined) {
        updateFields.push(`name = $${paramIndex++}`);
        updateValues.push(name);
      }

      if (position !== undefined && position !== column.position) {
        // Handle position changes by shifting other columns
        if (position > column.position) {
          // Moving right, shift columns left
          await query(
            'UPDATE board_columns SET position = position - 1 WHERE board_id = $1 AND position > $2 AND position <= $3',
            [column.board_id, column.position, position]
          );
        } else {
          // Moving left, shift columns right
          await query(
            'UPDATE board_columns SET position = position + 1 WHERE board_id = $1 AND position >= $2 AND position < $3',
            [column.board_id, position, column.position]
          );
        }

        updateFields.push(`position = $${paramIndex++}`);
        updateValues.push(position);
      }

      if (updateFields.length === 0) {
        return {
          id: column.id,
          boardId: column.board_id,
          name: column.name,
          position: column.position,
          createdAt: column.created_at,
          updatedAt: column.updated_at
        };
      }

      updateFields.push(`updated_at = NOW()`);
      updateValues.push(id);

      const result = await query(
        `UPDATE board_columns 
         SET ${updateFields.join(', ')} 
         WHERE id = $${paramIndex}
         RETURNING id, board_id, name, position, created_at, updated_at`,
        updateValues
      );

      const updatedColumn = result.rows[0];

      // Log column update (Activity Tracker)
      logActivity('info', 'Board column updated', {
        userId: req.user.id,
        columnId: id,
        action: 'BOARD_COLUMN_UPDATED',
        details: { columnName: name || column.name, position }
      });

      return {
        id: updatedColumn.id,
        boardId: updatedColumn.board_id,
        name: updatedColumn.name,
        position: updatedColumn.position,
        createdAt: updatedColumn.created_at,
        updatedAt: updatedColumn.updated_at
      };
    },

    // Delete board column
    deleteBoardColumn: async (_, { id }, { req }) => {
      if (!req.user) {
        throw new AuthenticationError('Authentication required');
      }

      // Get column with board and project info
      const columnResult = await query(
        `SELECT bc.id, bc.name, bc.position, bc.board_id, b.project_id, p.workspace_id
         FROM board_columns bc
         INNER JOIN boards b ON bc.board_id = b.id
         INNER JOIN projects p ON b.project_id = p.id
         WHERE bc.id = $1`,
        [id]
      );

      if (columnResult.rows.length === 0) {
        throw new UserInputError('Board column not found');
      }

      const column = columnResult.rows[0];

      // Check if user is project contributor or has workspace MEMBER role
      try {
        await checkProjectContributor(column.project_id, req.user.id);
      } catch (error) {
        await checkWorkspaceRole(column.workspace_id, req.user.id, 'MEMBER');
      }

      // Delete column (CASCADE will delete tasks)
      await query('DELETE FROM board_columns WHERE id = $1', [id]);

      // Shift remaining columns to fill the gap
      await query(
        'UPDATE board_columns SET position = position - 1 WHERE board_id = $1 AND position > $2',
        [column.board_id, column.position]
      );

      // Log column deletion (Activity Tracker)
      logActivity('info', 'Board column deleted', {
        userId: req.user.id,
        columnId: id,
        action: 'BOARD_COLUMN_DELETED',
        details: { columnName: column.name, boardId: column.board_id }
      });

      return true;
    }
  },

  // Nested resolvers
  Board: {
    columns: async (parent) => {
      const result = await query(
        'SELECT id, board_id, name, position, created_at, updated_at FROM board_columns WHERE board_id = $1 ORDER BY position ASC',
        [parent.id]
      );

      return result.rows.map(c => ({
        id: c.id,
        boardId: c.board_id,
        name: c.name,
        position: c.position,
        createdAt: c.created_at,
        updatedAt: c.updated_at
      }));
    }
  },

  BoardColumn: {
    tasks: async (parent) => {
      const result = await query(
        'SELECT id, column_id, title, description, reporter_id, priority, status, due_date, position, created_at, updated_at FROM tasks WHERE column_id = $1 ORDER BY position ASC',
        [parent.id]
      );

      return result.rows.map(t => ({
        id: t.id,
        columnId: t.column_id,
        title: t.title,
        description: t.description,
        reporterId: t.reporter_id,
        priority: t.priority,
        status: t.status,
        dueDate: t.due_date,
        position: t.position,
        createdAt: t.created_at,
        updatedAt: t.updated_at
      }));
    }
  }
};
