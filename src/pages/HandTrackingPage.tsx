/**
 * HandTrackingPage – uses @mediapipe/tasks-vision HandLandmarker to track
 * the right index finger tip as a coarse pointer inside a tldraw canvas.
 *
 * Behaviour:
 *  - The right index finger tip (landmark 8) drives `pointer_move` events.
 *  - Pinching index tip + thumb tip (landmarks 8 & 4, normalised distance
 *    below PINCH_THRESHOLD) fires `pointer_down`; releasing fires `pointer_up`.
 *  - **Open-palm gesture** (all 4 fingers extended, not pinching): hold for
 *    DARK_MODE_HOLD_MS to toggle tldraw dark mode. A progress arc fills on the
 *    camera preview and a toast confirms the change.
 *
 * The webcam feed is shown in a small mirrored overlay so the user can see
 * themselves. Landmark x coordinates are flipped (1 - x) to match the mirror.
 *
 * A PointerOverlayUtil renders a visual cursor (ring when pointing, filled dot
 * when pinching) on both the main canvas and the minimap.
 */

import { useEffect, useRef, useState } from 'react'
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

// Hand landmark indices (MediaPipe convention)
const INDEX_TIP = 8
const THUMB_TIP = 4

// Finger landmark indices for open-palm detection.
// Each entry is [TIP, PIP] – tip must be above PIP (lower y) for the finger
// to be considered extended.  MediaPipe y increases downward.
const FINGER_TIP_PIP: [number, number][] = [
  [8, 6],   // index
  [12, 10], // middle
  [16, 14], // ring
  [20, 18], // pinky
]
// Thumb IP joint used for thumb-extended heuristic
const THUMB_IP = 3

// Distance threshold (in normalised [0,1] units) to consider a pinch active.
// ~0.07 ≈ 7% of frame width, roughly the gap when fingers visually touch.
const PINCH_THRESHOLD = 0.07

// Open-palm gesture: how long (ms) to hold before toggling dark mode
const DARK_MODE_HOLD_MS = 700

// Cooldown after toggling (ms) before it can trigger again
const DARK_MODE_COOLDOWN_MS = 1500

// Toast auto-dismiss duration (ms)
const TOAST_DURATION_MS = 1800

// Persistent store so canvas state survives tab navigation
const store = createTLStore({
  shapeUtils: [...defaultShapeUtils],
  bindingUtils: [...defaultBindingUtils],
})

// ---------------------------------------------------------------------------
// Shared reactive atom – updated by HandTrackingController, consumed by
// PointerOverlayUtil.  Page-space coordinates so the overlay renders correctly
// at any zoom level.
// ---------------------------------------------------------------------------

interface HandPointerState {
  /** Whether a right hand is currently detected */
  visible: boolean
  /** Index-finger-tip position in page coordinates */
  x: number
  y: number
  /** True when a pinch (index + thumb close together) is detected */
  pinching: boolean
}

const handPointerAtom = atom<HandPointerState>('handPointer', {
  visible: false,
  x: 0,
  y: 0,
  pinching: false,
})

// ---------------------------------------------------------------------------
// TLOverlay type for the hand pointer
// ---------------------------------------------------------------------------

interface TLHandPointerOverlay extends TLOverlay {
  type: 'hand-pointer'
  props: {
    x: number
    y: number
    pinching: boolean
  }
}

// ---------------------------------------------------------------------------
// PointerOverlayUtil – renders the hand-pointer on the main canvas and minimap
// ---------------------------------------------------------------------------

const POINTER_RADIUS = 18       // canvas radius (page units, scales with zoom)
const POINTER_PINCH_RADIUS = 12 // smaller radius when pinching
const MINIMAP_RADIUS = 6        // desired pixel radius on minimap

export class PointerOverlayUtil extends OverlayUtil<TLHandPointerOverlay> {
  static override type = 'hand-pointer'

  options = {
    // Paint on top of everything built-in (which uses up to ~300)
    zIndex: 400,
  }

  isActive(): boolean {
    return handPointerAtom.get().visible
  }

