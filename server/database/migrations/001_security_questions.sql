CREATE TABLE IF NOT EXISTS security_questions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  question_order INTEGER NOT NULL UNIQUE CHECK (question_order BETWEEN 1 AND 5),
  question_text TEXT NOT NULL CHECK (length(trim(question_text)) > 0),
  answer_salt TEXT NOT NULL,
  answer_verifier TEXT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
