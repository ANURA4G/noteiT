import { pbkdf2Sync, randomBytes, timingSafeEqual } from 'node:crypto';
import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import db from '../database/db.js';
import { validateQuestionAnswer, validateQuestionSetup } from '../middleware/validation.js';

const router = Router();
const ANSWER_ITERATIONS = 310_000;
const ANSWER_BYTES = 32;

const readMainSecurity = db.prepare('SELECT id FROM app_security WHERE id = 1');
const countQuestions = db.prepare('SELECT COUNT(*) AS count FROM security_questions');
const insertQuestion = db.prepare(`
  INSERT INTO security_questions (question_order, question_text, answer_salt, answer_verifier)
  VALUES (?, ?, ?, ?)
`);
const listQuestions = db.prepare(`
  SELECT id, question_order AS questionOrder, question_text AS questionText
  FROM security_questions
  ORDER BY question_order
`);
const readQuestionVerifier = db.prepare(`
  SELECT answer_salt AS answerSalt, answer_verifier AS answerVerifier
  FROM security_questions
  WHERE id = ?
`);

function normalizeAnswer(answer) {
  return answer.trim().replace(/\s+/g, ' ').toLocaleLowerCase();
}

function createAnswerVerifier(answer, salt) {
  return pbkdf2Sync(normalizeAnswer(answer), salt, ANSWER_ITERATIONS, ANSWER_BYTES, 'sha256');
}

const saveQuestions = db.transaction((questions) => {
  if (countQuestions.get().count !== 0) {
    const error = new Error('Private questions have already been configured.');
    error.code = 'QUESTIONS_ALREADY_CONFIGURED';
    throw error;
  }

  for (const entry of questions) {
    const salt = randomBytes(16);
    const verifier = createAnswerVerifier(entry.answer, salt);
    insertQuestion.run(
      entry.questionOrder,
      entry.questionText.trim(),
      salt.toString('base64'),
      verifier.toString('base64'),
    );
  }
});

const verifyLimiter = rateLimit({
  windowMs: 60_000,
  limit: 10,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: (_req, res) => res.status(429).json({
    error: 'That does not feel right. Take a moment and try again.',
  }),
});

router.get('/status', (_req, res) => {
  res.json({ configured: countQuestions.get().count === 5 });
});

router.post('/setup', validateQuestionSetup, (req, res) => {
  if (!readMainSecurity.get()) {
    return res.status(409).json({ error: 'Open NOTEit! with a main password first.' });
  }

  try {
    saveQuestions(req.body.questions);
    return res.status(201).json({ configured: true });
  } catch (error) {
    if (error.code === 'QUESTIONS_ALREADY_CONFIGURED' || error.code?.startsWith('SQLITE_CONSTRAINT')) {
      return res.status(409).json({ error: 'Private questions have already been configured.' });
    }
    throw error;
  }
});

router.get('/', (_req, res) => {
  const questions = listQuestions.all();
  if (questions.length !== 5) {
    return res.status(409).json({ error: 'Private questions have not been configured yet.' });
  }
  return res.json({ questions });
});

router.post('/verify', verifyLimiter, validateQuestionAnswer, (req, res) => {
  const stored = readQuestionVerifier.get(req.body.questionId);
  if (!stored) return res.json({ valid: false });

  const salt = Buffer.from(stored.answerSalt, 'base64');
  const expected = Buffer.from(stored.answerVerifier, 'base64');
  const actual = createAnswerVerifier(req.body.answer, salt);
  const valid = actual.length === expected.length && timingSafeEqual(actual, expected);

  return res.json({ valid });
});

export default router;
