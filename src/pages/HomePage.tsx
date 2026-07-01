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
      }}
    >
      <h1 style={{ fontSize: 28 }}>tldraw media playground</h1>
      <p style={{ fontSize: 16, opacity: 0.8 }}>
        Choose a page to open a tldraw editor.
      </p>
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', justifyContent: 'center' }}>
        <button
          onClick={() => navigate('/hand-tracking')}
          style={{
            padding: '10px 24px',
            borderRadius: 8,
            border: '2px solid #e94560',
            cursor: 'pointer',
            background: '#16213e',
            color: '#fff',
            fontSize: 16,
          }}
        >
          ✋ Hand Tracking
        </button>
        <button
          onClick={() => navigate('/eye-tracking')}
          style={{
            padding: '10px 24px',
            borderRadius: 8,
            border: '2px solid #50b4ff',
            cursor: 'pointer',
            background: '#16213e',
            color: '#fff',
            fontSize: 16,
          }}
        >
          👁️ Eye Tracking
        </button>
        <button
          onClick={() => navigate('/two-hand-zoom')}
          style={{
            padding: '10px 24px',
            borderRadius: 8,
            border: '2px solid #7fff7f',
            cursor: 'pointer',
            background: '#16213e',
            color: '#fff',
            fontSize: 16,
          }}
        >
          🤲 Two Hand Zoom
        </button>
        <button
          onClick={() => navigate('/ripple-shader')}
          style={{
            padding: '10px 24px',
            borderRadius: 8,
            border: '2px solid #ffd166',
            cursor: 'pointer',
            background: '#16213e',
            color: '#fff',
            fontSize: 16,
          }}
        >
          🌊 Ripple Shader
        </button>
        <button
          onClick={() => navigate('/gesture-vocab')}
          style={{
            padding: '10px 24px',
            borderRadius: 8,
            border: '2px solid #c084fc',
            cursor: 'pointer',
            background: '#16213e',
            color: '#fff',
            fontSize: 16,
          }}
        >
          ✌️ Gesture Vocab
        </button>
      </div>
      <p style={{ fontSize: 13, opacity: 0.6, maxWidth: 640, textAlign: 'center' }}>
        Hand Tracking uses your webcam and MediaPipe to turn your right index finger into a
        pointer. Eye Tracking uses Peekr (MIT, ONNX) to map your gaze to the canvas. Two-Hand
        Zoom lets you spread or squeeze both index fingers to zoom and pan the canvas like a
        physical map. Gesture Vocab expands the vocabulary: ✌️ peace = eraser, ✊ fist = undo,
        🖐️ open palm = dark mode, 👋 wave = clear canvas.
      </p>
    </div>
  )
}
