import pg from 'pg';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { logger } from '../utils/logger.js';

const { Pool } = pg;

// Get the directory name of the current module
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const pool = new Pool({
  host: process.env.POSTGRES_HOST,
  port: process.env.POSTGRES_PORT,
  user: process.env.POSTGRES_USER,
  password: process.env.POSTGRES_PASSWORD,
  database: process.env.POSTGRES_DB,
  ssl: process.env.NODE_ENV === 'production'
});

export const dbConnect = async () => {
  try {
    const client = await pool.connect();
    
    // Read and execute the schema.sql file
    const schemaPath = path.join(__dirname, 'schema.sql');
    const schema = fs.readFileSync(schemaPath, 'utf8');
    
    // Split schema into individual statements and execute them separately
    const statements = schema
      .split(';')
      .filter(stmt => stmt.trim().length > 0);
    
    for (const statement of statements) {
      try {
        await client.query(statement + ';');
      } catch (err) {
        // Ignore errors about relations already existing
        if (!err.message.includes('already exists')) {
          throw err;
        }
      }
    }
    
    client.release();
    return true;
  } catch (error) {
    console.error('Database connection error:', error.message);
    // Use console.error instead of logger to avoid circular dependency
    console.error('Database connection error', { error: error.message });
    throw error;
  }
};

export const query = async (text, params) => {
  try {
    return await pool.query(text, params);
  } catch (error) {
    console.error('Query error', error);
    throw error;
  }
};