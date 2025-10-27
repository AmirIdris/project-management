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

  # Project types
  type Project {
    id: ID!
    name: String!
    description: String
    ownerId: ID!
    owner: User!
    members: [ProjectMember!]!
    boards: [Board!]!
    createdAt: Date!
    updatedAt: Date
  }

  type ProjectMember {
    id: ID!
    projectId: ID!
    userId: ID!
    user: User!
    role: String!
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
    assigneeId: ID
    assignee: User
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

  input CreateProjectInput {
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
    role: String!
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
    assigneeId: ID
    priority: TaskPriority!
    dueDate: Date
    position: Int!
  }

  input UpdateTaskInput {
    id: ID!
    title: String
    description: String
    assigneeId: ID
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

  # Queries
  type Query {
    # User queries
    me: User!
    user(id: ID!): User
    users: [User!]!
    userDevices: [UserDevice!]!
    
    # Project queries
    project(id: ID!): Project
    projects: [Project!]!
    projectsByUser(userId: ID!): [Project!]!
    
    # Board queries
    board(id: ID!): Board
    boardsByProject(projectId: ID!): [Board!]!
    
    # Task queries
    task(id: ID!): Task
    tasksByColumn(columnId: ID!): [Task!]!
    tasksByAssignee(assigneeId: ID!): [Task!]!
    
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
    
    # Project mutations
    createProject(input: CreateProjectInput!): Project!
    updateProject(input: UpdateProjectInput!): Project!
    deleteProject(id: ID!): Boolean!
    addProjectMember(input: AddProjectMemberInput!): ProjectMember!
    removeProjectMember(projectId: ID!, userId: ID!): Boolean!
    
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
  }

  # Subscriptions
  type Subscription {
    taskCreated(columnId: ID!): Task!
    taskUpdated(taskId: ID!): Task!
    taskDeleted(taskId: ID!): ID!
    taskCommentAdded(taskId: ID!): TaskComment!
  }
`;

export default typeDefs;