/**
 * GestureVocabPage – Gesture Vocabulary Expansion
 *
 * Extends MediaPipe HandLandmarker to recognise a richer set of hand gestures,
 * each mapped to a tldraw action:
 *
 *  Gesture                    Description                   tldraw action
 *  -----------------------------------------------------------------------
 *  Index pointing (+ pinch)   Index up, others folded       Draw / pointer
 *  Peace sign                 Index + middle up, others     Switch to Eraser
 *  Fist                       All fingers closed            Undo
 *  Open palm (hold)           All fingers extended          Toggle dark mode
 *  Wave (palm waggle)         Open palm waggled left/right  Clear canvas
 *
 * All detections use only the 21 MediaPipe hand landmarks.
 */

import { useEffect, useRef, useState, useCallback } from 'react'
import {
  Tldraw,
  useEditor,
  tlenvReactive,
  createTLStore,
  defaultShapeUtils,
  defaultBindingUtils,
  OverlayUtil,
  defaultOverlayUtils,
} from 'tldraw'
import { atom } from '@tldraw/state'
import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision'
import type { HandLandmarkerResult } from '@mediapipe/tasks-vision'
import type { TLOverlay } from 'tldraw'

// ---------------------------------------------------------------------------
// Landmark indices (MediaPipe convention)
// ---------------------------------------------------------------------------
const INDEX_TIP = 8
const INDEX_PIP = 6
const INDEX_MCP = 5
const MIDDLE_TIP = 12
const MIDDLE_PIP = 10
const RING_TIP = 16
const RING_PIP = 14
const PINKY_TIP = 20
const PINKY_PIP = 18
const THUMB_TIP = 4
const THUMB_IP = 3

// ---------------------------------------------------------------------------
// Thresholds and timing
// ---------------------------------------------------------------------------
const PINCH_THRESHOLD = 0.07
const DARK_MODE_HOLD_MS = 700
const DARK_MODE_COOLDOWN_MS = 1500
const FIST_COOLDOWN_MS = 800
const WAVE_EXCURSION = 0.08
const WAVE_REVERSALS = 3
const WAVE_WINDOW_MS = 1200
const WAVE_COOLDOWN_MS = 2000
const TOAST_DURATION_MS = 2000
const PEACE_FRAMES_REQUIRED = 8
const FIST_FRAMES_REQUIRED = 6

// ---------------------------------------------------------------------------
// Gesture type
// ---------------------------------------------------------------------------
type Gesture = 'pointing' | 'peace' | 'fist' | 'palm' | 'unknown'

// ---------------------------------------------------------------------------
// Persistent store
// ---------------------------------------------------------------------------
const store = createTLStore({
  shapeUtils: [...defaultShapeUtils],
  bindingUtils: [...defaultBindingUtils],
})

// ---------------------------------------------------------------------------
// Reactive atom
// ---------------------------------------------------------------------------
interface HandPointerState {
  visible: boolean
  x: number
  y: number
  pinching: boolean
  gesture: Gesture
}

const handPointerAtom = atom<HandPointerState>('gestureVocabPointer', {
  visible: false,
  x: 0,
  y: 0,
  pinching: false,
  gesture: 'unknown',
})

// ---------------------------------------------------------------------------
// TLOverlay type
// ---------------------------------------------------------------------------
interface TLHandPointerOverlay extends TLOverlay {
  type: 'gesture-vocab-pointer'
  props: {
    x: number
    y: number
    pinching: boolean
    gesture: Gesture
  }
}

// ---------------------------------------------------------------------------
// Colour helpers
// ---------------------------------------------------------------------------
function gestureColour(gesture: Gesture, alpha = 0.9): string {
  switch (gesture) {
    case 'pointing': return `rgba(233, 69, 96, ${alpha})`
    case 'peace':    return `rgba(80, 180, 80, ${alpha})`
    case 'fist':     return `rgba(80, 140, 255, ${alpha})`
    case 'palm':     return `rgba(245, 200, 66, ${alpha})`
    default:         return `rgba(180, 180, 180, ${alpha})`
  }
}

// ---------------------------------------------------------------------------
// PointerOverlayUtil
// ---------------------------------------------------------------------------
const POINTER_RADIUS = 18
const POINTER_PINCH_RADIUS = 12
const MINIMAP_RADIUS = 6