  getOverlays(): TLHandPointerOverlay[] {
    const { x, y, pinching } = handPointerAtom.get()
    return [
      {
        id: 'hand-pointer:tip',
        type: 'hand-pointer',
        props: { x, y, pinching },
      },
    ]
  }

  render(ctx: CanvasRenderingContext2D, overlays: TLHandPointerOverlay[]): void {
    for (const overlay of overlays) {
      const { x, y, pinching } = overlay.props
      _drawPointer(ctx, x, y, pinching, POINTER_RADIUS, POINTER_PINCH_RADIUS)
    }
  }

  renderMinimap(
    ctx: CanvasRenderingContext2D,
    overlays: TLHandPointerOverlay[],
    zoom: number
  ): void {
    // The context is already in page space. We convert our desired pixel radius
    // into page units so the dot is a consistent size on screen.
    const r = MINIMAP_RADIUS / zoom

    for (const overlay of overlays) {
      const { x, y, pinching } = overlay.props
      _drawPointer(ctx, x, y, pinching, r, r * 0.67)
    }
  }
}

/**
 * Draw a single pointer indicator at (x, y) in the current context space.
 *
 * States:
 *  - Pointing (not pinching): hollow ring with a small centre dot –
 *    indicates the finger is hovering but not "pressing".
 *  - Pinching: solid filled circle – indicates a click / drag is active.
 */
function _drawPointer(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  pinching: boolean,
  pointingRadius: number,
  pinchingRadius: number
): void {
  ctx.save()
  ctx.beginPath()

  if (pinching) {
    // Filled dot — active / pressed state
    const r = pinchingRadius
    ctx.arc(x, y, r, 0, Math.PI * 2)
    ctx.fillStyle = 'rgba(233, 69, 96, 0.85)'
    ctx.fill()
    // Thin white ring for contrast
    ctx.strokeStyle = 'rgba(255,255,255,0.9)'
    ctx.lineWidth = Math.max(1, r * 0.12)
    ctx.stroke()
  } else {
    // Hollow ring — hovering / pointing state
    const r = pointingRadius
    ctx.arc(x, y, r, 0, Math.PI * 2)
    ctx.strokeStyle = 'rgba(233, 69, 96, 0.9)'
    ctx.lineWidth = Math.max(1, r * 0.15)
    ctx.stroke()
    // Small filled centre dot
    ctx.beginPath()
    ctx.arc(x, y, Math.max(1, r * 0.18), 0, Math.PI * 2)
    ctx.fillStyle = 'rgba(233, 69, 96, 0.9)'
    ctx.fill()
  }

  ctx.restore()
}

// ---------------------------------------------------------------------------
// Open-palm gesture detection
// ---------------------------------------------------------------------------

/**
 * Returns true when all 4 fingers are extended (fingertip above its PIP joint
 * in y) and the hand is not pinching.  This is the "open palm / wave" gesture
 * the user holds to toggle dark mode.
 *
 * MediaPipe y increases downward, so "tip above PIP" means tip.y < pip.y.
 */
function isOpenPalm(
  landmarks: { x: number; y: number; z: number }[],
  pinching: boolean
): boolean {
  if (pinching) return false

  // All 4 fingers must be clearly extended
  for (const [tip, pip] of FINGER_TIP_PIP) {
    if (landmarks[tip].y >= landmarks[pip].y) return false
  }

  // Thumb extended: tip (4) further from index MCP (5) than IP joint (3) is
  const thumbTip = landmarks[THUMB_TIP]
  const thumbIP = landmarks[THUMB_IP]
  const indexMCP = landmarks[5]
  const thumbExtended =
    Math.abs(thumbTip.x - indexMCP.x) > Math.abs(thumbIP.x - indexMCP.x) * 0.6
  if (!thumbExtended) return false

  return true
}

// ---------------------------------------------------------------------------
// HandTrackingController – inner component that runs inside the Tldraw tree
// so it can call useEditor().
// ---------------------------------------------------------------------------

interface HandTrackingControllerProps {
  containerRef: React.RefObject<HTMLDivElement | null>
}

