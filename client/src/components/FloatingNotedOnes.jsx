import { useEffect, useRef, useState } from 'react';

const STORAGE_KEY = 'noteit-floating-position';
const BUTTON_WIDTH = 148;
const BUTTON_HEIGHT = 52;
const EDGE = 16;

function clampPosition(position) {
  return {
    x: Math.min(Math.max(EDGE, position.x), Math.max(EDGE, window.innerWidth - BUTTON_WIDTH - EDGE)),
    y: Math.min(Math.max(EDGE, position.y), Math.max(EDGE, window.innerHeight - BUTTON_HEIGHT - EDGE)),
  };
}

function initialPosition() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (Number.isFinite(saved?.x) && Number.isFinite(saved?.y)) return clampPosition(saved);
  } catch {
    // A malformed visual preference is safe to ignore.
  }
  return clampPosition({ x: window.innerWidth - BUTTON_WIDTH - 28, y: window.innerHeight - BUTTON_HEIGHT - 30 });
}

export default function FloatingNotedOnes({ onActivate }) {
  const [position, setPosition] = useState(initialPosition);
  const drag = useRef(null);
  const moved = useRef(false);

  useEffect(() => {
    const onResize = () => setPosition((current) => clampPosition(current));
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  function commit(next) {
    const clamped = clampPosition(next);
    setPosition(clamped);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(clamped));
  }

  function handlePointerDown(event) {
    drag.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      origin: position,
    };
    moved.current = false;
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function handlePointerMove(event) {
    if (!drag.current || drag.current.pointerId !== event.pointerId) return;
    const deltaX = event.clientX - drag.current.startX;
    const deltaY = event.clientY - drag.current.startY;
    if (Math.hypot(deltaX, deltaY) > 5) moved.current = true;
    setPosition(clampPosition({
      x: drag.current.origin.x + deltaX,
      y: drag.current.origin.y + deltaY,
    }));
  }

  function handlePointerUp(event) {
    if (!drag.current) return;
    event.currentTarget.releasePointerCapture(event.pointerId);
    commit(position);
    drag.current = null;
  }

  function handleClick() {
    if (moved.current) {
      moved.current = false;
      return;
    }
    onActivate();
  }

  function handleKeyDown(event) {
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) {
      event.preventDefault();
      const amount = event.shiftKey ? 32 : 12;
      commit({
        x: position.x + (event.key === 'ArrowRight' ? amount : event.key === 'ArrowLeft' ? -amount : 0),
        y: position.y + (event.key === 'ArrowDown' ? amount : event.key === 'ArrowUp' ? -amount : 0),
      });
    }
  }

  return (
    <button
      type="button"
      className="floating-notedones"
      style={{ left: position.x, top: position.y }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={() => { drag.current = null; }}
      onKeyDown={handleKeyDown}
      onClick={handleClick}
      aria-label="Open NotedOnes. Use arrow keys to move this button."
    >
      <span className="floating-notedones__stitch" aria-hidden="true" />
      NotedOnes
    </button>
  );
}
