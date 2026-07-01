import { navigate } from '../App'

type Route = '/' | '/hand-tracking' | '/eye-tracking' | '/two-hand-zoom' | '/ripple-shader' | '/gesture-vocab'

interface NavBarProps {
  current: Route
}

const LINKS: { label: string; to: Route }[] = [
  { label: 'Home', to: '/' },
  { label: '✋ Hand Tracking', to: '/hand-tracking' },
  { label: '👁️ Eye Tracking', to: '/eye-tracking' },
  { label: '🤲 Two Hand Zoom', to: '/two-hand-zoom' },
  { label: '🌊 Ripple Shader', to: '/ripple-shader' },
  { label: '✌️ Gesture Vocab', to: '/gesture-vocab' },
]

export default function NavBar({ current }: NavBarProps) {
  return (
    <nav
      style={{
        display: 'flex',
        gap: 8,
        padding: '8px 16px',
        background: '#1a1a2e',
        alignItems: 'center',
        flexShrink: 0,
        flexWrap: 'wrap',
      }}
    >
      {LINKS.map(({ label, to }) => (
        <button
          key={to}
          onClick={() => navigate(to)}
          style={{
            padding: '4px 12px',
            borderRadius: 6,
            border: 'none',
            cursor: 'pointer',
            fontWeight: current === to ? 700 : 400,
            background: current === to ? '#e94560' : '#16213e',
            color: '#fff',
            fontSize: 14,
          }}
        >
          {label}
        </button>
      ))}
    </nav>
  )
}
