/** /api/kb: help articles. Reading: every signed-in user (role-filtered). Writing: ADMIN. */
const express = require('express');
const kb = require('../services/knowledgeBaseService');

module.exports = function knowledgeBaseRoutes({ requireRole, logAction }) {
  const router = express.Router();
  const admin = requireRole(['ADMIN']);
  const run = (fn, status = 200) => async (req, res) => {
    try { res.status(status).json(await fn(req)); } catch (e) {
      if (e instanceof kb.KbError) return res.status(e.statusCode).json({ error: e.message, code: e.code });
      console.error('Knowledge base error:', e); return res.status(500).json({ error: 'Internal server error' });
    }
  };
  const audit = (req, action, slug) => Promise.resolve(logAction(req.user.userId, action, 'KB_ARTICLE', slug, null, req)).catch(() => {});
  router.get('/', run(async (req) => ({ categories: kb.CATEGORIES, articles: await kb.list(req.user.role) })));
  router.get('/search', run(async (req) => ({ results: await kb.search(req.query.q, { role: req.user.role, take: 20 }) })));
  router.get('/bundle', run((req) => kb.bundle(req.user.role)));
  router.post('/', admin, run(async (req) => { const a = await kb.create(req.body, req.user.userId); await audit(req, 'KB_ARTICLE_CREATED', a.slug); return a; }, 201));
  router.get('/:slug', run((req) => kb.get(req.params.slug, req.user.role)));
  router.put('/:slug', admin, run(async (req) => { const a = await kb.update(req.params.slug, req.body, req.user.userId); await audit(req, 'KB_ARTICLE_UPDATED', a.slug); return a; }));
  router.delete('/:slug', admin, run(async (req) => { const r = await kb.remove(req.params.slug, req.user.userId); await audit(req, 'KB_ARTICLE_REMOVED', r.slug); return r; }));
  router.post('/:slug/restore', admin, run((req) => kb.restore(req.params.slug)));
  router.post('/:slug/feedback', run((req) => kb.feedback(req.params.slug, req.body?.helpful, req.user.role)));
  return router;
};
