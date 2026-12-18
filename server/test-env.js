/**
 * Test bootstrap (M4.2.1): tests never carry a real JWT secret in source. Require this file FIRST in any test that loads
 * `./index` or signs tokens; it generates a random per-process secret unless the runner/CI already provided one.
 */
if (!process.env.JWT_SECRET) process.env.JWT_SECRET = require('crypto').randomBytes(32).toString('hex');
