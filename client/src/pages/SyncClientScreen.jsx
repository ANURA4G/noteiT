import { useState, useEffect } from 'react';
import { Html5QrcodeScanner } from 'html5-qrcode';
import { api } from '../services/api.js';

export default function SyncClientScreen({ onBack }) {
  const [status, setStatus] = useState('Scanning for Desktop QR Code...');
  const [error, setError] = useState('');
  const [progress, setProgress] = useState(0);
  const [total, setTotal] = useState(0);

  useEffect(() => {
    let scanner;
    
    function onScanSuccess(decodedText) {
      if (!decodedText.startsWith('noteit://sync')) return;
      
      const url = new URL(decodedText);
      const host = url.searchParams.get('host');
      const token = url.searchParams.get('token');
      
      if (host && token) {
        if (scanner) {
          scanner.clear().catch(console.error);
        }
        beginSync(host, token);
      }
    }

    scanner = new Html5QrcodeScanner("reader", { fps: 10, qrbox: {width: 250, height: 250} }, false);
    scanner.render(onScanSuccess, () => {});

    return () => {
      scanner.clear().catch(console.error);
    };
  }, []);

  async function beginSync(host, token) {
    try {
      setStatus('Connecting to Desktop...');
      const endpoint = `http://${host}`;
      
      // 1. Handshake
      const handshake = await fetch(`${endpoint}/handshake`, {
        headers: { Authorization: token }
      });
      if (!handshake.ok) throw new Error('Handshake failed.');
      
      setStatus('Comparing Notes...');
      
      // 2. Get Desktop Notes
      const res = await fetch(`${endpoint}/notes`, {
        headers: { Authorization: token }
      });
      const desktopNotes = await res.json();
      
      // 3. Get Mobile Notes
      const mobileMemories = await api.listMemories();
      const mobileNotes = mobileMemories.map(m => m.id);
      
      const toDownload = desktopNotes.filter(id => !mobileNotes.includes(id));
      const toUpload = mobileNotes.filter(id => !desktopNotes.includes(id));
      
      setTotal(toDownload.length + toUpload.length);
      let done = 0;
      
      // 4. Download missing
      for (const id of toDownload) {
        setStatus(`Downloading Note ${done + 1}...`);
        const noteRes = await fetch(`${endpoint}/notes/${id}`, {
          headers: { Authorization: token }
        });
        const buffer = await noteRes.arrayBuffer();
        await api.saveRawNote(id, Array.from(new Uint8Array(buffer)));
        done++;
        setProgress(done);
      }
      
      // 5. Upload missing
      for (const id of toUpload) {
        setStatus(`Uploading Note ${done + 1}...`);
        const bytes = await api.getRawNote(id);
        await fetch(`${endpoint}/notes/${id}`, {
          method: 'POST',
          headers: { Authorization: token, 'Content-Type': 'application/octet-stream' },
          body: new Uint8Array(bytes)
        });
        done++;
        setProgress(done);
      }
      
      setStatus('Sync Complete! 🎉');
      setTimeout(onBack, 3000);
    } catch (err) {
      setError(`Sync Failed: ${err.message}`);
    }
  }

  return (
    <main className="sync-screen" style={{ display: 'flex', flexDirection: 'column', minHeight: '100vh' }}>
      <header className="writing-header">
        <button className="back-link" type="button" onClick={onBack}>← Back to Archive</button>
      </header>
      
      <div className="sync-container" style={{ padding: '2rem', textAlign: 'center', margin: 'auto' }}>
        <h2 style={{ fontSize: '2rem', marginBottom: '1rem', color: '#1a1a1a' }}>Wi-Fi Sync</h2>
        
        {error ? (
          <p className="form-error">{error}</p>
        ) : (
          <p style={{ fontSize: '1.2rem', color: '#666', marginBottom: '2rem' }}>{status}</p>
        )}
        
        {total > 0 && (
          <p>Progress: {progress} / {total}</p>
        )}
        
        {!error && status.includes('Scanning') && (
          <div id="reader" style={{ width: '100%', maxWidth: '400px', margin: '0 auto', background: 'white', borderRadius: '16px', overflow: 'hidden' }}></div>
        )}
      </div>
    </main>
  );
}