export class GesturePointerOverlayUtil extends OverlayUtil<TLHandPointerOverlay> {
  static override type = 'gesture-vocab-pointer'
  options = { zIndex: 400 }

  isActive(): boolean { return handPointerAtom.get().visible }

  getOverlays(): TLHandPointerOverlay[] {
    const { x, y, pinching, gesture } = handPointerAtom.get()
    return [{ id: 'gesture-vocab-pointer:tip', type: 'gesture-vocab-pointer', props: { x, y, pinching, gesture } }]
  }

  render(ctx: CanvasRenderingContext2D, overlays: TLHandPointerOverlay[]): void {
    for (const o of overlays) {
      _drawPointer(ctx, o.props.x, o.props.y, o.props.pinching, o.props.gesture, POINTER_RADIUS, POINTER_PINCH_RADIUS)
    }
  }

  renderMinimap(ctx: CanvasRenderingContext2D, overlays: TLHandPointerOverlay[], zoom: number): void {
    const r = MINIMAP_RADIUS / zoom
    for (const o of overlays) {
      _drawPointer(ctx, o.props.x, o.props.y, o.props.pinching, o.props.gesture, r, r * 0.67)
    }
  }
}

function _drawPointer(
  ctx: CanvasRenderingContext2D,
  x: number, y: number,
  pinching: boolean,
  gesture: Gesture,
  pointingRadius: number,
  pinchingRadius: number,
): void {
  ctx.save()
  ctx.beginPath()
  const colour = gestureColour(gesture)
  const colourFaint = gestureColour(gesture, 0.35)

  if (pinching) {
    const r = pinchingRadius
    ctx.arc(x, y, r, 0, Math.PI * 2)
    ctx.fillStyle = colour
    ctx.fill()
    ctx.strokeStyle = 'rgba(255,255,255,0.9)'
    ctx.lineWidth = Math.max(1, r * 0.12)
    ctx.stroke()
  } else {
    const r = pointingRadius
    ctx.arc(x, y, r, 0, Math.PI * 2)
    ctx.strokeStyle = colour
    ctx.lineWidth = Math.max(1, r * 0.15)
    ctx.stroke()
    ctx.fillStyle = colourFaint
    ctx.fill()
    ctx.beginPath()
    ctx.arc(x, y, Math.max(1, r * 0.18), 0, Math.PI * 2)
    ctx.fillStyle = colour
    ctx.fill()
  }

  ctx.restore()
}

// ---------------------------------------------------------------------------
// Gesture classifiers
// ---------------------------------------------------------------------------
type Lm = { x: number; y: number; z: number }

function fingerUp(lms: Lm[], tip: number, pip: number): boolean {
  return lms[tip].y < lms[pip].y
}

function allFingersUp(lms: Lm[]): boolean {
  return (
    fingerUp(lms, INDEX_TIP, INDEX_PIP) &&
    fingerUp(lms, MIDDLE_TIP, MIDDLE_PIP) &&
    fingerUp(lms, RING_TIP, RING_PIP) &&
    fingerUp(lms, PINKY_TIP, PINKY_PIP)
  )
}

function allFingersClosed(lms: Lm[]): boolean {
  return (
    !fingerUp(lms, INDEX_TIP, INDEX_PIP) &&
    !fingerUp(lms, MIDDLE_TIP, MIDDLE_PIP) &&
    !fingerUp(lms, RING_TIP, RING_PIP) &&
    !fingerUp(lms, PINKY_TIP, PINKY_PIP)
  )
}

function thumbExtended(lms: Lm[]): boolean {
  const thumbTip = lms[THUMB_TIP]
  const thumbIP = lms[THUMB_IP]
  const indexMCP = lms[INDEX_MCP]
  return Math.abs(thumbTip.x - indexMCP.x) > Math.abs(thumbIP.x - indexMCP.x) * 0.6
}

/**
 * Classify the current hand pose.
 * Priority: fist > palm > peace > pointing > unknown
 */
