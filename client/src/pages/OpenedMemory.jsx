import { useState, useRef } from 'react';
import Brand from '../components/Brand.jsx';
import PrivateQuestionDialog from '../components/PrivateQuestionDialog.jsx';

const AUDIO_MARKER = '\n\n[noteit:voice:';
const AUDIO_MARKER_END = ']';

function parseVoice(story) {
  const idx = story.indexOf(AUDIO_MARKER);
  if (idx === -1) return { text: story, audioSrc: null };
  const markerEnd = story.indexOf(AUDIO_MARKER_END, idx + AUDIO_MARKER.length);
  if (markerEnd === -1) return { text: story, audioSrc: null };
  // audioSrc is the full DataURL stored at save time (data:audio/webm;codecs=opus;base64,...)
  const audioSrc = story.slice(idx + AUDIO_MARKER.length, markerEnd);
  const text = story.slice(0, idx);
  return { text, audioSrc };
}

function formatDate(value) {
  return new Intl.DateTimeFormat(undefined, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(new Date(`${value}T00:00:00`));
}

export default function OpenedMemory({ memory, memoryId, question, blockedUntil, onClose, onLock, onDelete }) {
  const [showDeleteDialog, setShowDeleteDialog] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playError, setPlayError] = useState(false);
  const audioRef = useRef(null);

  const { text: displayStory, audioSrc } = parseVoice(memory.story);

  async function togglePlay() {
    const audio = audioRef.current;
    if (!audio) return;
    setPlayError(false);
    if (isPlaying) {
      audio.pause();
      setIsPlaying(false);
    } else {
      try {
        await audio.play();
        setIsPlaying(true);
      } catch {
        setPlayError(true);
        setIsPlaying(false);
      }
    }
  }

  async function handleDeleteConfirm(answer) {
    await onDelete(answer);
  }

  return (
    <main className="opened-screen">
      <header className="writing-header">
        <Brand compact />
        <button className="quiet-lock" type="button" onClick={onLock}>
          <span aria-hidden="true">▢</span> Lock
        </button>
      </header>
      <article className="opened-memory">
        <button className="back-link" type="button" onClick={onClose}>← Hide this NotedOne</button>
        <div className="opened-memory__paper">
          <time dateTime={memory.date}>{formatDate(memory.date)}</time>
          <h2>{memory.dayName}</h2>
          <span className="hand-drawn-rule" aria-hidden="true" />
          <div className="opened-memory__story">{displayStory}</div>

          {/* Voice note player — audioSrc is the full DataURL, used directly */}
          {audioSrc && (
            <div className="voice-player">
              <button
                className="voice-player__btn"
                type="button"
                aria-label={isPlaying ? 'Pause voice note' : 'Play voice note'}
                onClick={togglePlay}
              >
                {isPlaying
                  ? (
                    <svg viewBox="0 0 24 24" aria-hidden="true" width="18" height="18">
                      <rect x="6" y="5" width="4" height="14" rx="1.5" fill="currentColor" />
                      <rect x="14" y="5" width="4" height="14" rx="1.5" fill="currentColor" />
                    </svg>
                  )
                  : (
                    <svg viewBox="0 0 24 24" aria-hidden="true" width="18" height="18">
                      <path d="M8 5.5l11 6.5-11 6.5V5.5z" fill="currentColor" />
                    </svg>
                  )
                }
              </button>
              <span className="voice-player__label">
                {playError
                  ? 'Could not play recording.'
                  : isPlaying
                    ? 'Playing voice note…'
                    : 'Voice note — tap to play'}
              </span>
              {/* src is the raw DataURL — no conversion needed, codec info preserved */}
              <audio
                ref={audioRef}
                src={audioSrc}
                preload="auto"
                onEnded={() => setIsPlaying(false)}
                style={{ display: 'none' }}
              />
            </div>
          )}

          <footer><span aria-hidden="true">✦</span> kept safe in NOTEit!</footer>
        </div>

        <div className="delete-memory-zone">
          <p>This NotedOne will be gone for ever.</p>
          <button
            className="delete-memory-button"
            type="button"
            onClick={() => setShowDeleteDialog(true)}
          >
            Remove this NotedOne
          </button>
        </div>
      </article>

      {showDeleteDialog && question && (
        <PrivateQuestionDialog
          question={question}
          blockedUntil={blockedUntil}
          onSubmit={handleDeleteConfirm}
          onClose={() => setShowDeleteDialog(false)}
        />
      )}
    </main>
  );
}

