/**
 * TwoHandZoomPage – two-hand pinch-to-zoom/pan for the tldraw canvas.
 *
 * Behaviour:
 *  ┌──────────────────────────────────────────────────────────────────────┐
 *  │ Hands visible     │ Mode                                             │
 *  ├──────────────────────────────────────────────────────────────────────┤
 *  │ Right hand only   │ Single-hand pointer (index tip → move, pinch    │
 *  │                   │ → click/draw) – same as HandTrackingPage.        │
 *  │ Both hands        │ Two-hand zoom/pan (only when both are pinching)  │
 *  │ pinching          │ spread → zoom in, squeeze → zoom out, translate  │
 *  │                   │ together → pan canvas.                           │
 *  │ Left hand only    │ Idle.                                            │
 *  │ No hands          │ Idle.                                            │
 *  └──────────────────────────────────────────────────────────────────────┘
 *
 * Camera maths (latch-based to avoid drift):
 *   On the first stable two-hand frame we record refSpan, refMid and refCamera.
 *   Every subsequent frame:
 *     zoomDelta = currentSpan / refSpan
 *     newZoom   = clamp(refCamera.z * zoomDelta, MIN_ZOOM, MAX_ZOOM)
 *     panDelta  = currentMid − refMid   (screen pixels)
 *     newX      = refCamera.x − panDelta.x / refCamera.z
 *     newY      = refCamera.y − panDelta.y / refCamera.z
 *   (Dividing by refCamera.z, not newZoom, gives 1:1 trackpad-style panning:
 *   the canvas shifts exactly as many screen pixels as the fingers moved.)
 *
 * Overlay:
 *   Two small circles at each index-finger tip, a dashed connecting line and a
 *   centre label showing the current zoom multiplier (e.g. "×1.4").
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

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const INDEX_TIP = 8
const THUMB_TIP = 4

const PINCH_THRESHOLD = 0.07   // normalised distance for single-hand pinch

const MIN_ZOOM = 0.1
const MAX_ZOOM = 8

/** EMA smoothing factor (0 = no smoothing, 1 = instant). */
const SMOOTHING_ALPHA = 0.25

/**
 * Number of consecutive frames both hands must be visible before we latch
 * the reference state.  Prevents a bad first frame from corrupting the latch.
 */
const LATCH_STABLE_FRAMES = 3

// ---------------------------------------------------------------------------
// Persistent tldraw store
// ---------------------------------------------------------------------------

const store = createTLStore({
  shapeUtils: [...defaultShapeUtils],
  bindingUtils: [...defaultBindingUtils],
})

// ---------------------------------------------------------------------------
// Atoms
// ---------------------------------------------------------------------------

interface HandPointerState {
  visible: boolean
  x: number
  y: number
  pinching: boolean
}

const handPointerAtom = atom<HandPointerState>('twoHandZoom_handPointer', {
  visible: false,
  x: 0,
  y: 0,
  pinching: false,
})

interface TwoHandState {
  active: boolean
  /** Left index tip in page coordinates */
  leftX: number
  leftY: number
  /** Right index tip in page coordinates */
  rightX: number
  rightY: number
  /** Zoom multiplier relative to the latch point, e.g. 1.4 */
  zoomMult: number
}

const twoHandAtom = atom<TwoHandState>('twoHandZoom_twoHand', {
  active: false,
  leftX: 0,
  leftY: 0,
  rightX: 0,
  rightY: 0,
  zoomMult: 1,
})

// ---------------------------------------------------------------------------
// TLOverlay types
// ---------------------------------------------------------------------------

interface TLHandPointerOverlay extends TLOverlay {
  type: 'thz-hand-pointer'
  props: { x: number; y: number; pinching: boolean }
}

interface TLTwoHandOverlay extends TLOverlay {
  type: 'thz-two-hand'
  props: {
    leftX: number; leftY: number
    rightX: number; rightY: number
    zoomMult: number
  }
}

// ---------------------------------------------------------------------------
// PointerOverlayUtil – single-hand cursor (ring / filled dot)
// ---------------------------------------------------------------------------

const POINTER_RADIUS = 18
const POINTER_PINCH_RADIUS = 12
const MINIMAP_RADIUS = 6

export class PointerOverlayUtil extends OverlayUtil<TLHandPointerOverlay> {
  static override type = 'thz-hand-pointer'
  options = { zIndex: 400 }

  isActive(): boolean { return handPointerAtom.get().visible }