function classifyGesture(lms: Lm[], pinching: boolean): Gesture {
  if (allFingersClosed(lms) && !pinching) return 'fist'
  if (allFingersUp(lms) && thumbExtended(lms)) return 'palm'
  if (
    fingerUp(lms, INDEX_TIP, INDEX_PIP) &&
    fingerUp(lms, MIDDLE_TIP, MIDDLE_PIP) &&
    !fingerUp(lms, RING_TIP, RING_PIP) &&
    !fingerUp(lms, PINKY_TIP, PINKY_PIP)
  ) return 'peace'
  if (
    fingerUp(lms, INDEX_TIP, INDEX_PIP) &&
    !fingerUp(lms, MIDDLE_TIP, MIDDLE_PIP) &&
    !fingerUp(lms, RING_TIP, RING_PIP) &&
    !fingerUp(lms, PINKY_TIP, PINKY_PIP)
  ) return 'pointing'
  return 'unknown'
}

// ---------------------------------------------------------------------------
// Wave detector
// ---------------------------------------------------------------------------
class WaveDetector {
  private xHistory: { x: number; t: number }[] = []
  private reversals = 0
  private lastDirection: number | null = null

  reset() {
    this.xHistory = []
    this.reversals = 0
    this.lastDirection = null
  }

  update(x: number, t: number): boolean {
    this.xHistory.push({ x, t })
    const cutoff = t - WAVE_WINDOW_MS
    this.xHistory = this.xHistory.filter((s) => s.t >= cutoff)

    if (this.xHistory.length < 2) return false

    const prev = this.xHistory[this.xHistory.length - 2].x
    const diff = x - prev
    if (Math.abs(diff) < WAVE_EXCURSION / 20) return false

    const direction = diff > 0 ? 1 : -1
    if (this.lastDirection !== null && direction !== this.lastDirection) {
      this.reversals++
    }
    this.lastDirection = direction

    if (this.reversals >= WAVE_REVERSALS) {
      this.reversals = 0
      this.lastDirection = null
      this.xHistory = []
      return true
    }
    return false
  }
}

// ---------------------------------------------------------------------------
// GestureVocabController
// ---------------------------------------------------------------------------
interface GestureVocabControllerProps {
  containerRef: React.RefObject<HTMLDivElement | null>
}

