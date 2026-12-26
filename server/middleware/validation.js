const BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function isBase64(value, maxLength) {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= maxLength &&
    value.length % 4 === 0 &&
    BASE64_PATTERN.test(value)
  );
}

export function validateSecuritySetup(req, res, next) {
  const { passwordSalt, passwordVerifier, kdfIterations } = req.body ?? {};

  if (!isBase64(passwordSalt, 256) || !isBase64(passwordVerifier, 256)) {
    return res.status(400).json({ error: 'Invalid security data.' });
  }

  if (!Number.isInteger(kdfIterations) || kdfIterations < 250_000 || kdfIterations > 2_000_000) {
    return res.status(400).json({ error: 'Invalid key derivation settings.' });
  }

  return next();
}

export function validateMemory(req, res, next) {
  const {
    memoryDate,
    encryptedDayName,
    dayNameIv,
    encryptedStory,
    storyIv,
  } = req.body ?? {};

  const validDate = typeof memoryDate === 'string' && DATE_PATTERN.test(memoryDate);
  const parsedDate = validDate ? new Date(`${memoryDate}T00:00:00Z`) : null;

  if (
    !validDate ||
    Number.isNaN(parsedDate?.getTime()) ||
    parsedDate.toISOString().slice(0, 10) !== memoryDate
  ) {
    return res.status(400).json({ error: 'A valid memory date is required.' });
  }

  if (
    !isBase64(encryptedDayName, 24_000) ||
    !isBase64(dayNameIv, 64) ||
    !isBase64(encryptedStory, 1_500_000) ||
    !isBase64(storyIv, 64)
  ) {
    return res.status(400).json({ error: 'Invalid encrypted memory data.' });
  }

  return next();
}

export function validateQuestionSetup(req, res, next) {
  const { questions } = req.body ?? {};

  if (!Array.isArray(questions) || questions.length !== 5) {
    return res.status(400).json({ error: 'Exactly five private questions are required.' });
  }

  const valid = questions.every((entry, index) => (
    entry &&
    entry.questionOrder === index + 1 &&
    typeof entry.questionText === 'string' &&
    entry.questionText.trim().length > 0 &&
    entry.questionText.trim().length <= 500 &&
    typeof entry.answer === 'string' &&
    entry.answer.trim().length > 0 &&
    entry.answer.length <= 1_000
  ));

  if (!valid) {
    return res.status(400).json({ error: 'Each private question and answer must be complete.' });
  }

  return next();
}

export function validateQuestionAnswer(req, res, next) {
  const { questionId, answer } = req.body ?? {};

  if (!Number.isInteger(questionId) || questionId < 1 || typeof answer !== 'string' || answer.length > 1_000) {
    return res.status(400).json({ error: 'That answer could not be checked.' });
  }

  return next();
}
