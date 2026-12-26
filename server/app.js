import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import './database/db.js';
import securityRoutes from './routes/security.js';
import securityQuestionRoutes from './routes/securityQuestions.js';
import memoriesRoutes from './routes/memories.js';

const app = express();
const port = Number(process.env.PORT) || 3001;
const allowedOrigins = (process.env.CLIENT_ORIGIN || 'http://localhost:5173,http://127.0.0.1:5173')
  .split(',')
  .map((origin) => origin.trim());

app.disable('x-powered-by');
app.use(helmet({
  crossOriginResourcePolicy: { policy: 'same-site' },
  contentSecurityPolicy: false,
}));
app.use(cors({ origin: allowedOrigins, methods: ['GET', 'POST'] }));
app.use(express.json({ limit: '1mb', strict: true }));
app.use((_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.setHeader('Pragma', 'no-cache');
  next();
});

const writeLimiter = rateLimit({
  windowMs: 60_000,
  limit: 60,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
});

app.get('/api/health', (_req, res) => res.json({ ok: true }));
app.use('/api/security', writeLimiter, securityRoutes);
app.use('/api/security-questions', writeLimiter, securityQuestionRoutes);
app.use('/api/memories', memoriesRoutes);

app.use((error, _req, res, _next) => {
  if (error instanceof SyntaxError && 'body' in error) {
    return res.status(400).json({ error: 'Invalid JSON.' });
  }

  // Keep internal details out of API responses and avoid logging sensitive payloads.
  console.error('Server request failed:', error.message);
  return res.status(500).json({ error: 'Something went wrong. Please try again.' });
});

app.listen(port, '127.0.0.1', () => {
  console.log(`NOTEit! is listening on http://localhost:${port}`);
});

export default app;
