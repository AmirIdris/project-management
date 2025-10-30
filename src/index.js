import express from 'express';
import { ApolloServer } from 'apollo-server-express';
import { createServer } from 'http';
import { WebSocketServer } from 'ws';
import { useServer } from 'graphql-ws/lib/use/ws';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import morgan from 'morgan';
import { config } from 'dotenv';
import { AuthenticationError } from 'apollo-server-express';
import jwt from 'jsonwebtoken';

// Import GraphQL schema and resolvers
import typeDefs from './graphql/typeDefs.js';
import resolvers from './graphql/resolvers/index.js';

// Import routes
import { authRoutes } from './routes/auth.routes.js';

// Import database connection
import { dbConnect, query } from './config/database.js';

// Import logger
import { logger, logSystemEvent } from './utils/logger.js';
// Load environment variables
config();

const app = express();
const httpServer = createServer(app);

// Middleware
app.use(cors());
app.use(helmet());

// Restore the JSON middleware for REST API routes
app.use('/api', express.json());
app.use('/api', express.urlencoded({ extended: true }));

app.use(cookieParser());
app.use(morgan('combined', { stream: { write: message => logger.info(message.trim()) } }));

// Routes
app.use('/api/auth', authRoutes);

// Import the authenticate middleware
import { authenticate } from './middleware/auth.middleware.js';

// Apollo Server setup
const apolloServer = new ApolloServer({
  typeDefs,
  resolvers,
  formatError: (err) => {
    // Sanitize and audit critical errors
    logSystemEvent('error', 'UNHANDLED_ERROR', {
      action: 'UNHANDLED_ERROR',
      details: { message: err.message, path: err.path, locations: err.locations }
    });
    return err;
  },
  context: async ({ req, res }) => {
    // Define public operations that don't require authentication
    const publicOperations = [
      { type: 'mutation', name: 'register' },
      { type: 'mutation', name: 'forgotPassword' }
    ];

    // Parse the GraphQL operation
    const operation = req.body?.query?.split('\n')
      .find(line => line.trim().startsWith('mutation') || line.trim().startsWith('query'));
    
    // Check if this is a public operation
    if (operation) {
      const isPublicOperation = publicOperations.some(({ type, name }) => 
        operation.toLowerCase().includes(type) && operation.includes(name)
      );
      
      if (isPublicOperation) {
        return { req, res };
      }
    }

    // For all other operations, require authentication
    return new Promise((resolve, reject) => {
      authenticate(req, res, (err) => {
        if (err) {
          reject(new AuthenticationError('Authentication required'));
        }
        resolve({ req, res });
      });
    });
  }
});

// WebSocket server for subscriptions
const wsServer = new WebSocketServer({
  server: httpServer,
  path: '/graphql'
});

// Start server
async function startServer() {
  try {
    // Connect to database
    await dbConnect();
    logger.info('Connected to database');

    // Start Apollo Server
    await apolloServer.start();
    apolloServer.applyMiddleware({ app, path: '/graphql' });

    // Set up WebSocket server with authentication context
    useServer(
      {
        schema: apolloServer.schema,
        context: async (ctx, msg, args) => {
          // For subscriptions, we need to authenticate the user
          if (ctx.connectionParams && ctx.connectionParams.authorization) {
            try {
              const token = ctx.connectionParams.authorization.replace('Bearer ', '');
              const decoded = jwt.verify(token, process.env.ACCESS_TOKEN_SECRET);
              
              // Get user from database
              const userResult = await query(
                'SELECT * FROM users WHERE id = $1',
                [decoded.userId]
              );

              if (userResult.rows.length > 0) {
                const user = userResult.rows[0];
                
                // Check if user is banned
                if (user.status === 'BANNED') {
                  throw new Error('Account banned');
                }

                return {
                  req: {
                    user: {
                      id: user.id,
                      email: user.email,
                      role: user.role,
                      status: user.status
                    }
                  }
                };
              }
            } catch (error) {
              logSystemEvent('warn', 'WebSocket authentication failed', {
                action: 'WEBSOCKET_AUTH_ERROR',
                details: { error: error.message }
              });
              throw new Error('Authentication failed');
            }
          }
          
          throw new Error('Authentication required for subscriptions');
        }
      },
      wsServer
    );

    const PORT = process.env.PORT || 4000;
    httpServer.listen(PORT, () => {
      logger.info(`🚀 Server running at http://localhost:${PORT}`);
      logger.info(`🚀 GraphQL endpoint at http://localhost:${PORT}${apolloServer.graphqlPath}`);
    });
  } catch (error) {
    logSystemEvent('error', 'Failed to connect to database', {
      action: 'DATABASE_CONNECTION_ERROR',
      details: { error: error.message, stack: error.stack }
    });
    // logger.error('Failed to start server:', error);
    process.exit(1);
  }
}

// Global Express error handler (last middleware)
app.use((err, req, res, next) => {
  logSystemEvent('error', 'Express unhandled error', {
    action: 'UNHANDLED_ERROR',
    details: { message: err?.message, stack: err?.stack, path: req?.path },
    userId: req?.user?.id,
    ipAddress: req?.ip
  });
  res.status(500).json({ message: 'Internal server error' });
});

startServer();