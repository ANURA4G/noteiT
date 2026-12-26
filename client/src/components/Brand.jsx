export default function Brand({ compact = false }) {
  return (
    <div className={`brand${compact ? ' brand--compact' : ''}`}>
      <span className="brand__note" aria-hidden="true">a place to leave it</span>
      <h1>NOTE<span>it!</span></h1>
    </div>
  );
}

