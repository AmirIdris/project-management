import express from 'express';
import { login, logout, refreshToken } from '../controllers/auth.controller.js';

const router = express.Router();

// POST /api/auth/login - Login user
router.post('/login', login);

// POST /api/auth/logout - Logout user
router.post('/logout', logout);

// POST /api/auth/refresh - Refresh access token
router.post('/refresh', refreshToken);

export const authRoutes = router;