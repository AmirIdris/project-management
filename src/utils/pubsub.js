import { PubSub } from 'graphql-subscriptions';
import { query } from '../config/database.js';
import { logger, logSystemEvent } from './logger.js';

// Create PubSub instance
const pubsub = new PubSub();

// Subscription event types
export const SUBSCRIPTION_EVENTS = {
  TASK_STATUS_UPDATED: 'TASK_STATUS_UPDATED'
};

// Helper function to get workspace members for filtering
export const getWorkspaceMembers = async (workspaceId) => {
  try {
    const result = await query(
      'SELECT user_id FROM workspace_members WHERE workspace_id = $1',
      [workspaceId]
    );
    return result.rows.map(row => row.user_id);
  } catch (error) {
    logSystemEvent('error', 'Error fetching workspace members for subscription', {
      action: 'SUBSCRIPTION_ERROR',
      details: { workspaceId, error: error.message }
    });
    return [];
  }
};

// Helper function to get workspace ID from task
export const getWorkspaceIdFromTaskId = async (taskId) => {
  try {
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
  } catch (error) {
    logSystemEvent('error', 'Error fetching workspace ID for task', {
      action: 'TASK_WORKSPACE_ID_ERROR',
      details: { taskId, error: error.message }
    });
    return null;
  }
};

// Publish task status update
export const publishTaskStatusUpdate = async (task) => {
  try {
    // Get workspace ID for this task
    const workspaceId = await getWorkspaceIdFromTaskId(task.id);
    
    if (!workspaceId) {
      logSystemEvent('warn', 'Could not determine workspace for task status update', {
        action: 'TASK_STATUS_UPDATE_WARNING',
        details: { taskId: task.id }
      });
      return;
    }

    // Publish the event with workspace context
    await pubsub.publish(SUBSCRIPTION_EVENTS.TASK_STATUS_UPDATED, {
      taskStatusUpdated: {
        ...task,
        workspaceId
      }
    });

    logger.debug('Task status update published', {
      taskId: task.id,
      workspaceId,
      status: task.status
    });
  } catch (error) {
    logSystemEvent('error', 'Error publishing task status update', {
      action: 'TASK_STATUS_PUBLISH_ERROR',
      details: { taskId: task.id, error: error.message }
    });
  }
};

export default pubsub;
export { pubsub };
