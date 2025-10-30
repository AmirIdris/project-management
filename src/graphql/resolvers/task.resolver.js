import { query } from '../../config/database.js';
import { logger, logActivity, logSystemEvent } from '../../utils/logger.js';
import { AuthenticationError, ForbiddenError, UserInputError } from 'apollo-server-express';
import {
  checkWorkspaceRole,
  checkProjectRole,
  checkProjectContributor,
  isProjectMember,
  getProjectRole
} from '../../middleware/authorization.middleware.js';
import { publishTaskStatusUpdate, getWorkspaceMembers, SUBSCRIPTION_EVENTS } from '../../utils/pubsub.js';
import { pubsub } from '../../utils/pubsub.js';

// Helper function to create notifications for task assignments
const createTaskAssignmentNotifications = async (taskId, newAssigneeIds, taskTitle, assignerId) => {
  if (!newAssigneeIds || newAssigneeIds.length === 0) return;

  // Create notifications for newly assigned users
  for (const assigneeId of newAssigneeIds) {
    if (assigneeId !== assignerId) { // Don't notify the person who made the assignment
      try {
        await query(
          `INSERT INTO notifications (title, body, recipient_id, status, related_entity_id, created_at)
           VALUES ($1, $2, $3, 'DELIVERED', $4, NOW())`,
          [
            'Task Assigned',
            `You have been assigned to task: ${taskTitle}`,
            assigneeId,
            taskId
          ]
        );
      } catch (error) {
        logSystemEvent('error', 'Failed to create task assignment notification', {
          action: 'NOTIFICATION_CREATION_ERROR',
          details: { taskId, assigneeId, error: error.message }
        });
      }
    }
  }
};

// Helper function to get workspace ID from task hierarchy
const getWorkspaceIdFromTask = async (taskId) => {
  const result = await query(
    `SELECT p.workspace_id
     FROM tasks t
     INNER JOIN board_columns bc ON t.column_id = bc.id
     INNER JOIN boards b ON bc.board_id = b.id
     INNER JOIN projects p ON b.project_id = p.id
     WHERE t.id = $1`,
    [taskId]
  );
  
  return result.rows.length > 0 ? result.rows[0].workspace_id : null;
};

// Helper function to get project ID from task hierarchy
const getProjectIdFromTask = async (taskId) => {
  const result = await query(
    `SELECT p.id as project_id
     FROM tasks t
     INNER JOIN board_columns bc ON t.column_id = bc.id
     INNER JOIN boards b ON bc.board_id = b.id
     INNER JOIN projects p ON b.project_id = p.id
     WHERE t.id = $1`,
    [taskId]
  );
  
  return result.rows.length > 0 ? result.rows[0].project_id : null;
};