  getOverlays(): TLHandPointerOverlay[] {
    const { x, y, pinching } = handPointerAtom.get()
    return [{ id: 'thz-pointer:tip', type: 'thz-hand-pointer', props: { x, y, pinching } }]
  }

  render(ctx: CanvasRenderingContext2D, overlays: TLHandPointerOverlay[]): void {
    for (const o of overlays) {
      drawPointer(ctx, o.props.x, o.props.y, o.props.pinching, POINTER_RADIUS, POINTER_PINCH_RADIUS)
    }
  }

  renderMinimap(ctx: CanvasRenderingContext2D, overlays: TLHandPointerOverlay[], zoom: number): void {
    const r = MINIMAP_RADIUS / zoom
    for (const o of overlays) {
      drawPointer(ctx, o.props.x, o.props.y, o.props.pinching, r, r * 0.67)
    }
  }
}

function drawPointer(
  ctx: CanvasRenderingContext2D,
  x: number, y: number, pinching: boolean,
  pointingRadius: number, pinchingRadius: number
): void {
  ctx.save()
  ctx.beginPath()
  if (pinching) {
    const r = pinchingRadius
    ctx.arc(x, y, r, 0, Math.PI * 2)
    ctx.fillStyle = 'rgba(233, 69, 96, 0.85)'
    ctx.fill()
    ctx.strokeStyle = 'rgba(255,255,255,0.9)'
    ctx.lineWidth = Math.max(1, r * 0.12)
    ctx.stroke()
  } else {
    const r = pointingRadius
    ctx.arc(x, y, r, 0, Math.PI * 2)
    ctx.strokeStyle = 'rgba(233, 69, 96, 0.9)'
    ctx.lineWidth = Math.max(1, r * 0.15)
    ctx.stroke()
    ctx.beginPath()
    ctx.arc(x, y, Math.max(1, r * 0.18), 0, Math.PI * 2)
    ctx.fillStyle = 'rgba(233, 69, 96, 0.9)'
    ctx.fill()
  }
  ctx.restore()
}

// ---------------------------------------------------------------------------
// TwoHandOverlayUtil – line + dots + zoom label for two-hand mode
// ---------------------------------------------------------------------------

const TIP_RADIUS_PAGE = 14   // page-unit radius for the fingertip circles
const MINIMAP_TIP_RADIUS = 4 // desired pixel radius on minimap

export class TwoHandOverlayUtil extends OverlayUtil<TLTwoHandOverlay> {
  static override type = 'thz-two-hand'
  options = { zIndex: 401 }

  isActive(): boolean { return twoHandAtom.get().active }

  getOverlays(): TLTwoHandOverlay[] {
    const { leftX, leftY, rightX, rightY, zoomMult } = twoHandAtom.get()
    return [{
      id: 'thz-two-hand:line',
      type: 'thz-two-hand',
      props: { leftX, leftY, rightX, rightY, zoomMult },
    }]
  }

  render(ctx: CanvasRenderingContext2D, overlays: TLTwoHandOverlay[]): void {
    for (const o of overlays) {
      drawTwoHand(ctx, o.props, TIP_RADIUS_PAGE)
    }
  }

  renderMinimap(ctx: CanvasRenderingContext2D, overlays: TLTwoHandOverlay[], zoom: number): void {
    const r = MINIMAP_TIP_RADIUS / zoom
    for (const o of overlays) {
      drawTwoHandMinimal(ctx, o.props, r)
    }
  }
}

