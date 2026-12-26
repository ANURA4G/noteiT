import { useEffect, useRef, useState } from 'react';

export default function PrivateQuestionDialog({ question, blockedUntil, onSubmit, onClose }) {
  const [answer, setAnswer] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());
  const dialogRef = useRef(null);
  const inputRef = useRef(null);
  const secondsRemaining = Math.max(0, Math.ceil((blockedUntil - now) / 1000));

  useEffect(() => {
    inputRef.current?.focus();
    return () => setAnswer('');
  }, []);

  useEffect(() => {
    if (!blockedUntil || blockedUntil <= Date.now()) return undefined;
    const timer = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(timer);
  }, [blockedUntil]);

  useEffect(() => {
    function handleKeyDown(event) {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== 'Tab') return;

      const focusable = [...(dialogRef.current?.querySelectorAll(
        'button:not(:disabled), input:not(:disabled), [tabindex]:not([tabindex="-1"])',
      ) ?? [])];
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  async function handleSubmit(event) {
    event.preventDefault();
    if (!answer.trim() || secondsRemaining > 0) return;
    setError('');
    setBusy(true);
    try {
      await onSubmit(answer);
      setAnswer('');
    } catch (submitError) {
      setError(submitError.message);
      setAnswer('');
      inputRef.current?.focus();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="dialog-backdrop" role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <section
        ref={dialogRef}
        className="password-dialog private-question-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="private-question-title"
      >
        <button className="dialog-close" type="button" onClick={onClose} aria-label="Close private question">×</button>
        <p className="dialog-eyebrow">a quiet question, just for you</p>
        <h2 id="private-question-title">{question.questionText}</h2>
        <p>Answer this to meet your NotedOne again.</p>
        <form onSubmit={handleSubmit}>
          <div className="field">
            <label htmlFor="private-question-answer">Your private answer</label>
            <input
              ref={inputRef}
              id="private-question-answer"
              type="password"
              value={answer}
              onChange={(event) => setAnswer(event.target.value)}
              autoComplete="off"
              disabled={busy || secondsRemaining > 0}
            />
          </div>
          {secondsRemaining > 0 && (
            <p className="calm-wait" role="status">Take a little pause. Try again in {secondsRemaining} seconds.</p>
          )}
          {error && <p className="form-error" role="alert">{error}</p>}
          <button
            className="warm-button warm-button--small"
            type="submit"
            disabled={busy || !answer.trim() || secondsRemaining > 0}
          >
            {busy ? 'Just a moment…' : 'Let me in'}
          </button>
        </form>
      </section>
    </div>
  );
}
