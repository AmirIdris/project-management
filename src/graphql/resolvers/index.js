import { GraphQLScalarType } from 'graphql';
import { Kind } from 'graphql/language';
import { userResolvers } from './user.resolver.js';
import { workspaceResolvers } from './workspace.resolver.js';
import { projectResolvers } from './project.resolver.js';
import { boardResolvers } from './board.resolver.js';
import { taskResolvers } from './task.resolver.js';
import { notificationResolvers } from './notification.resolver.js';

// Custom Date scalar
const dateScalar = new GraphQLScalarType({
  name: 'Date',
  description: 'Date custom scalar type',
  serialize(value) {
    return value instanceof Date ? value.toISOString() : value;
  },
  parseValue(value) {
    return new Date(value);
  },
  parseLiteral(ast) {
    if (ast.kind === Kind.STRING) {
      return new Date(ast.value);
    }
    return null;
  },
});

// Combine all resolvers
const resolvers = {
  Date: dateScalar,
  Query: {
    ...userResolvers.Query,
    ...workspaceResolvers.Query,
    ...projectResolvers.Query,
    ...boardResolvers.Query,
    ...taskResolvers.Query,
    ...notificationResolvers.Query,
  },
  Mutation: {
    ...userResolvers.Mutation,
    ...workspaceResolvers.Mutation,
    ...projectResolvers.Mutation,
    ...boardResolvers.Mutation,
    ...taskResolvers.Mutation,
    ...notificationResolvers.Mutation,
  },
  Subscription: {
    ...taskResolvers.Subscription,
  },
  // Include nested resolvers only (not Query/Mutation)
  ...(workspaceResolvers.Workspace && { Workspace: workspaceResolvers.Workspace }),
  ...(workspaceResolvers.WorkspaceMember && { WorkspaceMember: workspaceResolvers.WorkspaceMember }),
  ...(projectResolvers.Project && { Project: projectResolvers.Project }),
  ...(projectResolvers.ProjectMembership && { ProjectMembership: projectResolvers.ProjectMembership }),
  ...(boardResolvers.Board && { Board: boardResolvers.Board }),
  ...(boardResolvers.BoardColumn && { BoardColumn: boardResolvers.BoardColumn }),
  ...(taskResolvers.Task && { Task: taskResolvers.Task }),
  ...(taskResolvers.TaskComment && { TaskComment: taskResolvers.TaskComment }),
  ...(taskResolvers.TaskAttachment && { TaskAttachment: taskResolvers.TaskAttachment }),
  ...(notificationResolvers.Notification && { Notification: notificationResolvers.Notification }),
};

export default resolvers;