function GestureVocabController({ containerRef }: GestureVocabControllerProps) {
  const editor = useEditor()
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const rafRef = useRef<number | null>(null)
  const landmarkerRef = useRef<HandLandmarker | null>(null)

  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [errorMsg, setErrorMsg] = useState('')
  const [currentGesture, setCurrentGesture] = useState<Gesture>('unknown')
  const [toast, setToast] = useState<string | null>(null)

  const isPinchedRef = useRef(false)
  const activeModeRef = useRef<'draw' | 'erase'>('draw')

  const peaceFrameCountRef = useRef(0)
  const fistFrameCountRef = useRef(0)
  const lastFistTimeRef = useRef(0)

  const palmGestureStartRef = useRef<number | null>(null)
  const lastDarkModeToggleRef = useRef(0)
  const [palmProgress, setPalmProgress] = useState(0)

  const waveDetectorRef = useRef(new WaveDetector())
  const lastWaveTimeRef = useRef(0)

  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const showToast = useCallback((msg: string) => {
    setToast(msg)
    if (toastTimerRef.current !== null) clearTimeout(toastTimerRef.current)
    toastTimerRef.current = setTimeout(() => {
      setToast(null)
      toastTimerRef.current = null
    }, TOAST_DURATION_MS)
  }, [])

  useEffect(() => {
    tlenvReactive.set({ ...tlenvReactive.get(), isCoarsePointer: true })
    let cancelled = false

    async function init() {
      try {
        const vision = await FilesetResolver.forVisionTasks(
          'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.35/wasm'
        )
        const landmarker = await HandLandmarker.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath:
              'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
            delegate: 'GPU',
          },
          runningMode: 'VIDEO',
          numHands: 1,
        })
        if (cancelled) { landmarker.close(); return }
        landmarkerRef.current = landmarker

        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
        })
        if (cancelled) { stream.getTracks().forEach((t) => t.stop()); return }

        const video = videoRef.current!
        video.srcObject = stream
        await new Promise<void>((res) => { video.onloadeddata = () => res() })
        await video.play()
        if (cancelled) { stream.getTracks().forEach((t) => t.stop()); return }

        setStatus('ready')

        let lastTs = -1
        function detect() {
          if (cancelled) return
          const now = performance.now()
          if (now <= lastTs) { rafRef.current = requestAnimationFrame(detect); return }
          lastTs = now
          const result: HandLandmarkerResult = landmarkerRef.current!.detectForVideo(video, now)
          processResult(result, now)
          rafRef.current = requestAnimationFrame(detect)
        }
        rafRef.current = requestAnimationFrame(detect)
      } catch (e) {
        if (!cancelled) {
          console.error('[GestureVocab] init error:', e)
          setErrorMsg(String(e))
          setStatus('error')
        }
      }
    }

    init()

    return () => {
      cancelled = true
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current)
      if (landmarkerRef.current) { landmarkerRef.current.close(); landmarkerRef.current = null }
      const video = videoRef.current
      if (video?.srcObject) {
        ;(video.srcObject as MediaStream).getTracks().forEach((t) => t.stop())
        video.srcObject = null
      }
      handPointerAtom.set({ visible: false, x: 0, y: 0, pinching: false, gesture: 'unknown' })
      tlenvReactive.set({ ...tlenvReactive.get(), isCoarsePointer: false })
      if (toastTimerRef.current !== null) clearTimeout(toastTimerRef.current)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function processResult(result: HandLandmarkerResult, now: number) {
    const container = containerRef.current
    if (!container) return

    const rect = container.getBoundingClientRect()
    const W = rect.width
    const H = rect.height

    if (result.landmarks.length === 0) {
      handPointerAtom.set({ visible: false, x: 0, y: 0, pinching: false, gesture: 'unknown' })
      if (isPinchedRef.current) {
        isPinchedRef.current = false
        editor.dispatch({
          type: 'pointer', name: 'pointer_up', target: 'canvas', button: 0,
          isPen: false, pointerId: 1, point: editor.inputs.currentPagePoint,
          shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, accelKey: false,
        })
      }
      peaceFrameCountRef.current = 0
      fistFrameCountRef.current = 0
      palmGestureStartRef.current = null
      setPalmProgress(0)
      waveDetectorRef.current.reset()
      setCurrentGesture('unknown')
      return
    }

    const landmarks = result.landmarks[0]
    const indexTip = landmarks[INDEX_TIP]
    const thumbTip = landmarks[THUMB_TIP]

    const screenX = (1 - indexTip.x) * W
    const screenY = indexTip.y * H
    const mirroredX = 1 - indexTip.x

    const dx = indexTip.x - thumbTip.x
    const dy = indexTip.y - thumbTip.y
    const dist = Math.sqrt(dx * dx + dy * dy)
    const pinching = dist < PINCH_THRESHOLD

    const gesture = classifyGesture(landmarks, pinching)
    setCurrentGesture(gesture)

    const point = { x: screenX, y: screenY }
    const pagePoint = editor.screenToPage(point)
    handPointerAtom.set({ visible: true, x: pagePoint.x, y: pagePoint.y, pinching, gesture })

    // --- Peace sign -> Eraser ---
    if (gesture === 'peace') {
      peaceFrameCountRef.current++
      if (peaceFrameCountRef.current === PEACE_FRAMES_REQUIRED && activeModeRef.current !== 'erase') {
        activeModeRef.current = 'erase'
        editor.setCurrentTool('eraser')
        showToast('✌️ Eraser activated')
      }
    } else {
      if (peaceFrameCountRef.current >= PEACE_FRAMES_REQUIRED && gesture === 'pointing' && activeModeRef.current !== 'draw') {
        activeModeRef.current = 'draw'
        editor.setCurrentTool('draw')
        showToast('☝️ Draw mode')
      }
      peaceFrameCountRef.current = 0
    }

    // --- Fist -> Undo ---
    if (gesture === 'fist') {
      fistFrameCountRef.current++
      if (fistFrameCountRef.current === FIST_FRAMES_REQUIRED && now - lastFistTimeRef.current > FIST_COOLDOWN_MS) {
        lastFistTimeRef.current = now
        editor.undo()
        showToast('✊ Undo!')
      }
    } else {
      fistFrameCountRef.current = 0
    }

    // --- Open palm (hold) -> toggle dark mode ---
    const cooldownExpired = now - lastDarkModeToggleRef.current > DARK_MODE_COOLDOWN_MS
    if (gesture === 'palm' && cooldownExpired) {
      if (palmGestureStartRef.current === null) {
        palmGestureStartRef.current = now
        setPalmProgress(0)
      } else {
        const elapsed = now - palmGestureStartRef.current
        const progress = Math.min(elapsed / DARK_MODE_HOLD_MS, 1)
        setPalmProgress(progress)
        if (elapsed >= DARK_MODE_HOLD_MS) {
          const isDark = editor.user.getIsDarkMode()
          editor.user.updateUserPreferences({ colorScheme: isDark ? 'light' : 'dark' })
          lastDarkModeToggleRef.current = now
          palmGestureStartRef.current = null
          setPalmProgress(0)
          showToast(isDark ? '☀️ Light mode' : '🌙 Dark mode')
        }
      }
    } else if (gesture !== 'palm') {
      if (palmGestureStartRef.current !== null) {
        palmGestureStartRef.current = null
        setPalmProgress(0)
      }
    }

    // --- Wave (palm waggle) -> clear canvas ---
    if (gesture === 'palm' && now - lastWaveTimeRef.current > WAVE_COOLDOWN_MS) {
      const waved = waveDetectorRef.current.update(mirroredX, now)
      if (waved) {
        lastWaveTimeRef.current = now
        palmGestureStartRef.current = null
        setPalmProgress(0)
        const allShapeIds = Array.from(editor.getCurrentPageShapeIds())
        if (allShapeIds.length > 0) {
          editor.deleteShapes(allShapeIds)
          showToast('👋 Canvas cleared!')
        } else {
          showToast('👋 Nothing to clear')
        }
      }
    } else if (gesture !== 'palm') {
      waveDetectorRef.current.reset()
    }

    // --- Pointer events (draw / erase mode) ---
    const pointerActive = gesture === 'pointing' || gesture === 'peace' || gesture === 'unknown'

    if (pointerActive) {
      editor.dispatch({
        type: 'pointer', name: 'pointer_move', target: 'canvas', button: 0,
        isPen: false, pointerId: 1, point,
        shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, accelKey: false,
      })
      if (pinching && !isPinchedRef.current) {
        isPinchedRef.current = true
        editor.dispatch({
          type: 'pointer', name: 'pointer_down', target: 'canvas', button: 0,
          isPen: false, pointerId: 1, point,
          shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, accelKey: false,
        })
      } else if (!pinching && isPinchedRef.current) {
        isPinchedRef.current = false
        editor.dispatch({
          type: 'pointer', name: 'pointer_up', target: 'canvas', button: 0,
          isPen: false, pointerId: 1, point,
          shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, accelKey: false,
        })
      }
    } else {
      if (isPinchedRef.current) {
        isPinchedRef.current = false
        editor.dispatch({
          type: 'pointer', name: 'pointer_up', target: 'canvas', button: 0,
          isPen: false, pointerId: 1, point,
          shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, accelKey: false,
        })
      }
    }
  }

  const gestureLabel: Record<Gesture, string> = {
    pointing: '☝️ Pointing',
    peace:    '✌️ Peace → Erase',
    fist:     '✊ Fist → Undo',
    palm:     '🖐️ Palm → Dark mode / 👋 Wave → Clear',
    unknown:  '',
  }

  const gestureHintColour: Record<Gesture, string> = {
    pointing: '#e94560',
    peace:    '#50b450',
    fist:     '#508eff',
    palm:     '#f5c842',
    unknown:  '#444',
  }

  return (
    <>
      {toast !== null && (
        <div
          style={{
            position: 'absolute',
            top: 24,
            left: '50%',
            transform: 'translateX(-50%)',
            background: 'rgba(0,0,0,0.82)',
            color: '#fff',
            fontSize: 16,
            fontWeight: 700,
            borderRadius: 10,
            padding: '10px 26px',
            zIndex: 600,
            pointerEvents: 'none',
            whiteSpace: 'nowrap',
            boxShadow: '0 4px 18px rgba(0,0,0,0.45)',
            letterSpacing: '0.02em',
          }}
        >
          {toast}
        </div>
      )}

      {/* Gesture legend (top-left) */}
      <div
        style={{
          position: 'absolute',
          top: 12,
          left: 12,
          background: 'rgba(0,0,0,0.7)',
          color: '#fff',
          fontSize: 13,
          borderRadius: 10,
          padding: '10px 16px',
          zIndex: 500,
          pointerEvents: 'none',
          lineHeight: 1.8,
        }}
      >
        <div style={{ fontWeight: 700, marginBottom: 4, fontSize: 14 }}>Gesture Vocabulary</div>
        <div><span style={{ color: '#e94560' }}>☝️ Pointing + pinch</span> — Draw</div>
        <div><span style={{ color: '#50b450' }}>✌️ Peace sign</span> — Eraser</div>
        <div><span style={{ color: '#508eff' }}>✊ Fist</span> — Undo</div>
        <div><span style={{ color: '#f5c842' }}>🖐️ Open palm (hold)</span> — Toggle dark mode</div>
        <div><span style={{ color: '#f5c842' }}>👋 Wave (palm waggle)</span> — Clear canvas</div>
      </div>

      {/* Camera preview */}
      <div
        style={{
          position: 'absolute',
          bottom: 16,
          right: 16,
          width: 200,
          height: 150,
          borderRadius: 8,
          overflow: 'hidden',
          border: `2px solid ${gestureHintColour[currentGesture]}`,
          boxShadow: '0 2px 12px rgba(0,0,0,0.4)',
          zIndex: 500,
          background: '#111',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          transition: 'border-color 0.15s ease',
        }}
      >
        {status === 'loading' && (
          <span style={{ color: '#ccc', fontSize: 11, textAlign: 'center', padding: 8 }}>
            Loading hand tracker…
          </span>
        )}
        {status === 'error' && (
          <span style={{ color: '#f55', fontSize: 10, textAlign: 'center', padding: 8 }}>
            {errorMsg || 'Camera / model error'}
          </span>
        )}

        <video
          ref={videoRef}
          style={{
            position: 'absolute',
            inset: 0,
            width: '100%',
            height: '100%',
            objectFit: 'cover',
            transform: 'scaleX(-1)',
            display: status === 'ready' ? 'block' : 'none',
          }}
          playsInline
          muted
        />

        {status === 'ready' && currentGesture !== 'unknown' && (
          <div
            style={{
              position: 'absolute',
              bottom: 6,
              left: 0,
              right: 0,
              textAlign: 'center',
              color: gestureHintColour[currentGesture],
              fontSize: 11,
              fontWeight: 700,
              pointerEvents: 'none',
              textShadow: '0 1px 4px rgba(0,0,0,0.9)',
              letterSpacing: '0.02em',
            }}
          >
            {gestureLabel[currentGesture]}
          </div>
        )}

        {palmProgress > 0 && (
          <svg
            style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }}
            viewBox="0 0 200 150"
          >
            <circle cx={100} cy={75} r={36} fill="none" stroke="rgba(255,255,255,0.2)" strokeWidth={5} />
            <circle
              cx={100} cy={75} r={36} fill="none"
              stroke="#f5c842"
              strokeWidth={5}
              strokeLinecap="round"
              strokeDasharray={`${palmProgress * 226.2} 226.2`}
              transform="rotate(-90 100 75)"
            />
            <text x={100} y={82} textAnchor="middle" fontSize={22} fill="rgba(255,255,255,0.85)">🖐️</text>
          </svg>
        )}
      </div>

      {/* Status badge */}
      <div
        style={{
          position: 'absolute',
          bottom: 176,
          right: 16,
          background: 'rgba(0,0,0,0.65)',
          color: status === 'ready' ? '#7fff7f' : status === 'error' ? '#f55' : '#aaa',
          fontSize: 11,
          borderRadius: 6,
          padding: '4px 10px',
          zIndex: 500,
          pointerEvents: 'none',
          whiteSpace: 'nowrap',
        }}
      >
        {status === 'loading' && '⏳ Initialising…'}
        {status === 'ready' && '✋ Gesture tracking active'}
        {status === 'error' && '⚠ Hand tracking unavailable'}
      </div>
    </>
  )
}

// ---------------------------------------------------------------------------
// Page component
// ---------------------------------------------------------------------------
const overlayUtils = [...defaultOverlayUtils, GesturePointerOverlayUtil] as const

export default function GestureVocabPage() {
  const containerRef = useRef<HTMLDivElement | null>(null)

  return (
    <div ref={containerRef} style={{ width: '100%', height: '100%', position: 'relative' }}>
      <Tldraw store={store} overlayUtils={overlayUtils}>
        <GestureVocabController containerRef={containerRef} />
      </Tldraw>
    </div>
  )
}
