import { useState, useEffect } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { api } from '../services/api.js';

export default function SyncScreen({ onBack }) {
  const [syncInfo, setSyncInfo] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api.startSyncServer()
      .then(setSyncInfo)
      .catch((err) => setError(typeof err === 'string' ? err : err.message));
  }, []);

  return (
    <main className="sync-screen" style={{ display: 'flex', flexDirection: 'column', minHeight: '100vh' }}>
      <header className="writing-header">
        <button className="back-link" type="button" onClick={onBack}>← Back to Archive</button>
      </header>
      
      <div className="sync-container" style={{ padding: '2rem', textAlign: 'center', margin: 'auto' }}>
        <h2 style={{ fontSize: '2rem', marginBottom: '1rem', color: '#1a1a1a' }}>Wi-Fi Sync</h2>
        <p style={{ fontSize: '1.2rem', color: '#666', marginBottom: '2rem' }}>Scan this QR code with your NOTEit! app on your other device.</p>
        
        {error && <p className="form-error">{error}</p>}
        
        {!syncInfo && !error && <p>Starting secure local server...</p>}
        
        {syncInfo && (
          <div className="qr-container" style={{ margin: '2rem auto', background: 'white', padding: '2rem', display: 'inline-block', borderRadius: '16px', boxShadow: '0 4px 12px rgba(0,0,0,0.1)' }}>
            <QRCodeSVG 
              value={`noteit://sync?host=${syncInfo.host}&token=${syncInfo.token}`} 
              size={256} 
            />
          </div>
        )}
        
        {syncInfo && (
          <p style={{ opacity: 0.7, fontSize: '0.9rem', fontFamily: 'monospace' }}>
            Listening securely on {syncInfo.host}
          </p>
        )}
      </div>
    </main>
  );
}