export const taskResolvers = {
  Query: {
    // Get task by ID
    task: async (_, { id }, { req }) => {
      if (!req.user) {
        throw new AuthenticationError('Authentication required');
      }

      // Get task with hierarchy info
      const taskResult = await query(
        `SELECT t.id, t.column_id, t.title, t.description, t.reporter_id, t.priority, 
                t.status, t.due_date, t.position, t.created_at, t.updated_at,
                p.workspace_id, p.id as project_id
         FROM tasks t
         INNER JOIN board_columns bc ON t.column_id = bc.id
         INNER JOIN boards b ON bc.board_id = b.id
         INNER JOIN projects p ON b.project_id = p.id
         WHERE t.id = $1`,
        [id]
      );

      if (taskResult.rows.length === 0) {
        throw new UserInputError('Task not found');
      }

      const task = taskResult.rows[0];

      // Check if user is workspace member (at least VIEWER)
      await checkWorkspaceRole(task.workspace_id, req.user.id, 'VIEWER');

      return {
        id: task.id,
        columnId: task.column_id,
        title: task.title,
        description: task.description,
        reporterId: task.reporter_id,
        priority: task.priority,
        status: task.status,
        dueDate: task.due_date,
        position: task.position,
        createdAt: task.created_at,
        updatedAt: task.updated_at
      };
    },

    // Get tasks by column
    tasksByColumn: async (_, { columnId }, { req }) => {
      if (!req.user) {
        throw new AuthenticationError('Authentication required');
      }

      // Get column with project info to check access
      const columnResult = await query(
        `SELECT bc.id, p.workspace_id
         FROM board_columns bc
         INNER JOIN boards b ON bc.board_id = b.id
         INNER JOIN projects p ON b.project_id = p.id
         WHERE bc.id = $1`,
        [columnId]
      );

      if (columnResult.rows.length === 0) {
        throw new UserInputError('Column not found');
      }

      const column = columnResult.rows[0];

      // Check workspace membership
      await checkWorkspaceRole(column.workspace_id, req.user.id, 'VIEWER');

      const result = await query(
        'SELECT id, column_id, title, description, reporter_id, priority, status, due_date, position, created_at, updated_at FROM tasks WHERE column_id = $1 ORDER BY position ASC',
        [columnId]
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
    },

    // Get tasks by assignee
    tasksByAssignee: async (_, { assigneeId }, { req }) => {
      if (!req.user) {
        throw new AuthenticationError('Authentication required');
      }

      // Users can only see their own assigned tasks unless they're admin
      if (req.user.role !== 'ADMIN' && req.user.id != assigneeId) {
        throw new ForbiddenError('You can only view your own assigned tasks');
      }

      const result = await query(
        `SELECT DISTINCT t.id, t.column_id, t.title, t.description, t.reporter_id, 
                t.priority, t.status, t.due_date, t.position, t.created_at, t.updated_at
         FROM tasks t
         INNER JOIN task_assignments ta ON t.id = ta.task_id
         INNER JOIN board_columns bc ON t.column_id = bc.id
         INNER JOIN boards b ON bc.board_id = b.id
         INNER JOIN projects p ON b.project_id = p.id
         INNER JOIN workspace_members wm ON p.workspace_id = wm.workspace_id
         WHERE ta.user_id = $1 AND wm.user_id = $2
         ORDER BY t.created_at DESC`,
        [assigneeId, req.user.id]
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
  },

  Mutation: {
    // Create task
    createTask: async (_, { input }, { req }) => {
      if (!req.user) {
        throw new AuthenticationError('Authentication required');
      }

      const { columnId, title, description, assigneeIds, priority, dueDate, position } = input;

      // Get column with project info
      const columnResult = await query(
        `SELECT bc.id, bc.name as column_name, bc.board_id, b.name as board_name, b.project_id, p.name as project_name, p.workspace_id
         FROM board_columns bc
         INNER JOIN boards b ON bc.board_id = b.id
         INNER JOIN projects p ON b.project_id = p.id
         WHERE bc.id = $1`,
        [columnId]
      );

      if (columnResult.rows.length === 0) {
        // Try to provide helpful debugging info
        const columnExistsCheck = await query(
          'SELECT id, name, board_id FROM board_columns WHERE id = $1',
          [columnId]
        );
        
        let errorMessage = `Column with id "${columnId}" not found. `;
        
        if (columnExistsCheck.rows.length === 0) {
          errorMessage += 'This column does not exist. ';
        } else {
          errorMessage += 'The column exists but may not be properly linked to a board or project. ';
        }
        
        errorMessage += 'Please ensure you have: 1) Created a workspace, 2) Created a project, 3) Created a board, 4) Created board columns.';
        
        throw new UserInputError(errorMessage);
      }

      const column = columnResult.rows[0];

      // Check if user is project contributor or has workspace MEMBER role
      try {
        await checkProjectContributor(column.project_id, req.user.id);
      } catch (error) {
        await checkWorkspaceRole(column.workspace_id, req.user.id, 'MEMBER');
      }

      // Validate assignees are workspace members
      if (assigneeIds && assigneeIds.length > 0) {
        const assigneeCheck = await query(
          `SELECT user_id FROM workspace_members 
           WHERE workspace_id = $1 AND user_id = ANY($2)`,
          [column.workspace_id, assigneeIds]
        );

        if (assigneeCheck.rows.length !== assigneeIds.length) {
          throw new UserInputError('All assignees must be workspace members');
        }
      }

      // Handle position conflicts by shifting existing tasks
      await query(
        'UPDATE tasks SET position = position + 1 WHERE column_id = $1 AND position >= $2',
        [columnId, position]
      );

      // Create task
      const taskResult = await query(
        `INSERT INTO tasks (column_id, title, description, reporter_id, priority, status, due_date, position, created_at)
         VALUES ($1, $2, $3, $4, $5, 'TODO', $6, $7, NOW())
         RETURNING id, column_id, title, description, reporter_id, priority, status, due_date, position, created_at, updated_at`,
        [columnId, title, description, req.user.id, priority, dueDate, position]
      );

      const task = taskResult.rows[0];

      // Add task assignments
      if (assigneeIds && assigneeIds.length > 0) {
        for (const assigneeId of assigneeIds) {
          await query(
            'INSERT INTO task_assignments (task_id, user_id, assigned_at) VALUES ($1, $2, NOW())',
            [task.id, assigneeId]
          );
        }

        // Create notifications for assigned users
        await createTaskAssignmentNotifications(task.id, assigneeIds, title, req.user.id);
      }

      // Log task creation (Activity Tracker)
      logActivity('info', 'Task created', {
        userId: req.user.id,
        taskId: task.id,
        action: 'TASK_CREATED',
        details: { taskTitle: title, columnId, assigneeIds }
      });

      return {
        id: task.id,
        columnId: task.column_id,
        title: task.title,
        description: task.description,
        reporterId: task.reporter_id,
        priority: task.priority,
        status: task.status,
        dueDate: task.due_date,
        position: task.position,
        createdAt: task.created_at,
        updatedAt: task.updated_at
      };
    },

    // Update task
    updateTask: async (_, { input }, { req }) => {
      if (!req.user) {
        throw new AuthenticationError('Authentication required');
      }

      const { id, title, description, assigneeIds, priority, status, dueDate, position, columnId } = input;

      // Get current task with hierarchy info
      const taskResult = await query(
        `SELECT t.id, t.column_id, t.title, t.description, t.reporter_id, t.priority, 
                t.status, t.due_date, t.position, t.created_at, t.updated_at,
                p.workspace_id, p.id as project_id
         FROM tasks t
         INNER JOIN board_columns bc ON t.column_id = bc.id
         INNER JOIN boards b ON bc.board_id = b.id
         INNER JOIN projects p ON b.project_id = p.id
         WHERE t.id = $1`,
        [id]
      );

      if (taskResult.rows.length === 0) {
        throw new UserInputError('Task not found');
      }

      const task = taskResult.rows[0];

      // Check if user is project contributor or has workspace MEMBER role
      try {
        await checkProjectContributor(task.project_id, req.user.id);
      } catch (error) {
        await checkWorkspaceRole(task.workspace_id, req.user.id, 'MEMBER');
      }

      // Get current assignees
      const currentAssignees = await query(
        'SELECT user_id FROM task_assignments WHERE task_id = $1',
        [id]
      );
      const currentAssigneeIds = currentAssignees.rows.map(a => a.user_id);

      // Build dynamic update query
      const updateFields = [];
      const updateValues = [];
      let paramIndex = 1;

      if (title !== undefined) {
        updateFields.push(`title = $${paramIndex++}`);
        updateValues.push(title);
      }
      if (description !== undefined) {
        updateFields.push(`description = $${paramIndex++}`);
        updateValues.push(description);
      }
      if (priority !== undefined) {
        updateFields.push(`priority = $${paramIndex++}`);
        updateValues.push(priority);
      }
      if (status !== undefined) {
        updateFields.push(`status = $${paramIndex++}`);
        updateValues.push(status);
      }
      if (dueDate !== undefined) {
        updateFields.push(`due_date = $${paramIndex++}`);
        updateValues.push(dueDate);
      }

      // Handle column change
      if (columnId !== undefined && columnId !== task.column_id) {
        // Validate new column exists and user has access
        const newColumnResult = await query(
          `SELECT bc.id, b.project_id, p.workspace_id
           FROM board_columns bc
           INNER JOIN boards b ON bc.board_id = b.id
           INNER JOIN projects p ON b.project_id = p.id
           WHERE bc.id = $1`,
          [columnId]
        );

        if (newColumnResult.rows.length === 0) {
          throw new UserInputError('Target column not found');
        }

        const newColumn = newColumnResult.rows[0];

        // Check access to new column's workspace
        await checkWorkspaceRole(newColumn.workspace_id, req.user.id, 'MEMBER');

        updateFields.push(`column_id = $${paramIndex++}`);
        updateValues.push(columnId);

        // Reset position to end when moving between columns
        if (position === undefined) {
          const maxPositionResult = await query(
            'SELECT COALESCE(MAX(position), 0) + 1 as new_position FROM tasks WHERE column_id = $1',
            [columnId]
          );
          const newPosition = maxPositionResult.rows[0].new_position;
          updateFields.push(`position = $${paramIndex++}`);
          updateValues.push(newPosition);
        }
      }

      // Handle position change within same column
      if (position !== undefined && (columnId === undefined || columnId === task.column_id)) {
        const targetColumnId = columnId || task.column_id;
        
        if (position !== task.position) {
          // Handle position changes by shifting other tasks
          if (position > task.position) {
            // Moving down, shift tasks up
            await query(
              'UPDATE tasks SET position = position - 1 WHERE column_id = $1 AND position > $2 AND position <= $3',
              [targetColumnId, task.position, position]
            );
          } else {
            // Moving up, shift tasks down
            await query(
              'UPDATE tasks SET position = position + 1 WHERE column_id = $1 AND position >= $2 AND position < $3',
              [targetColumnId, position, task.position]
            );
          }
        }

        updateFields.push(`position = $${paramIndex++}`);
        updateValues.push(position);
      }

      // Update task if there are changes
      if (updateFields.length > 0) {
        updateFields.push(`updated_at = NOW()`);
        updateValues.push(id);

        await query(
          `UPDATE tasks SET ${updateFields.join(', ')} WHERE id = $${paramIndex}`,
          updateValues
        );
      }

      // Handle assignee changes
      if (assigneeIds !== undefined) {
        // Validate assignees are workspace members
        if (assigneeIds.length > 0) {
          const assigneeCheck = await query(
            `SELECT user_id FROM workspace_members 
             WHERE workspace_id = $1 AND user_id = ANY($2)`,
            [task.workspace_id, assigneeIds]
          );

          if (assigneeCheck.rows.length !== assigneeIds.length) {
            throw new UserInputError('All assignees must be workspace members');
          }
        }

        // Remove old assignments
        await query('DELETE FROM task_assignments WHERE task_id = $1', [id]);

        // Add new assignments
        if (assigneeIds.length > 0) {
          for (const assigneeId of assigneeIds) {
            await query(
              'INSERT INTO task_assignments (task_id, user_id, assigned_at) VALUES ($1, $2, NOW())',
              [id, assigneeId]
            );
          }
        }

        // Find newly assigned users (not in current assignees)
        const newAssignees = assigneeIds.filter(aid => !currentAssigneeIds.includes(aid));
        
        // Create notifications for newly assigned users
        if (newAssignees.length > 0) {
          await createTaskAssignmentNotifications(id, newAssignees, title || task.title, req.user.id);
        }
      }

      // Get updated task
      const updatedTaskResult = await query(
        'SELECT id, column_id, title, description, reporter_id, priority, status, due_date, position, created_at, updated_at FROM tasks WHERE id = $1',
        [id]
      );

      const updatedTask = updatedTaskResult.rows[0];

      // Check if status was changed and publish subscription event
      const statusChanged = status !== undefined && status !== task.status;
      
      // Log task update (Activity Tracker)
      // If status changed, log it as critical activity
      if (statusChanged) {
        logActivity('info', 'Task status changed', {
          userId: req.user.id,
          taskId: id,
          action: 'TASK_STATUS_UPDATED',
          details: { 
            taskTitle: title || task.title, 
            oldStatus: task.status, 
            newStatus: status 
          }
        });
      } else {
        // General task update (non-status changes)
        logActivity('info', 'Task updated', {
          userId: req.user.id,
          taskId: id,
          action: 'TASK_UPDATED',
          details: { 
            taskTitle: title || task.title,
            fieldsUpdated: {
              ...(title !== undefined && { title }),
              ...(description !== undefined && { description }),
              ...(priority !== undefined && { priority }),
              ...(assigneeIds !== undefined && { assigneeIds })
            }
          }
        });
      }

      const updatedTaskResponse = {
        id: updatedTask.id,
        columnId: updatedTask.column_id,
        title: updatedTask.title,
        description: updatedTask.description,
        reporterId: updatedTask.reporter_id,
        priority: updatedTask.priority,
        status: updatedTask.status,
        dueDate: updatedTask.due_date,
        position: updatedTask.position,
        createdAt: updatedTask.created_at,
        updatedAt: updatedTask.updated_at
      };

      // Publish real-time update if status changed
      if (statusChanged) {
        await publishTaskStatusUpdate(updatedTaskResponse);
      }

      return updatedTaskResponse;
    },

    // Delete task
    deleteTask: async (_, { id }, { req }) => {
      if (!req.user) {
        throw new AuthenticationError('Authentication required');
      }

      // Get task with hierarchy info
      const taskResult = await query(
        `SELECT t.id, t.title, t.position, t.column_id, p.workspace_id, p.id as project_id
         FROM tasks t
         INNER JOIN board_columns bc ON t.column_id = bc.id
         INNER JOIN boards b ON bc.board_id = b.id
         INNER JOIN projects p ON b.project_id = p.id
         WHERE t.id = $1`,
        [id]
      );

      if (taskResult.rows.length === 0) {
        throw new UserInputError('Task not found');
      }

      const task = taskResult.rows[0];

      // Check if user is project contributor or has workspace MEMBER role
      try {
        await checkProjectContributor(task.project_id, req.user.id);
      } catch (error) {
        await checkWorkspaceRole(task.workspace_id, req.user.id, 'MEMBER');
      }

      // Delete task (CASCADE will delete assignments, comments, attachments)
      await query('DELETE FROM tasks WHERE id = $1', [id]);

      // Shift remaining tasks to fill the gap
      await query(
        'UPDATE tasks SET position = position - 1 WHERE column_id = $1 AND position > $2',
        [task.column_id, task.position]
      );

      // Log task deletion (Activity Tracker)
      logActivity('info', 'Task deleted', {
        userId: req.user.id,
        taskId: id,
        action: 'TASK_DELETED',
        details: { taskTitle: task.title, columnId: task.column_id }
      });

      return true;
    },

    // Create task comment
    createTaskComment: async (_, { input }, { req }) => {
      if (!req.user) {
        throw new AuthenticationError('Authentication required');
      }

      const { taskId, content } = input;

      // Get task with hierarchy info to check access
      const taskResult = await query(
        `SELECT t.id, p.workspace_id, p.id as project_id
         FROM tasks t
         INNER JOIN board_columns bc ON t.column_id = bc.id
         INNER JOIN boards b ON bc.board_id = b.id
         INNER JOIN projects p ON b.project_id = p.id
         WHERE t.id = $1`,
        [taskId]
      );

      if (taskResult.rows.length === 0) {
        throw new UserInputError('Task not found');
      }

      const task = taskResult.rows[0];

      // Check workspace membership (at least VIEWER can comment)
      await checkWorkspaceRole(task.workspace_id, req.user.id, 'VIEWER');

      // Create comment
      const result = await query(
        `INSERT INTO task_comments (task_id, user_id, content, created_at)
         VALUES ($1, $2, $3, NOW())
         RETURNING id, task_id, user_id, content, created_at, updated_at`,
        [taskId, req.user.id, content]
      );

      const comment = result.rows[0];

      // Log comment creation (Activity Tracker)
      logActivity('info', 'Task comment created', {
        userId: req.user.id,
        taskId,
        action: 'TASK_COMMENT_CREATED',
        details: { commentId: comment.id }
      });

      return {
        id: comment.id,
        taskId: comment.task_id,
        userId: comment.user_id,
        content: comment.content,
        createdAt: comment.created_at,
        updatedAt: comment.updated_at
      };
    },

    // Update task comment
    updateTaskComment: async (_, { id, content }, { req }) => {
      if (!req.user) {
        throw new AuthenticationError('Authentication required');
      }

      // Get comment with ownership check
      const commentResult = await query(
        'SELECT id, task_id, user_id FROM task_comments WHERE id = $1',
        [id]
      );

      if (commentResult.rows.length === 0) {
        throw new UserInputError('Comment not found');
      }

      const comment = commentResult.rows[0];

      // Only allow comment owner or admin to update
      if (comment.user_id !== req.user.id && req.user.role !== 'ADMIN') {
        throw new ForbiddenError('You can only update your own comments');
      }

      // Update comment
      const result = await query(
        `UPDATE task_comments 
         SET content = $1, updated_at = NOW() 
         WHERE id = $2
         RETURNING id, task_id, user_id, content, created_at, updated_at`,
        [content, id]
      );

      const updatedComment = result.rows[0];

      // Log comment update (Activity Tracker)
      logActivity('info', 'Task comment updated', {
        userId: req.user.id,
        action: 'TASK_COMMENT_UPDATED',
        details: { commentId: id, taskId: comment.task_id }
      });

      return {
        id: updatedComment.id,
        taskId: updatedComment.task_id,
        userId: updatedComment.user_id,
        content: updatedComment.content,
        createdAt: updatedComment.created_at,
        updatedAt: updatedComment.updated_at
      };
    },

    // Delete task comment
    deleteTaskComment: async (_, { id }, { req }) => {
      if (!req.user) {
        throw new AuthenticationError('Authentication required');
      }

      // Get comment with ownership check
      const commentResult = await query(
        'SELECT id, user_id FROM task_comments WHERE id = $1',
        [id]
      );

      if (commentResult.rows.length === 0) {
        throw new UserInputError('Comment not found');
      }

      const comment = commentResult.rows[0];

      // Only allow comment owner or admin to delete
      if (comment.user_id !== req.user.id && req.user.role !== 'ADMIN') {
        throw new ForbiddenError('You can only delete your own comments');
      }

      // Delete comment
      await query('DELETE FROM task_comments WHERE id = $1', [id]);

      // Log comment deletion (Activity Tracker)
      logActivity('info', 'Task comment deleted', {
        userId: req.user.id,
        action: 'TASK_COMMENT_DELETED',
        details: { commentId: id }
      });

      return true;
    }
  },

  Subscription: {
    // Real-time task status updates filtered by workspace
    taskStatusUpdated: {
      subscribe: async (_, { workspaceId }, { req }) => {
        if (!req.user) {
          throw new AuthenticationError('Authentication required');
        }

        // Check if user is a member of the workspace
        try {
          await checkWorkspaceRole(workspaceId, req.user.id, 'VIEWER');
        } catch (error) {
          throw new ForbiddenError('You must be a workspace member to subscribe to task updates');
        }

        // Return filtered subscription
        return pubsub.asyncIterator([SUBSCRIPTION_EVENTS.TASK_STATUS_UPDATED]);
      },
      resolve: async (payload, { workspaceId }, { req }) => {
        // Filter: only send updates for the specific workspace
        // Convert both to numbers for reliable comparison
        const payloadWorkspaceId = Number(payload.taskStatusUpdated.workspaceId);
        const requestedWorkspaceId = Number(workspaceId);
        
        if (payloadWorkspaceId !== requestedWorkspaceId) {
          return null;
        }

        // Double-check user still has access (in case permissions changed)
        try {
          await checkWorkspaceRole(workspaceId, req.user.id, 'VIEWER');
        } catch (error) {
          return null; // User no longer has access
        }

        return payload.taskStatusUpdated;
      }
    }
  },

  // Nested resolvers
  Task: {
    assignees: async (parent) => {
      const result = await query(
        `SELECT u.id, u.email, u.first_name, u.last_name, u.role, u.status, u.created_at, u.updated_at
         FROM users u
         INNER JOIN task_assignments ta ON u.id = ta.user_id
         WHERE ta.task_id = $1
         ORDER BY ta.assigned_at ASC`,
        [parent.id]
      );

      return result.rows.map(u => ({
        id: u.id,
        email: u.email,
        firstName: u.first_name,
        lastName: u.last_name,
        role: u.role,
        status: u.status,
        createdAt: u.created_at,
        updatedAt: u.updated_at
      }));
    },

    reporter: async (parent) => {
      const result = await query(
        'SELECT id, email, first_name, last_name, role, status, created_at, updated_at FROM users WHERE id = $1',
        [parent.reporterId || parent.reporter_id]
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

    comments: async (parent) => {
      const result = await query(
        'SELECT id, task_id, user_id, content, created_at, updated_at FROM task_comments WHERE task_id = $1 ORDER BY created_at ASC',
        [parent.id]
      );

      return result.rows.map(c => ({
        id: c.id,
        taskId: c.task_id,
        userId: c.user_id,
        content: c.content,
        createdAt: c.created_at,
        updatedAt: c.updated_at
      }));
    },

    attachments: async (parent) => {
      const result = await query(
        'SELECT id, task_id, user_id, filename, file_url, file_size, mime_type, created_at FROM task_attachments WHERE task_id = $1 ORDER BY created_at ASC',
        [parent.id]
      );

      return result.rows.map(a => ({
        id: a.id,
        taskId: a.task_id,
        userId: a.user_id,
        filename: a.filename,
        fileUrl: a.file_url,
        fileSize: a.file_size,
        mimeType: a.mime_type,
        createdAt: a.created_at
      }));
    }
  },

  TaskComment: {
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
  },

  TaskAttachment: {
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

export { getWorkspaceIdFromTask, getProjectIdFromTask };
