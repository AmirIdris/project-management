# Collaborative Project Management Platform

A Trello-like task tracker with JWT authentication and authorization system.

## Technologies Used

- **Runtime**: Bun
- **Framework**: Express.js
- **Database**: PostgreSQL (raw SQL)
- **API**: GraphQL (Apollo Server) + REST endpoints for authentication
- **Authentication**: JWT with separate Access and Refresh Tokens
- **Logging**: Dual-logging (File + Database)

## Features

### Authentication & User Management
- User registration (GraphQL)
- Login/Logout (REST)
- Refresh Token (REST)
- Forgot Password (GraphQL)
- Update Password (GraphQL)

### Admin Features
- User Ban/Unban
- Admin Reset Password

### Project Management
- Create/Update/Delete Projects
- Add/Remove Project Members
- Create/Update/Delete Boards
- Create/Update/Delete Board Columns
- Create/Update/Delete Tasks
- Task Comments and Attachments

### Real-time Updates
- GraphQL Subscriptions for task changes

## Getting Started

### Prerequisites
- Bun runtime
- PostgreSQL database

### Installation

1. Clone the repository
```bash
git clone <repository-url>
cd assessment-project
```

2. Install dependencies
```bash
bun install
```

3. Set up environment variables
```bash
cp .env.example .env
# Edit .env with your configuration
```

4. Set up the database
```bash
# Option 1: Using Docker
docker-compose up -d

# Option 2: Using existing PostgreSQL instance
# Update .env with your database credentials
```

5. Run database migrations
```bash
bun run src/config/setup-db.js
```

6. Start the server
```bash
bun run dev
```

The server will be running at http://localhost:4000 with GraphQL endpoint at http://localhost:4000/graphql

## API Documentation

### REST Endpoints

- **POST /api/auth/login** - Login user
- **POST /api/auth/logout** - Logout user
- **POST /api/auth/refresh** - Refresh access token

### GraphQL API

Access the GraphQL Playground at http://localhost:4000/graphql for interactive API documentation.

## Project Structure