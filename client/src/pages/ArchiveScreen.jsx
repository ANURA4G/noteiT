import Brand from '../components/Brand.jsx';

function formatDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return 'Date unavailable';
  return new Intl.DateTimeFormat(undefined, {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(new Date(`${value}T00:00:00`));
}

function ConcealedLines({ compact = false }) {
  return (
    <span className={`concealed-lines${compact ? ' concealed-lines--compact' : ''}`} aria-label="Concealed content">
      <i /><i /><i />
    </span>
  );
}

export default function ArchiveScreen({ memories, loading, error, onOpenMemory, onBack, onLock, onSync }) {
  return (
    <main className="archive-screen">
      <header className="writing-header">
        <Brand compact />
        <div style={{ display: 'flex', gap: '1rem' }}>
          <button className="quiet-lock" type="button" onClick={onSync}>
            <span aria-hidden="true">📡</span> Sync
          </button>
          <button className="quiet-lock" type="button" onClick={onLock}>
            <span aria-hidden="true">🔒</span> Lock
          </button>
        </div>
      </header>

      <section className="archive-wrap" aria-labelledby="archive-title">
        <button className="back-link" type="button" onClick={onBack}>← Back to my page</button>
        <div className="archive-heading">
          <p className="eyebrow">kept quietly, just as you left them</p>
          <h2 id="archive-title">NotedOnes</h2>
          <p>Open one only when you’re ready to meet it again.</p>
        </div>

        {loading && <p className="archive-state" role="status">Gathering your NotedOnes…</p>}
        {error && <p className="form-error archive-state" role="alert">{error}</p>}
        {!loading && !error && memories.length === 0 && (
          <div className="empty-archive">
            <span aria-hidden="true">✦</span>
            <h3>It is quiet in here.</h3>
            <p>Your first NotedOne will wait here when you leave it.</p>
          </div>
        )}

        <div className="memory-grid">
          {memories.map((memory, index) => (
            <button
              className="memory-card"
              type="button"
              key={memory.id}
              onClick={() => onOpenMemory(memory)}
              aria-label={memory.unavailable
                ? 'Unavailable NotedOne; the encrypted file has been preserved'
                : `Open concealed NotedOne from ${formatDate(memory.memoryDate)}`}
              style={{ '--card-delay': `${(index % 6) * 0.35}s` }}
            >
              <time dateTime={memory.memoryDate || undefined}>{formatDate(memory.memoryDate)}</time>
              <ConcealedLines compact />
              <span className="memory-card__rule" aria-hidden="true" />
              <ConcealedLines />
              <span className="memory-card__hint"><i aria-hidden="true">✦</i> {memory.unavailable ? 'Kept, but unavailable' : 'Open this NotedOne'}</span>
            </button>
          ))}
        </div>
      </section>
    </main>
  );
}
