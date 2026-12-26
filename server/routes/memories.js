import { Router } from 'express';
import db from '../database/db.js';
import { validateMemory } from '../middleware/validation.js';

const router = Router();

const listMemories = db.prepare(`
  SELECT
    id,
    memory_date AS memoryDate,
    encrypted_day_name AS encryptedDayName,
    day_name_iv AS dayNameIv,
    encrypted_story AS encryptedStory,
    story_iv AS storyIv,
    created_at AS createdAt
  FROM memories
  ORDER BY memory_date DESC, id DESC
`);

const insertMemory = db.prepare(`
  INSERT INTO memories (
    memory_date,
    encrypted_day_name,
    day_name_iv,
    encrypted_story,
    story_iv
  ) VALUES (?, ?, ?, ?, ?)
`);

router.get('/', (_req, res) => {
  res.json({ memories: listMemories.all() });
});

router.post('/', validateMemory, (req, res) => {
  const {
    memoryDate,
    encryptedDayName,
    dayNameIv,
    encryptedStory,
    storyIv,
  } = req.body;

  const result = insertMemory.run(
    memoryDate,
    encryptedDayName,
    dayNameIv,
    encryptedStory,
    storyIv,
  );

  res.status(201).json({ id: Number(result.lastInsertRowid), memoryDate });
});

export default router;

