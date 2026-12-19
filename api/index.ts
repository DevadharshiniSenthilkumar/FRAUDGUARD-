import type { Request, Response } from 'express';
import { createApiApp } from '../server/apiApp.ts';

let cachedApp: ReturnType<typeof createApiApp> | null = null;

function getApp() {
  if (!cachedApp) {
    cachedApp = createApiApp();
  }
  return cachedApp;
}

export default function handler(req: Request, res: Response) {
  try {
    const app = getApp();
    return app(req, res);
  } catch (err) {
    console.error('FRAUDGUARD serverless initialization error:', err);
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Backend failed to initialize on serverless runtime.',
    });
  }
}
