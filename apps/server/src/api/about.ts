/** GET /about/sources: the library's sources and their credits, for the About page (Indian Kanoon's terms, 0041). */
import express from 'express';
import { SourceCredits } from '@nyaai/shared';
import { sourceCredits } from '../services/about/index.ts';

export function aboutRouter() {
  const r = express.Router();
  r.get('/about/sources', async (req, res) => {
    res.json(SourceCredits.parse(await req.db!(sourceCredits)));
  });
  return r;
}
