import { Router } from 'express';
import db from '../database/db.js';
import { validateSecuritySetup } from '../middleware/validation.js';

const router = Router();

const readSecurity = db.prepare(`
  SELECT password_salt, password_verifier, kdf_iterations, created_at
  FROM app_security
  WHERE id = 1
`);

const createSecurity = db.prepare(`
  INSERT INTO app_security (id, password_salt, password_verifier, kdf_iterations)
  VALUES (1, ?, ?, ?)
`);

router.get('/status', (_req, res) => {
  const security = readSecurity.get();

  if (!security) {
    return res.json({ initialized: false });
  }

  return res.json({
    initialized: true,
    passwordSalt: security.password_salt,
    passwordVerifier: security.password_verifier,
    kdfIterations: security.kdf_iterations,
    createdAt: security.created_at,
  });
});

router.post('/setup', validateSecuritySetup, (req, res) => {
  if (readSecurity.get()) {
    return res.status(409).json({ error: 'NOTEit! has already been set up.' });
  }

  const { passwordSalt, passwordVerifier, kdfIterations } = req.body;

  try {
    createSecurity.run(passwordSalt, passwordVerifier, kdfIterations);
    return res.status(201).json({ initialized: true });
  } catch (error) {
    if (error.code === 'SQLITE_CONSTRAINT_PRIMARYKEY') {
      return res.status(409).json({ error: 'NOTEit! has already been set up.' });
    }
    throw error;
  }
});

export default router;

