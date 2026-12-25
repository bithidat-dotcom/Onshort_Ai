import 'dotenv/config';
import express from 'express';
import { mountSharedApiRoutes } from '../server/geminiRoutes';

const app = express();
app.disable('x-powered-by');

mountSharedApiRoutes(app, {
  runtime: 'vercel-serverless',
  vaultSupported: false,
});

// Inform callers clearly when hitting /api/library/upload directly on serverless Vercel
app.get('/api/library', (_req, res) => {
  res.json({
    videos: [],
    vaultSupported: false,
    note: 'Static Vercel deployment uses Firebase Firestore/Storage or a persistent VITE_API_BASE_URL vault server.',
  });
});

app.post('/api/library/upload', (_req, res) => {
  res.status(501).json({
    error:
      'Vercel serverless cannot run long-lived ffmpeg vault processing directly. Connect Firebase Storage or set VITE_API_BASE_URL to your Onshort Node server.',
    code: 'SERVERLESS_VAULT_UNAVAILABLE',
  });
});

export default app;
