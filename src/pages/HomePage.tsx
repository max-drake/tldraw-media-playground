import { navigate } from '../App'

export default function HomePage() {
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        height: '100%',
        gap: 16,
        background: '#0f3460',
        color: '#eee',
        padding: '16px',
        // Permit scrolling if the viewport is very short (e.g. landscape mobile)
        overflowY: 'auto',
        boxSizing: 'border-box',
      }}
    >
      <h1 style={{ fontSize: 'clamp(20px, 5vw, 28px)', textAlign: 'center' }}>
        tldraw media playground
      </h1>
      <p style={{ fontSize: 16, opacity: 0.8, textAlign: 'center' }}>
        Choose a page to open a tldraw editor.
      </p>
      <div
        style={{
          display: 'flex',
          gap: 12,
          flexWrap: 'wrap',
          justifyContent: 'center',
        }}
      >
        <button
          onClick={() => navigate('/hand-tracking')}
          style={{
            // Minimum 44px tap target (Apple HIG / WCAG 2.5.5)
            minHeight: 44,
            padding: '10px 24px',
            borderRadius: 8,
            border: '2px solid #e94560',
            cursor: 'pointer',
            background: '#16213e',
            color: '#fff',
            fontSize: 16,
            touchAction: 'manipulation',
            WebkitTapHighlightColor: 'transparent',
          }}
        >
          ✋ Hand Tracking
        </button>
        <button
          onClick={() => navigate('/eye-tracking')}
          style={{
            minHeight: 44,
            padding: '10px 24px',
            borderRadius: 8,
            border: '2px solid #50b4ff',
            cursor: 'pointer',
            background: '#16213e',
            color: '#fff',
            fontSize: 16,
            touchAction: 'manipulation',
            WebkitTapHighlightColor: 'transparent',
          }}
        >
          👁️ Eye Tracking
        </button>
        <button
          onClick={() => navigate('/two-hand-zoom')}
          style={{
            minHeight: 44,
            padding: '10px 24px',
            borderRadius: 8,
            border: '2px solid #7fff7f',
            cursor: 'pointer',
            background: '#16213e',
            color: '#fff',
            fontSize: 16,
            touchAction: 'manipulation',
            WebkitTapHighlightColor: 'transparent',
          }}
        >
          🤲 Two Hand Zoom
        </button>
        <button
          onClick={() => navigate('/ripple-shader')}
          style={{
            minHeight: 44,
            padding: '10px 24px',
            borderRadius: 8,
            border: '2px solid #ffd166',
            cursor: 'pointer',
            background: '#16213e',
            color: '#fff',
            fontSize: 16,
            touchAction: 'manipulation',
            WebkitTapHighlightColor: 'transparent',
          }}
        >
          🌊 Ripple Shader
        </button>
      </div>
      <p
        style={{
          fontSize: 13,
          opacity: 0.6,
          maxWidth: 600,
          textAlign: 'center',
        }}
      >
        Hand Tracking uses your webcam and MediaPipe to turn your right index finger into a
        pointer. Eye Tracking uses Peekr (MIT, ONNX) to map your gaze to the canvas. Two-Hand
        Zoom lets you spread or squeeze both index fingers to zoom and pan the canvas like a
        physical map.
      </p>
    </div>
  )
}
