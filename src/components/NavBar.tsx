import { navigate } from '../App'

type Route = '/' | '/hand-tracking' | '/eye-tracking' | '/two-hand-zoom' | '/ripple-shader'

interface NavBarProps {
  current: Route
}

const LINKS: { label: string; to: Route }[] = [
  { label: 'Home', to: '/' },
  { label: '✋ Hand Tracking', to: '/hand-tracking' },
  { label: '👁️ Eye Tracking', to: '/eye-tracking' },
  { label: '🤲 Two Hand Zoom', to: '/two-hand-zoom' },
  { label: '🌊 Ripple Shader', to: '/ripple-shader' },
]

export default function NavBar({ current }: NavBarProps) {
  return (
    <nav
      style={{
        display: 'flex',
        flexWrap: 'wrap',
        gap: 6,
        padding: '6px 10px',
        background: '#1a1a2e',
        alignItems: 'center',
        flexShrink: 0,
        // Prevent double-tap zoom on nav buttons on iOS / Android
        touchAction: 'manipulation',
      }}
    >
      {LINKS.map(({ label, to }) => (
        <button
          key={to}
          onClick={() => navigate(to)}
          style={{
            // Minimum 44px tap target height (Apple HIG / WCAG 2.5.5)
            minHeight: 44,
            padding: '0 12px',
            borderRadius: 6,
            border: 'none',
            cursor: 'pointer',
            fontWeight: current === to ? 700 : 400,
            background: current === to ? '#e94560' : '#16213e',
            color: '#fff',
            fontSize: 14,
            // Prevent text-selection on fast taps
            userSelect: 'none',
            WebkitUserSelect: 'none',
            // Suppress the tap highlight rectangle on Android Chrome
            WebkitTapHighlightColor: 'transparent',
          }}
        >
          {label}
        </button>
      ))}
    </nav>
  )
}