function HandTrackingController({ containerRef }: HandTrackingControllerProps) {
  const editor = useEditor()
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const rafRef = useRef<number | null>(null)
  const landmarkerRef = useRef<HandLandmarker | null>(null)
  const isPinchedRef = useRef(false)
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [errorMsg, setErrorMsg] = useState('')

  // Dark-mode gesture state
  const palmGestureStartRef = useRef<number | null>(null) // timestamp when palm gesture started
  const lastToggleTimeRef = useRef<number>(0)             // timestamp of last toggle (for cooldown)
  const [palmProgress, setPalmProgress] = useState(0)    // 0..1 arc fill on camera preview
  const [toast, setToast] = useState<string | null>(null) // brief confirmation message
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    // Tell tldraw to use wider coarse-pointer hit areas, which suits the
    // imprecision of hand tracking (same heuristic as touch/stylus devices).
    tlenvReactive.set({ ...tlenvReactive.get(), isCoarsePointer: true })

    let cancelled = false

    async function init() {
      try {
        // 1. Resolve the MediaPipe WASM fileset from jsDelivr CDN.
        //    This avoids copying WASM files into /public.
        const vision = await FilesetResolver.forVisionTasks(
          'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.35/wasm'
        )

        // 2. Create the HandLandmarker for live video.
        const landmarker = await HandLandmarker.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath:
              'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
            delegate: 'GPU',
          },
          runningMode: 'VIDEO',
          numHands: 2,
        })

        if (cancelled) { landmarker.close(); return }
        landmarkerRef.current = landmarker

        // 3. Request webcam access.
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

        // 4. Run inference on every animation frame.
        let lastTs = -1
        function detect() {
          if (cancelled) return
          const now = performance.now()
          // MediaPipe requires strictly increasing timestamps.
          if (now <= lastTs) {
            rafRef.current = requestAnimationFrame(detect)
            return
          }
          lastTs = now

          const result: HandLandmarkerResult = landmarkerRef.current!.detectForVideo(video, now)
          processResult(result, now)
          rafRef.current = requestAnimationFrame(detect)
        }
        rafRef.current = requestAnimationFrame(detect)
      } catch (e) {
        if (!cancelled) {
          console.error('[HandTracking] init error:', e)
          setErrorMsg(String(e))
          setStatus('error')
        }
      }
    }

    init()

    return () => {
      cancelled = true
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current)
      if (landmarkerRef.current) {
        landmarkerRef.current.close()
        landmarkerRef.current = null
      }
      const video = videoRef.current
      if (video?.srcObject) {
        ;(video.srcObject as MediaStream).getTracks().forEach((t) => t.stop())
        video.srcObject = null
      }
      // Hide the overlay pointer when the controller unmounts
      handPointerAtom.set({ visible: false, x: 0, y: 0, pinching: false })
      // Restore default pointer environment
      tlenvReactive.set({ ...tlenvReactive.get(), isCoarsePointer: false })
      // Clear any pending toast timer
      if (toastTimerRef.current !== null) clearTimeout(toastTimerRef.current)
    }
    // editor is stable for the component lifetime; safe to omit from deps.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /** Show a brief toast message and auto-dismiss it after TOAST_DURATION_MS. */
  function showToast(msg: string) {
    setToast(msg)
    if (toastTimerRef.current !== null) clearTimeout(toastTimerRef.current)
    toastTimerRef.current = setTimeout(() => {
      setToast(null)
      toastTimerRef.current = null
    }, TOAST_DURATION_MS)
  }

  /**
   * Translate a HandLandmarkerResult into tldraw pointer events and update
   * the handPointerAtom so the PointerOverlayUtil can render the cursor.
   * Also detects the open-palm gesture to toggle dark mode.
   */
  function processResult(result: HandLandmarkerResult, now: number) {
    const container = containerRef.current
    if (!container) return

    const rect = container.getBoundingClientRect()
    const W = rect.width
    const H = rect.height

    // Find the user's right hand.  MediaPipe's "Right"/"Left" labels are from
    // the model's (camera's) perspective.  Because we display the feed mirrored
    // (CSS scaleX(-1)), the model's "Right" == the user's right hand on-screen.
    let rightHandIdx = -1
    for (let i = 0; i < result.handedness.length; i++) {
      if (result.handedness[i].some((c) => c.categoryName === 'Right')) {
        rightHandIdx = i
        break
      }
    }

    if (rightHandIdx === -1) {
      // No right hand detected – hide overlay and cancel any active pinch drag.
      handPointerAtom.set({ visible: false, x: 0, y: 0, pinching: false })
      if (isPinchedRef.current) {
        isPinchedRef.current = false
        editor.dispatch({
          type: 'pointer',
          name: 'pointer_up',
          target: 'canvas',
          button: 0,
          isPen: false,
          pointerId: 1,
          point: editor.inputs.currentPagePoint,
          shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, accelKey: false,
        })
      }
      // Reset palm gesture state when the hand leaves frame
      palmGestureStartRef.current = null
      setPalmProgress(0)
      return
    }

    const landmarks = result.landmarks[rightHandIdx]
    const indexTip = landmarks[INDEX_TIP]
    const thumbTip = landmarks[THUMB_TIP]

    // Mirror x so the on-screen pointer matches the mirrored video preview.
    const screenX = (1 - indexTip.x) * W
    const screenY = indexTip.y * H

    // Euclidean distance in normalised [0,1] space.
    const dx = indexTip.x - thumbTip.x
    const dy = indexTip.y - thumbTip.y
    const dist = Math.sqrt(dx * dx + dy * dy)
    const pinching = dist < PINCH_THRESHOLD

    const point = { x: screenX, y: screenY }

    // Convert screen-space → page-space for the overlay util.
    const pagePoint = editor.screenToPage(point)
    handPointerAtom.set({
      visible: true,
      x: pagePoint.x,
      y: pagePoint.y,
      pinching,
    })

    // -----------------------------------------------------------------------
    // Open-palm → dark mode toggle
    // -----------------------------------------------------------------------
    const palmOpen = isOpenPalm(landmarks, pinching)
    const cooldownExpired = now - lastToggleTimeRef.current > DARK_MODE_COOLDOWN_MS

    if (palmOpen && cooldownExpired) {
      if (palmGestureStartRef.current === null) {
        // Gesture just started; begin timing
        palmGestureStartRef.current = now
        setPalmProgress(0)
      } else {
        const elapsed = now - palmGestureStartRef.current
        const progress = Math.min(elapsed / DARK_MODE_HOLD_MS, 1)
        setPalmProgress(progress)

        if (elapsed >= DARK_MODE_HOLD_MS) {
          // Trigger! Toggle dark mode.
          const isDark = editor.user.getIsDarkMode()
          editor.user.updateUserPreferences({
            colorScheme: isDark ? 'light' : 'dark',
          })
          lastToggleTimeRef.current = now
          palmGestureStartRef.current = null
          setPalmProgress(0)
          showToast(isDark ? '☀️ Light mode' : '🌙 Dark mode')
        }
      }
    } else {
      // Gesture not active — reset
      if (palmGestureStartRef.current !== null) {
        palmGestureStartRef.current = null
        setPalmProgress(0)
      }
    }

    // -----------------------------------------------------------------------
    // Pointer events (drawing / interaction)
    // -----------------------------------------------------------------------

    // Always send a move event so the cursor tracks the finger tip.
    editor.dispatch({
      type: 'pointer',
      name: 'pointer_move',
      target: 'canvas',
      button: 0,
      isPen: false,
      pointerId: 1,
      point,
      shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, accelKey: false,
    })

    // Transition pinch state.
    if (pinching && !isPinchedRef.current) {
      isPinchedRef.current = true
      editor.dispatch({
        type: 'pointer',
        name: 'pointer_down',
        target: 'canvas',
        button: 0,
        isPen: false,
        pointerId: 1,
        point,
        shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, accelKey: false,
      })
    } else if (!pinching && isPinchedRef.current) {
      isPinchedRef.current = false
      editor.dispatch({
        type: 'pointer',
        name: 'pointer_up',
        target: 'canvas',
        button: 0,
        isPen: false,
        pointerId: 1,
        point,
        shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, accelKey: false,
      })
    }
  }

  return (
    <>
      {/* Toast notification confirming dark mode toggle */}
      {toast !== null && (
        <div
          style={{
            position: 'absolute',
            top: 24,
            left: '50%',
            transform: 'translateX(-50%)',
            background: 'rgba(0,0,0,0.8)',
            color: '#fff',
            fontSize: 15,
            fontWeight: 600,
            borderRadius: 10,
            padding: '10px 22px',
            zIndex: 600,
            pointerEvents: 'none',
            whiteSpace: 'nowrap',
            boxShadow: '0 4px 18px rgba(0,0,0,0.4)',
            letterSpacing: '0.02em',
          }}
        >
          {toast}
        </div>
      )}

      {/* Camera preview – small mirrored window in the bottom-right corner */}
      <div
        style={{
          position: 'absolute',
          bottom: 16,
          right: 16,
          width: 200,
          height: 150,
          borderRadius: 8,
          overflow: 'hidden',
          border: '2px solid #e94560',
          boxShadow: '0 2px 12px rgba(0,0,0,0.4)',
          zIndex: 500,
          background: '#111',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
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

        {/* Video element – always mounted so the ref is valid. Hidden until ready. */}
        <video
          ref={videoRef}
          style={{
            position: 'absolute',
            inset: 0,
            width: '100%',
            height: '100%',
            objectFit: 'cover',
            // Mirror so it looks like a selfie camera to the user.
            transform: 'scaleX(-1)',
            display: status === 'ready' ? 'block' : 'none',
          }}
          playsInline
          muted
        />

        {/* Open-palm hold progress arc – overlaid on the camera preview */}
        {palmProgress > 0 && (
          <svg
            style={{
              position: 'absolute',
              inset: 0,
              width: '100%',
              height: '100%',
              pointerEvents: 'none',
            }}
            viewBox="0 0 200 150"
          >
            {/* Faint background ring */}
            <circle
              cx={100}
              cy={75}
              r={36}
              fill="none"
              stroke="rgba(255,255,255,0.2)"
              strokeWidth={5}
            />
            {/* Yellow progress arc (clockwise from top) */}
            <circle
              cx={100}
              cy={75}
              r={36}
              fill="none"
              stroke="#f5c842"
              strokeWidth={5}
              strokeLinecap="round"
              strokeDasharray={`${palmProgress * 226.2} 226.2`}
              transform="rotate(-90 100 75)"
            />
            {/* Palm emoji hint at centre */}
            <text
              x={100}
              y={82}
              textAnchor="middle"
              fontSize={22}
              fill="rgba(255,255,255,0.85)"
            >
              ✋
            </text>
          </svg>
        )}
      </div>

      {/* Status badge above the preview */}
      <div
        style={{
          position: 'absolute',
          bottom: 176,
          right: 16,
          maxWidth: 'calc(100vw - 32px)',
          background: 'rgba(0,0,0,0.65)',
          color: status === 'ready' ? '#7fff7f' : status === 'error' ? '#f55' : '#aaa',
          fontSize: 11,
          borderRadius: 6,
          padding: '4px 10px',
          zIndex: 500,
          pointerEvents: 'none',
          wordBreak: 'break-word',
        }}
      >
        {status === 'loading' && '⏳ Initialising…'}
        {status === 'ready' && '✋ Hand tracking active · Pinch to draw · Open palm to toggle dark mode'}
        {status === 'error' && '⚠ Hand tracking unavailable'}
      </div>
    </>
  )
}

// ---------------------------------------------------------------------------
// Page component
// ---------------------------------------------------------------------------

// Include all default overlays plus our custom hand-pointer overlay.
const overlayUtils = [...defaultOverlayUtils, PointerOverlayUtil] as const

export default function HandTrackingPage() {
  const containerRef = useRef<HTMLDivElement | null>(null)

  return (
    <div ref={containerRef} style={{ width: '100%', height: '100%', position: 'relative', touchAction: 'none' }}>
      <Tldraw store={store} overlayUtils={overlayUtils}>
        <HandTrackingController containerRef={containerRef} />
      </Tldraw>
    </div>
  )
}