function drawTwoHand(
  ctx: CanvasRenderingContext2D,
  props: TLTwoHandOverlay['props'],
  tipRadius: number
): void {
  const { leftX, leftY, rightX, rightY, zoomMult } = props
  const midX = (leftX + rightX) / 2
  const midY = (leftY + rightY) / 2

  ctx.save()

  // Dashed connecting line
  ctx.beginPath()
  ctx.moveTo(leftX, leftY)
  ctx.lineTo(rightX, rightY)
  ctx.strokeStyle = 'rgba(80, 180, 255, 0.75)'
  ctx.lineWidth = Math.max(1, tipRadius * 0.2)
  ctx.setLineDash([tipRadius * 0.6, tipRadius * 0.4])
  ctx.stroke()
  ctx.setLineDash([])

  // Circles at each fingertip
  for (const [cx, cy] of [[leftX, leftY], [rightX, rightY]] as [number, number][]) {
    ctx.beginPath()
    ctx.arc(cx, cy, tipRadius, 0, Math.PI * 2)
    ctx.fillStyle = 'rgba(80, 180, 255, 0.3)'
    ctx.fill()
    ctx.strokeStyle = 'rgba(80, 180, 255, 0.9)'
    ctx.lineWidth = Math.max(1, tipRadius * 0.15)
    ctx.stroke()
  }

  // Zoom multiplier label at midpoint
  const label = `x${zoomMult.toFixed(2)}`
  const fontSize = Math.max(10, tipRadius * 1.1)
  ctx.font = `bold ${fontSize}px sans-serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  // Shadow / outline for readability
  ctx.strokeStyle = 'rgba(0,0,0,0.7)'
  ctx.lineWidth = Math.max(1, fontSize * 0.25)
  ctx.strokeText(label, midX, midY - tipRadius * 1.8)
  ctx.fillStyle = 'rgba(80, 180, 255, 1)'
  ctx.fillText(label, midX, midY - tipRadius * 1.8)

  ctx.restore()
}

function drawTwoHandMinimal(
  ctx: CanvasRenderingContext2D,
  props: TLTwoHandOverlay['props'],
  tipRadius: number
): void {
  const { leftX, leftY, rightX, rightY } = props
  ctx.save()
  ctx.beginPath()
  ctx.moveTo(leftX, leftY)
  ctx.lineTo(rightX, rightY)
  ctx.strokeStyle = 'rgba(80, 180, 255, 0.6)'
  ctx.lineWidth = tipRadius * 0.5
  ctx.stroke()
  for (const [cx, cy] of [[leftX, leftY], [rightX, rightY]] as [number, number][]) {
    ctx.beginPath()
    ctx.arc(cx, cy, tipRadius, 0, Math.PI * 2)
    ctx.fillStyle = 'rgba(80, 180, 255, 0.85)'
    ctx.fill()
  }
  ctx.restore()
}

// ---------------------------------------------------------------------------
// Helper types
// ---------------------------------------------------------------------------

interface Vec2 { x: number; y: number }

interface LatchState {
  refSpan: number
  refMid: Vec2     // screen pixels
  refCamera: { x: number; y: number; z: number }
  /** EMA-smoothed span */
  smoothedSpan: number
  /** EMA-smoothed mid */
  smoothedMid: Vec2
}

// ---------------------------------------------------------------------------
// TwoHandZoomController – inner component living inside the Tldraw tree
// ---------------------------------------------------------------------------

interface TwoHandZoomControllerProps {
  containerRef: React.RefObject<HTMLDivElement | null>
}

function TwoHandZoomController({ containerRef }: TwoHandZoomControllerProps) {
  const editor = useEditor()
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const rafRef = useRef<number | null>(null)
  const landmarkerRef = useRef<HandLandmarker | null>(null)

  // Single-hand mode state
  const isPinchedRef = useRef(false)

  // Two-hand mode state
  const latchRef = useRef<LatchState | null>(null)
  const stableFramesRef = useRef(0)

  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [errorMsg, setErrorMsg] = useState('')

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
          numHands: 2,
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
          processResult(result)
          rafRef.current = requestAnimationFrame(detect)
        }
        rafRef.current = requestAnimationFrame(detect)
      } catch (e) {
        if (!cancelled) {
          console.error('[TwoHandZoom] init error:', e)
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
      handPointerAtom.set({ visible: false, x: 0, y: 0, pinching: false })
      twoHandAtom.set({ active: false, leftX: 0, leftY: 0, rightX: 0, rightY: 0, zoomMult: 1 })
      tlenvReactive.set({ ...tlenvReactive.get(), isCoarsePointer: false })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // -------------------------------------------------------------------------
  // processResult – dispatched every animation frame
  // -------------------------------------------------------------------------

  function processResult(result: HandLandmarkerResult) {
    const container = containerRef.current
    if (!container) return

    const rect = container.getBoundingClientRect()
    const W = rect.width
    const H = rect.height

    // Find hand indices by label
    let rightIdx = -1
    let leftIdx = -1
    for (let i = 0; i < result.handedness.length; i++) {
      const label = result.handedness[i][0]?.categoryName
      if (label === 'Right') rightIdx = i
      else if (label === 'Left') leftIdx = i
    }

    const bothHands = leftIdx !== -1 && rightIdx !== -1

    // Check whether a hand is pinching (index tip ↔ thumb tip distance)
    function isPinching(handIdx: number): boolean {
      const lm = result.landmarks[handIdx]
      const dx = lm[INDEX_TIP].x - lm[THUMB_TIP].x
      const dy = lm[INDEX_TIP].y - lm[THUMB_TIP].y
      return Math.sqrt(dx * dx + dy * dy) < PINCH_THRESHOLD
    }

    const bothPinching = bothHands && isPinching(leftIdx) && isPinching(rightIdx)

    if (bothPinching) {
      // Suppress single-hand pointer events
      if (isPinchedRef.current) {
        isPinchedRef.current = false
        editor.dispatch({
          type: 'pointer', name: 'pointer_up', target: 'canvas', button: 0,
          isPen: false, pointerId: 1, point: editor.inputs.currentPagePoint,
          shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, accelKey: false,
        })
      }
      handPointerAtom.set({ visible: false, x: 0, y: 0, pinching: false })
      handleTwoHandZoom(result, leftIdx, rightIdx, W, H)
    } else {
      // Exiting two-hand mode: reset latch
      if (latchRef.current !== null) {
        latchRef.current = null
        stableFramesRef.current = 0
      }
      twoHandAtom.set({ active: false, leftX: 0, leftY: 0, rightX: 0, rightY: 0, zoomMult: 1 })

      handleSingleHandPointer(result, rightIdx, W, H)
    }
  }

  // -------------------------------------------------------------------------
  // handleSingleHandPointer – mirrors HandTrackingPage behaviour
  // -------------------------------------------------------------------------

  function handleSingleHandPointer(
    result: HandLandmarkerResult,
    rightIdx: number,
    W: number,
    H: number
  ) {
    if (rightIdx === -1) {
      handPointerAtom.set({ visible: false, x: 0, y: 0, pinching: false })
      if (isPinchedRef.current) {
        isPinchedRef.current = false
        editor.dispatch({
          type: 'pointer', name: 'pointer_up', target: 'canvas', button: 0,
          isPen: false, pointerId: 1, point: editor.inputs.currentPagePoint,
          shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, accelKey: false,
        })
      }
      return
    }

    const landmarks = result.landmarks[rightIdx]
    const indexTip = landmarks[INDEX_TIP]
    const thumbTip = landmarks[THUMB_TIP]

    const screenX = (1 - indexTip.x) * W
    const screenY = indexTip.y * H

    const dx = indexTip.x - thumbTip.x
    const dy = indexTip.y - thumbTip.y
    const dist = Math.sqrt(dx * dx + dy * dy)
    const pinching = dist < PINCH_THRESHOLD

    const point = { x: screenX, y: screenY }
    const pagePoint = editor.screenToPage(point)
    handPointerAtom.set({ visible: true, x: pagePoint.x, y: pagePoint.y, pinching })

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
  }

  // -------------------------------------------------------------------------
  // handleTwoHandZoom – drives camera from two index-finger tips
  // -------------------------------------------------------------------------

  function handleTwoHandZoom(
    result: HandLandmarkerResult,
    leftIdx: number,
    rightIdx: number,
    W: number,
    H: number
  ) {
    // Landmark 8 = index finger tip (mirrored on X to match video preview)
    const leftLm  = result.landmarks[leftIdx][INDEX_TIP]
    const rightLm = result.landmarks[rightIdx][INDEX_TIP]

    const leftScreen:  Vec2 = { x: (1 - leftLm.x)  * W, y: leftLm.y  * H }
    const rightScreen: Vec2 = { x: (1 - rightLm.x) * W, y: rightLm.y * H }

    // Raw span and midpoint in screen space
    const rawSpanDx = rightScreen.x - leftScreen.x
    const rawSpanDy = rightScreen.y - leftScreen.y
    const rawSpan = Math.sqrt(rawSpanDx * rawSpanDx + rawSpanDy * rawSpanDy)
    const rawMid: Vec2 = {
      x: (leftScreen.x + rightScreen.x) / 2,
      y: (leftScreen.y + rightScreen.y) / 2,
    }

    // Stable-frame counter before latching
    stableFramesRef.current += 1

    if (stableFramesRef.current <= LATCH_STABLE_FRAMES) {
      // Accumulate smoothed values but don't act yet
      if (latchRef.current === null) {
        // Seed with raw values
        latchRef.current = {
          refSpan: rawSpan,
          refMid: rawMid,
          refCamera: editor.getCamera(),
          smoothedSpan: rawSpan,
          smoothedMid: { ...rawMid },
        }
      } else {
        // Keep smoothing during warm-up
        const s = latchRef.current
        s.smoothedSpan = SMOOTHING_ALPHA * rawSpan + (1 - SMOOTHING_ALPHA) * s.smoothedSpan
        s.smoothedMid.x = SMOOTHING_ALPHA * rawMid.x + (1 - SMOOTHING_ALPHA) * s.smoothedMid.x
        s.smoothedMid.y = SMOOTHING_ALPHA * rawMid.y + (1 - SMOOTHING_ALPHA) * s.smoothedMid.y
      }

      // On the last warm-up frame, fix the latch
      if (stableFramesRef.current === LATCH_STABLE_FRAMES) {
        const s = latchRef.current
        s.refSpan = s.smoothedSpan
        s.refMid  = { ...s.smoothedMid }
        s.refCamera = editor.getCamera()
      }

      // Show overlay but don't move camera yet
      const leftPage  = editor.screenToPage(leftScreen)
      const rightPage = editor.screenToPage(rightScreen)
      twoHandAtom.set({
        active: true,
        leftX: leftPage.x,  leftY: leftPage.y,
        rightX: rightPage.x, rightY: rightPage.y,
        zoomMult: 1,
      })
      return
    }

    // --- Active two-hand zoom ---
    const s = latchRef.current!

    // EMA smooth current span and midpoint
    s.smoothedSpan = SMOOTHING_ALPHA * rawSpan + (1 - SMOOTHING_ALPHA) * s.smoothedSpan
    s.smoothedMid.x = SMOOTHING_ALPHA * rawMid.x + (1 - SMOOTHING_ALPHA) * s.smoothedMid.x
    s.smoothedMid.y = SMOOTHING_ALPHA * rawMid.y + (1 - SMOOTHING_ALPHA) * s.smoothedMid.y

    const curSpan = s.smoothedSpan
    const curMid  = s.smoothedMid

    // Avoid division by zero / degenerate span
    if (s.refSpan < 1) return

    const zoomDelta = curSpan / s.refSpan
    const newZoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, s.refCamera.z * zoomDelta))

    // Pan: difference in midpoint position (screen pixels) -> page units
    const panDxScreen = curMid.x - s.refMid.x
    const panDyScreen = curMid.y - s.refMid.y

    // tldraw camera x/y = top-left corner of viewport in page space.
    // We divide by refCamera.z (the zoom at latch time, not newZoom) so that a
    // finger movement of N screen pixels always shifts the canvas by exactly N
    // screen pixels — trackpad-style 1:1 panning independent of zoom changes.
    const newX = s.refCamera.x - panDxScreen / s.refCamera.z
    const newY = s.refCamera.y - panDyScreen / s.refCamera.z

    editor.setCamera({ x: newX, y: newY, z: newZoom }, { immediate: true })

    // Update overlay (page coords computed after camera update)
    const leftPage  = editor.screenToPage(leftScreen)
    const rightPage = editor.screenToPage(rightScreen)
    twoHandAtom.set({
      active: true,
      leftX: leftPage.x,  leftY: leftPage.y,
      rightX: rightPage.x, rightY: rightPage.y,
      zoomMult: zoomDelta,
    })
  }

  // -------------------------------------------------------------------------
  // JSX
  // -------------------------------------------------------------------------

  return (
    <>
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
          border: '2px solid #50b4ff',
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
            Loading hand tracker...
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
        {status === 'loading' && 'Initialising...'}
        {status === 'ready' && 'Two-hand zoom active'}
        {status === 'error' && 'Hand tracking unavailable'}
      </div>

      {/* Mode hint overlay */}
      <div
        style={{
          position: 'absolute',
          top: 12,
          left: '50%',
          transform: 'translateX(-50%)',
          background: 'rgba(0,0,0,0.55)',
          color: '#50b4ff',
          fontSize: 12,
          borderRadius: 6,
          padding: '4px 14px',
          zIndex: 500,
          pointerEvents: 'none',
          whiteSpace: 'nowrap',
        }}
      >
        Right hand only: draw  |  Both hands pinching: zoom and pan
      </div>
    </>
  )
}

// ---------------------------------------------------------------------------
// Page component
// ---------------------------------------------------------------------------

const overlayUtils = [
  ...defaultOverlayUtils,
  PointerOverlayUtil,
  TwoHandOverlayUtil,
] as const

export default function TwoHandZoomPage() {
  const containerRef = useRef<HTMLDivElement | null>(null)

  return (
    <div ref={containerRef} style={{ width: '100%', height: '100%', position: 'relative' }}>
      <Tldraw store={store} overlayUtils={overlayUtils}>
        <TwoHandZoomController containerRef={containerRef} />
      </Tldraw>
    </div>
  )
}
