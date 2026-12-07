import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import healthHandler from './api/health.js';
import enHandler from './api/en/[word].js';
import viHandler from './api/vi/[word].js';
import aiHandler from './api/ai.js';
import translateHandler from './api/translate.js';
import { registerAccountAndAdminRoutes } from './server/adminRoutes.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '256kb' }));

  // Mount Vercel-compatible /api handlers onto Express
  app.all('/api/health', (req, res) => healthHandler(req, res));
  app.all('/api/en/:word', (req, res) => {
    const adaptedReq = Object.assign(Object.create(req), {
      query: { ...req.query, word: req.params.word },
    });
    return enHandler(adaptedReq, res);
  });
  app.all('/api/vi/:word', (req, res) => {
    const adaptedReq = Object.assign(Object.create(req), {
      query: { ...req.query, word: req.params.word },
    });
    return viHandler(adaptedReq, res);
  });
  app.all('/api/ai', (req, res) => aiHandler(req, res));
  app.all('/api/translate', (req, res) => translateHandler(req, res));
  registerAccountAndAdminRoutes(app);

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Tra Tu server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
