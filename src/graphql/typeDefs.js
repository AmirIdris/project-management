import { gql } from 'apollo-server-express';

const typeDefs = gql`
  # Custom scalar types
  scalar Date

  # Enums
  enum UserRole {
    USER
    ADMIN
  }

  enum UserStatus {
    ACTIVE
    BANNED
  }

  enum WorkspaceRole {
    OWNER
    MEMBER
    VIEWER
  }

  enum ProjectRole {
    PROJECT_LEAD
    CONTRIBUTOR
    PROJECT_VIEWER
  }

  enum TaskStatus {
    TODO
    IN_PROGRESS
    REVIEW
    DONE
  }

  enum TaskPriority {
    LOW
    MEDIUM
    HIGH
    URGENT
  }

  enum NotificationStatus {
    DELIVERED
    SEEN
  }

  enum LogCategory {
    AUTHENTICATION
    AUTHORIZATION
    USER_MANAGEMENT
    PROJECT_MANAGEMENT
    TASK_MANAGEMENT
    SECURITY
    SYSTEM
  }

  # User types
  type User {
    id: ID!
    email: String!
    firstName: String!
    lastName: String!
    role: UserRole!
    status: UserStatus!
    createdAt: Date!
    updatedAt: Date
  }

  type UserDevice {
    id: ID!
    userId: ID!
    ipAddress: String!
    userAgent: String!
    loginTime: Date!
    isRevoked: Boolean!
  }

  # Authentication types
  type AuthPayload {
    user: User!
    accessToken: String!
  }

  # Workspace types
  type Workspace {
    id: ID!
    name: String!
    description: String
    members: [WorkspaceMember!]!
    projects: [Project!]!
    createdAt: Date!
    updatedAt: Date
  }

  type WorkspaceMember {
    id: ID!
    workspaceId: ID!
    userId: ID!
    user: User!
    role: WorkspaceRole!
    joinedAt: Date!
  }

  # Project types
  type Project {
    id: ID!
    name: String!
    description: String
    workspaceId: ID!
    workspace: Workspace
    ownerId: ID!
    owner: User!
    members: [ProjectMembership!]!
    boards: [Board!]!
    createdAt: Date!
    updatedAt: Date
  }

  type ProjectMembership {
    id: ID!
    projectId: ID!
    userId: ID!
    user: User!
    role: ProjectRole!
    joinedAt: Date!
  }

  # Board types
  type Board {
    id: ID!
    projectId: ID!
    name: String!
    description: String
    columns: [BoardColumn!]!
    createdAt: Date!
    updatedAt: Date
  }

  type BoardColumn {
    id: ID!
    boardId: ID!
    name: String!
    position: Int!
    tasks: [Task!]!
    createdAt: Date!
    updatedAt: Date
  }

  # Task types
  type Task {
    id: ID!
    columnId: ID!
    title: String!
    description: String
    assignees: [User!]!
    reporterId: ID!
    reporter: User!
    priority: TaskPriority!
    status: TaskStatus!
    dueDate: Date
    position: Int!
    comments: [TaskComment!]!
    attachments: [TaskAttachment!]!
    createdAt: Date!
    updatedAt: Date
  }

  type TaskComment {
    id: ID!
    taskId: ID!
    userId: ID!
    user: User!
    content: String!
    createdAt: Date!
    updatedAt: Date
  }

  type TaskAttachment {
    id: ID!
    taskId: ID!
    userId: ID!
    user: User!
    filename: String!
    fileUrl: String!
    fileSize: Int!
    mimeType: String!
    createdAt: Date!
  }

  # Notification type
  type Notification {
    id: ID!
    title: String!
    body: String!
    recipientId: ID!
    recipient: User!
    status: NotificationStatus!
    relatedEntityId: ID
    createdAt: Date!
  }

  # Log type
  type Log {
    id: ID!
    category: LogCategory!
    level: String!
    message: String!
    meta: String
    timestamp: Date!
  }

  # Input types
  input RegisterInput {
    email: String!
    password: String!
    firstName: String!
    lastName: String!
  }

  input ForgotPasswordInput {
    email: String!
  }

  input UpdatePasswordInput {
    currentPassword: String!
    newPassword: String!
  }

  input AdminResetPasswordInput {
    userId: ID!
    newPassword: String!
  }

  input CreateWorkspaceInput {
    name: String!
    description: String
  }

  input UpdateWorkspaceInput {
    id: ID!
    name: String
    description: String
  }

  input AddWorkspaceMemberInput {
    workspaceId: ID!
    userId: ID!
    role: WorkspaceRole!
  }

  input UpdateWorkspaceMemberRoleInput {
    workspaceId: ID!
    userId: ID!
    role: WorkspaceRole!
  }

  input CreateProjectInput {
    workspaceId: ID!
    name: String!
    description: String
  }

  input UpdateProjectInput {
    id: ID!
    name: String
    description: String
  }

  input AddProjectMemberInput {
    projectId: ID!
    userId: ID!
    role: ProjectRole!
  }

  input UpdateProjectMemberRoleInput {
    projectId: ID!
    userId: ID!
    role: ProjectRole!
  }

  input CreateBoardInput {
    projectId: ID!
    name: String!
    description: String
  }

  input CreateBoardColumnInput {
    boardId: ID!
    name: String!
    position: Int!
  }

  input CreateTaskInput {
    columnId: ID!
    title: String!
    description: String
    assigneeIds: [ID!]
    priority: TaskPriority!
    dueDate: Date
    position: Int!
  }

  input UpdateTaskInput {
    id: ID!
    title: String
    description: String
    assigneeIds: [ID!]
    priority: TaskPriority
    status: TaskStatus
    dueDate: Date
    position: Int
    columnId: ID
  }

  input CreateTaskCommentInput {
    taskId: ID!
    content: String!
  }

  input MarkNotificationAsSeenInput {
    notificationId: ID!
  }

  # Queries
  type Query {
    # User queries
    me: User!
    user(id: ID!): User
    users: [User!]!
    userDevices: [UserDevice!]!
    
    # Workspace queries
    workspace(id: ID!): Workspace
    workspaces: [Workspace!]!
    getAllWorkspaces: [Workspace!]!
    
    # Project queries
    project(id: ID!): Project
    projects: [Project!]!
    projectsByWorkspace(workspaceId: ID!): [Project!]!
    
    # Board queries
    board(id: ID!): Board
    boardsByProject(projectId: ID!): [Board!]!
    
    # Task queries
    task(id: ID!): Task
    tasksByColumn(columnId: ID!): [Task!]!
    tasksByAssignee(assigneeId: ID!): [Task!]!
    
    # Notification queries
    notifications: [Notification!]!
    
    # Log queries (admin only)
    logs(category: LogCategory, level: String, limit: Int): [Log!]!
  }

  # Mutations
  type Mutation {
    # Auth mutations
    register(input: RegisterInput!): User!
    forgotPassword(input: ForgotPasswordInput!): Boolean!
    updatePassword(input: UpdatePasswordInput!): Boolean!
    
    # Admin mutations
    banUser(userId: ID!): User!
    unbanUser(userId: ID!): User!
    adminResetPassword(input: AdminResetPasswordInput!): Boolean!
    
    # Workspace mutations
    createWorkspace(input: CreateWorkspaceInput!): Workspace!
    updateWorkspace(input: UpdateWorkspaceInput!): Workspace!
    addWorkspaceMember(input: AddWorkspaceMemberInput!): WorkspaceMember!
    removeWorkspaceMember(workspaceId: ID!, userId: ID!): Boolean!
    updateWorkspaceMemberRole(input: UpdateWorkspaceMemberRoleInput!): WorkspaceMember!
    
    # Project mutations
    createProject(input: CreateProjectInput!): Project!
    updateProject(input: UpdateProjectInput!): Project!
    deleteProject(id: ID!): Boolean!
    addProjectMember(input: AddProjectMemberInput!): ProjectMembership!
    removeProjectMember(projectId: ID!, userId: ID!): Boolean!
    updateProjectMemberRole(input: UpdateProjectMemberRoleInput!): ProjectMembership!
    
    # Board mutations
    createBoard(input: CreateBoardInput!): Board!
    updateBoard(id: ID!, name: String!, description: String): Board!
    deleteBoard(id: ID!): Boolean!
    
    # Column mutations
    createBoardColumn(input: CreateBoardColumnInput!): BoardColumn!
    updateBoardColumn(id: ID!, name: String, position: Int): BoardColumn!
    deleteBoardColumn(id: ID!): Boolean!
    
    # Task mutations
    createTask(input: CreateTaskInput!): Task!
    updateTask(input: UpdateTaskInput!): Task!
    deleteTask(id: ID!): Boolean!
    
    # Comment mutations
    createTaskComment(input: CreateTaskCommentInput!): TaskComment!
    updateTaskComment(id: ID!, content: String!): TaskComment!
    deleteTaskComment(id: ID!): Boolean!
    
    # Notification mutations
    markNotificationAsSeen(input: MarkNotificationAsSeenInput!): Boolean!
  }

  # Subscriptions
  type Subscription {
    taskStatusUpdated(workspaceId: ID!): Task!
    taskCreated(columnId: ID!): Task!
    taskUpdated(taskId: ID!): Task!
    taskDeleted(taskId: ID!): ID!
    taskCommentAdded(taskId: ID!): TaskComment!
  }
`;

export default typeDefs;