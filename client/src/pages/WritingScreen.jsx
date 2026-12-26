import { useEffect, useRef, useState } from 'react';
import Brand from '../components/Brand.jsx';
import FloatingNotedOnes from '../components/FloatingNotedOnes.jsx';

const AUDIO_MARKER = '\n\n[noteit:voice:';
const AUDIO_MARKER_END = ']';

function today() {
  const now = new Date();
  const offset = now.getTimezoneOffset() * 60_000;
  return new Date(now.getTime() - offset).toISOString().slice(0, 10);
}

function parseVoice(story) {
  const idx = story.indexOf(AUDIO_MARKER);
  if (idx === -1) return { text: story, audioB64: null };
  const markerEnd = story.indexOf(AUDIO_MARKER_END, idx + AUDIO_MARKER.length);
  if (markerEnd === -1) return { text: story, audioB64: null };
  const audioB64 = story.slice(idx + AUDIO_MARKER.length, markerEnd);
  const text = story.slice(0, idx);
  return { text, audioB64 };
}

function packVoice(text, audioB64) {
  if (!audioB64) return text;
  return text + AUDIO_MARKER + audioB64 + AUDIO_MARKER_END;
}

export default function WritingScreen({ welcomeLine, migrationNotice, onSave, onOpenArchive, onLock }) {
  const [date, setDate] = useState(today);
  const [dayName, setDayName] = useState('');
  const [story, setStory] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [lockWarning, setLockWarning] = useState(false);

  // Voice recording state
  const [recState, setRecState] = useState('idle'); // idle | recording | recorded
  const [audioB64, setAudioB64] = useState(null);
  const [recSeconds, setRecSeconds] = useState(0);
  const [audioUrl, setAudioUrl] = useState(null);
  const [isPlaying, setIsPlaying] = useState(false);

  const storyRef = useRef(null);
  const mediaRecRef = useRef(null);
  const chunksRef = useRef([]);
  const timerRef = useRef(null);
  const audioRef = useRef(null);

  useEffect(() => {
    const textarea = storyRef.current;
    if (!textarea) return;
    textarea.style.height = 'auto';
    textarea.style.height = `${Math.max(270, textarea.scrollHeight)}px`;
  }, [story]);

  // cleanup on unmount
  useEffect(() => () => {
    if (timerRef.current) clearInterval(timerRef.current);
    if (audioUrl) URL.revokeObjectURL(audioUrl);
  }, []);

  async function startRecording() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : 'audio/webm';
      const rec = new MediaRecorder(stream, { mimeType });
      chunksRef.current = [];
      rec.ondataavailable = (e) => { if (e.data.size > 0) chunksRef.current.push(e.data); };
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunksRef.current, { type: mimeType });
        const reader = new FileReader();
        reader.onloadend = () => {
          // Store the FULL DataURL (includes mime+codec like "data:audio/webm;codecs=opus;base64,...")
          // so we can play it back later without losing codec information
          const fullDataUrl = reader.result;
          setAudioB64(fullDataUrl);
          if (audioUrl) URL.revokeObjectURL(audioUrl);
          setAudioUrl(URL.createObjectURL(blob));
          setRecState('recorded');
        };
        reader.readAsDataURL(blob);
      };
      rec.start();
      mediaRecRef.current = rec;
      setRecSeconds(0);
      setRecState('recording');
      timerRef.current = setInterval(() => setRecSeconds((s) => s + 1), 1000);
    } catch {
      setError('Microphone access was denied. Please allow microphone permissions and try again.');
    }
  }

  function stopRecording() {
    clearInterval(timerRef.current);
    if (mediaRecRef.current && mediaRecRef.current.state !== 'inactive') {
      mediaRecRef.current.stop();
    }
  }

  function deleteRecording() {
    if (audioUrl) URL.revokeObjectURL(audioUrl);
    setAudioUrl(null);
    setAudioB64(null);
    setRecState('idle');
    setRecSeconds(0);
    setIsPlaying(false);
  }

  function togglePlay() {
    const audio = audioRef.current;
    if (!audio) return;
    if (isPlaying) {
      audio.pause();
      setIsPlaying(false);
    } else {
      audio.play();
      setIsPlaying(true);
    }
  }

  function fmtTime(s) {
    const m = Math.floor(s / 60).toString().padStart(2, '0');
    const sec = (s % 60).toString().padStart(2, '0');
    return `${m}:${sec}`;
  }

  function handleLockRequest() {
    const hasUnsaved = dayName.trim() || story.trim() || audioB64;
    if (hasUnsaved) {
      setLockWarning(true);
    } else {
      onLock();
    }
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setError('');
    setMessage('');

    if (!date || !dayName.trim() || !story.trim()) {
      setError('Give this NotedOne a date, a name, and a story before you leave it here.');
      return;
    }

    setBusy(true);
    try {
      const packed = packVoice(story.trim(), audioB64);
      await onSave({ date, dayName: dayName.trim(), story: packed });
      setDate(today());
      setDayName('');
      setStory('');
      deleteRecording();
      setMessage('Your NotedOne is safe here.');
    } catch (saveError) {
      setError(saveError.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="writing-screen">
      <header className="writing-header">
        <Brand compact />
        <button className="quiet-lock" type="button" onClick={handleLockRequest}>
          <span aria-hidden="true">▢</span> Lock
        </button>
      </header>

      {/* Left rail mic button */}
      <div className="voice-rail">
        {recState === 'idle' && (
          <button
            className="voice-rail__btn"
            type="button"
            aria-label="Start voice recording"
            title="Record your voice"
            onClick={startRecording}
          >
            <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" width="22" height="22">
              <rect x="9" y="2" width="6" height="12" rx="3" fill="currentColor" />
              <path d="M5 11a7 7 0 0 0 14 0" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" fill="none" />
              <line x1="12" y1="18" x2="12" y2="22" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
              <line x1="9" y1="22" x2="15" y2="22" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
            </svg>
          </button>
        )}

        {recState === 'recording' && (
          <button
            className="voice-rail__btn voice-rail__btn--recording"
            type="button"
            aria-label="Stop recording"
            title={`Recording — ${fmtTime(recSeconds)}`}
            onClick={stopRecording}
          >
            <span className="voice-rail__pulse" aria-hidden="true" />
            <svg viewBox="0 0 24 24" aria-hidden="true" width="22" height="22">
              <rect x="7" y="7" width="10" height="10" rx="2" fill="currentColor" />
            </svg>
          </button>
        )}

        {recState === 'recorded' && (
          <button
            className={`voice-rail__btn voice-rail__btn--recorded${isPlaying ? ' voice-rail__btn--playing' : ''}`}
            type="button"
            aria-label={isPlaying ? 'Pause voice note' : 'Play voice note'}
            title="Voice note recorded"
            onClick={togglePlay}
          >
            {isPlaying
              ? (
                <svg viewBox="0 0 24 24" aria-hidden="true" width="22" height="22">
                  <rect x="6" y="5" width="4" height="14" rx="1.5" fill="currentColor" />
                  <rect x="14" y="5" width="4" height="14" rx="1.5" fill="currentColor" />
                </svg>
              )
              : (
                <svg viewBox="0 0 24 24" aria-hidden="true" width="22" height="22">
                  <path d="M8 5.5l11 6.5-11 6.5V5.5z" fill="currentColor" />
                </svg>
              )
            }
          </button>
        )}

        {recState === 'recorded' && (
          <button
            className="voice-rail__delete"
            type="button"
            aria-label="Delete voice note"
            title="Delete recording"
            onClick={deleteRecording}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true" width="14" height="14">
              <path d="M6 19a2 2 0 002 2h8a2 2 0 002-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z" fill="currentColor" />
            </svg>
          </button>
        )}

        {/* Hidden audio element */}
        {audioUrl && (
          <audio
            ref={audioRef}
            src={audioUrl}
            onEnded={() => setIsPlaying(false)}
            style={{ display: 'none' }}
          />
        )}
      </div>

      <section className="writing-wrap" aria-labelledby="writing-heading">
        {migrationNotice && <p className="form-error" role="status">{migrationNotice}</p>}
        <div className="writing-intro">
          <p className="eyebrow">a blank page, kept just for you</p>
          <h2 id="writing-heading" className="welcome-line">{welcomeLine}</h2>
          <span className="hand-drawn-rule" aria-hidden="true" />
        </div>

        <form className="story-form" onSubmit={handleSubmit}>
          <div className="story-form__topline">
            <div className="field field--date">
              <label htmlFor="memory-date">Date</label>
              <input
                id="memory-date"
                type="date"
                value={date}
                onChange={(event) => setDate(event.target.value)}
                required
              />
            </div>
            <div className="field field--day-name">
              <label htmlFor="day-name">Day's Name</label>
              <input
                id="day-name"
                type="text"
                value={dayName}
                onChange={(event) => setDayName(event.target.value)}
                placeholder="The Day I Finally Spoke"
                maxLength="500"
                required
              />
            </div>
          </div>

          <div className="field field--story">
            <label htmlFor="story">Tell your story...</label>
            <textarea
              ref={storyRef}
              id="story"
              value={story}
              onChange={(event) => setStory(event.target.value)}
              placeholder="Take your time. There is no hurry here."
              maxLength="500000"
              required
            />
          </div>

          {/* Voice note status bar inside form */}
          {recState !== 'idle' && (
            <div className={`voice-status${recState === 'recording' ? ' voice-status--recording' : ''}`} aria-live="polite">
              {recState === 'recording' && (
                <>
                  <span className="voice-status__dot" aria-hidden="true" />
                  <span>Recording — {fmtTime(recSeconds)}</span>
                  <span className="voice-status__hint">Click the circle on the left to stop.</span>
                </>
              )}
              {recState === 'recorded' && (
                <>
                  <span aria-hidden="true" style={{ color: 'var(--green)', fontSize: '0.9rem' }}>♪</span>
                  <span>Voice note attached — {fmtTime(recSeconds)}</span>
                  <span className="voice-status__hint">Will be saved with this NotedOne.</span>
                </>
              )}
            </div>
          )}

          <div className="form-ending">
            <span className="leaf-sprig" aria-hidden="true">⌇</span>
            {error && <p className="form-error" role="alert">{error}</p>}
            {message && <p className="save-message" role="status"><span aria-hidden="true">✓</span> {message}</p>}

            {lockWarning && (
              <div className="lock-warning" role="alert">
                <p>You have something unfinished here. Lock anyway and leave it?</p>
                <div className="lock-warning__actions">
                  <button
                    className="warm-button warm-button--small warm-button--warn"
                    type="button"
                    onClick={onLock}
                  >
                    Lock and leave it
                  </button>
                  <button
                    className="quiet-action"
                    type="button"
                    onClick={() => setLockWarning(false)}
                  >
                    Stay and keep writing
                  </button>
                </div>
              </div>
            )}
            {!lockWarning && (
              <>
                <button className="bye-button" type="submit" disabled={busy}>
                  {busy ? 'Keeping it safe…' : 'Bye'} <span aria-hidden="true">→</span>
                </button>
                <p>It will be here when you come back.</p>
              </>
            )}
          </div>
        </form>
      </section>

      <FloatingNotedOnes onActivate={onOpenArchive} />
    </main>
  );
}
