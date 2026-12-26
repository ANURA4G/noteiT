import { useState } from 'react';
import Brand from '../components/Brand.jsx';

const PLACEHOLDERS = [
  'What name did I give my first bicycle?',
  'Which place feels most like home?',
  'What song takes me back to that year?',
  'What private nickname would only I remember?',
  'Which smell reminds me of childhood?',
];

const emptyEntries = () => PLACEHOLDERS.map(() => ({ questionText: '', answer: '' }));

export default function PrivateQuestionsSetup({ onSetup, onLock }) {
  const [entries, setEntries] = useState(emptyEntries);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  function updateEntry(index, field, value) {
    setEntries((current) => current.map((entry, entryIndex) => (
      entryIndex === index ? { ...entry, [field]: value } : entry
    )));
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setError('');

    if (entries.some((entry) => !entry.questionText.trim() || !entry.answer.trim())) {
      setError('Give each private question an answer before continuing.');
      return;
    }

    setBusy(true);
    try {
      await onSetup(entries.map((entry, index) => ({
        questionOrder: index + 1,
        questionText: entry.questionText.trim(),
        answer: entry.answer,
      })));
      setEntries(emptyEntries());
    } catch (setupError) {
      setError(setupError.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="questions-setup-screen">
      <header className="writing-header">
        <Brand compact />
        <button className="quiet-lock" type="button" onClick={onLock}>Lock</button>
      </header>
      <section className="questions-setup-wrap" aria-labelledby="questions-setup-title">
        <div className="writing-intro">
          <p className="eyebrow">five small keys only you would know</p>
          <h2 id="questions-setup-title">Leave yourself five private questions.</h2>
          <p className="questions-setup-intro">You will answer one whenever you choose to reveal a NotedOne.</p>
          <span className="hand-drawn-rule" aria-hidden="true" />
        </div>

        <div className="keepsake-warning questions-warning">
          <span aria-hidden="true">✦</span>
          <p><strong>These answers cannot be recovered.</strong><br />Choose things you will remember but others cannot easily guess.</p>
        </div>

        <form className="questions-form" onSubmit={handleSubmit}>
          {entries.map((entry, index) => (
            <fieldset className="question-pair" key={PLACEHOLDERS[index]}>
              <legend>Private Question {index + 1}</legend>
              <div className="field">
                <label htmlFor={`private-question-${index + 1}`}>Your question</label>
                <input
                  id={`private-question-${index + 1}`}
                  type="text"
                  value={entry.questionText}
                  onChange={(event) => updateEntry(index, 'questionText', event.target.value)}
                  placeholder={PLACEHOLDERS[index]}
                  maxLength="500"
                  autoFocus={index === 0}
                  required
                />
              </div>
              <div className="field">
                <label htmlFor={`private-answer-${index + 1}`}>Private Answer {index + 1}</label>
                <input
                  id={`private-answer-${index + 1}`}
                  type="password"
                  value={entry.answer}
                  onChange={(event) => updateEntry(index, 'answer', event.target.value)}
                  maxLength="1000"
                  autoComplete="off"
                  required
                />
              </div>
            </fieldset>
          ))}
          {error && <p className="form-error" role="alert">{error}</p>}
          <button className="warm-button" type="submit" disabled={busy}>
            {busy ? 'Keeping them quietly…' : 'Keep these questions'}
          </button>
        </form>
      </section>
    </main>
  );
}
