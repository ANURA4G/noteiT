import { useState } from 'react';
import Brand from '../components/Brand.jsx';
import LockMark from '../components/LockMark.jsx';
import PasswordField from '../components/PasswordField.jsx';

export default function LockScreen({ onUnlock }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function handleSubmit(event) {
    event.preventDefault();
    setError('');
    setBusy(true);
    try {
      await onUnlock(password);
      setPassword('');
    } catch (unlockError) {
      setError(unlockError.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="centered-screen lock-screen">
      <div className="sunwash" aria-hidden="true" />
      <section className="entry-card entry-card--lock" aria-labelledby="lock-title">
        <LockMark />
        <Brand />
        <p id="lock-title" className="lock-greeting">Welcome back.<br />Your stories are waiting quietly.</p>
        <form onSubmit={handleSubmit}>
          <PasswordField
            id="unlock-password"
            label="Password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            autoFocus
          />
          {error && <p className="form-error" role="alert">{error}</p>}
          <button className="warm-button" type="submit" disabled={busy || !password}>
            {busy ? 'Opening…' : 'Open'}
          </button>
        </form>
        <p className="lock-footnote"><span aria-hidden="true">⌁</span> Private, local, and only yours.</p>
      </section>
    </main>
  );
}

