import { useState } from 'react';
import Brand from '../components/Brand.jsx';
import LockMark from '../components/LockMark.jsx';
import PasswordField from '../components/PasswordField.jsx';

export default function SetupScreen({ onSetup }) {
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function handleSubmit(event) {
    event.preventDefault();
    setError('');

    if (password.length < 10) {
      setError('Choose at least 10 characters—a longer phrase is even better.');
      return;
    }
    if (password !== confirmation) {
      setError('Those passwords do not match yet.');
      return;
    }

    setBusy(true);
    try {
      await onSetup(password);
      setPassword('');
      setConfirmation('');
    } catch (setupError) {
      setError(setupError.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="centered-screen setup-screen">
      <div className="corner-flower corner-flower--left" aria-hidden="true" />
      <section className="entry-card entry-card--setup" aria-labelledby="setup-title">
        <LockMark />
        <Brand />
        <div className="entry-card__intro">
          <h2 id="setup-title">Make this place yours.</h2>
          <p>Choose the password that will keep every NotedOne private.</p>
        </div>
        <form onSubmit={handleSubmit}>
          <PasswordField
            id="new-password"
            label="Create a private password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            autoFocus
            autoComplete="new-password"
          />
          <PasswordField
            id="confirm-new-password"
            label="Confirm your password"
            value={confirmation}
            onChange={(event) => setConfirmation(event.target.value)}
            autoComplete="new-password"
          />
          <div className="keepsake-warning">
            <span aria-hidden="true">✦</span>
            <p><strong>This password cannot be recovered.</strong><br />Keep it somewhere safe.</p>
          </div>
          {error && <p className="form-error" role="alert">{error}</p>}
          <button className="warm-button" type="submit" disabled={busy}>
            {busy ? 'Preparing your place…' : 'Keep it safe'}
          </button>
        </form>
      </section>
      <p className="privacy-whisper">Nothing you write here leaves as readable words.</p>
    </main>
  );
}

