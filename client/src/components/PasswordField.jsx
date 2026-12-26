import { useState } from 'react';

export default function PasswordField({ id, label, value, onChange, autoFocus = false, autoComplete = 'current-password' }) {
  const [visible, setVisible] = useState(false);

  return (
    <div className="field password-field">
      <label htmlFor={id}>{label}</label>
      <div className="password-field__control">
        <input
          id={id}
          type={visible ? 'text' : 'password'}
          value={value}
          onChange={onChange}
          autoFocus={autoFocus}
          autoComplete={autoComplete}
          spellCheck="false"
          required
        />
        <button
          type="button"
          className="password-field__reveal"
          onClick={() => setVisible((current) => !current)}
          aria-label={visible ? 'Hide password' : 'Show password'}
          aria-pressed={visible}
        >
          {visible ? 'Hide' : 'Show'}
        </button>
      </div>
    </div>
  );
}

