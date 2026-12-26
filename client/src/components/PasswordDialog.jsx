/**
 * PasswordDialog — reusable password-confirmation dialog (currently reserved / unused)
 *
 * This component is not wired into any screen yet. It is kept as a ready-made building
 * block for any future flow that needs a short password re-confirmation prompt distinct
 * from the main LockScreen (for example: confirming a vault export, or a destructive
 * action that warrants the main password rather than a private question).
 *
 * The active answer-gate for opening memories uses PrivateQuestionDialog instead.
 */
import { useEffect, useState } from 'react';
import LockMark from './LockMark.jsx';
import PasswordField from './PasswordField.jsx';

export default function PasswordDialog({ title, message, submitLabel = 'Open', onSubmit, onClose }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => () => setPassword(''), []);

  async function handleSubmit(event) {
    event.preventDefault();
    setError('');
    setBusy(true);
    try {
      await onSubmit(password);
      setPassword('');
    } catch (submitError) {
      setError(submitError.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="dialog-backdrop" role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <section className="password-dialog" role="dialog" aria-modal="true" aria-labelledby="dialog-title">
        <button className="dialog-close" type="button" onClick={onClose} aria-label="Close password prompt">×</button>
        <LockMark />
        <h2 id="dialog-title">{title}</h2>
        <p>{message}</p>
        <form onSubmit={handleSubmit}>
          <PasswordField
            id="confirmation-password"
            label="Your private password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            autoFocus
          />
          {error && <p className="form-error" role="alert">{error}</p>}
          <button className="warm-button warm-button--small" type="submit" disabled={busy || !password}>
            {busy ? 'Just a moment…' : submitLabel}
          </button>
        </form>
      </section>
    </div>
  );
}

