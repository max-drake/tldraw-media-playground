/**
 * TwoHandZoomPage – uses @mediapipe/tasks-vision HandLandmarker to track
 * both hands simultaneously.  The vector between the two index-finger tips
 * drives tldraw's camera:
 *
 *  - Spread hands apart    -> zoom in
 *  - Squeeze hands together -> zoom out
 *  - Translate both hands   -> pan canvas
 *
 * When only the right hand is visible the page falls back to the standard
 * single-hand pointer mode (same as HandTrackingPage).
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
const PINCH_THRESHOLD = 0.07
const MIN_ZOOM = 0.1
const MAX_ZOOM = 8
const SMOOTHING_ALPHA = 0.25
const LATCH_STABLE_FRAMES = 3

// ---------------------------------------------------------------------------
// Persistent store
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

const handPointerAtom = atom<HandPointerState>('twoHandPointer', {
  visible: false,
  x: 0,
  y: 0,
  pinching: false,
})

interface TwoHandZoomState extends Record<string, unknown> {
  active: boolean
  leftX: number
  leftY: number
  rightX: number
  rightY: number
  zoomMultiplier: number
}

const twoHandZoomAtom = atom<TwoHandZoomState>('twoHandZoom', {
  active: false,
  leftX: 0,
  leftY: 0,
  rightX: 0,
  rightY: 0,
  zoomMultiplier: 1,
})

// ---------------------------------------------------------------------------
// Overlay types
// ---------------------------------------------------------------------------

interface TLHandPointerOverlay extends TLOverlay {
  type: 'two-hand-pointer'
  props: { x: number; y: number; pinching: boolean }
}

interface TLTwoHandZoomOverlay extends TLOverlay {
  type: 'two-hand-zoom'
  props: TwoHandZoomState
}

// ---------------------------------------------------------------------------
// SingleHandPointerOverlayUtil
// ---------------------------------------------------------------------------

export class SingleHandPointerOverlayUtil extends OverlayUtil<TLHandPointerOverlay> {
  static override type = 'two-hand-pointer'
  options = { zIndex: 400 }

  isActive(): boolean {
    return handPointerAtom.get().visible
  }

  getOverlays(): TLHandPointerOverlay[] {
    const { x, y, pinching } = handPointerAtom.get()
    return [{ id: 'two-hand-pointer:tip', type: 'two-hand-pointer', props: { x, y, pinching } }]
  }

  render(ctx: CanvasRenderingContext2D, overlays: TLHandPointerOverlay[]): void {
    for (const o of overlays) {
      _drawPointer(ctx, o.props.x, o.props.y, o.props.pinching, 18, 12)
    }
  }

  renderMinimap(
    ctx: CanvasRenderingContext2D,
    overlays: TLHandPointerOverlay[],
    zoom: number
  ): void {
    const r = 6 / zoom
    for (const o of overlays) {
      _drawPointer(ctx, o.props.x, o.props.y, o.props.pinching, r, r * 0.67)
    }
  }
}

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
// TwoHandZoomOverlayUtil
// ---------------------------------------------------------------------------

export class TwoHandZoomOverlayUtil extends OverlayUtil<TLTwoHandZoomOverlay> {
  static override type = 'two-hand-zoom'
  options = { zIndex: 401 }

  isActive(): boolean {
    return twoHandZoomAtom.get().active
  }

  getOverlays(): TLTwoHandZoomOverlay[] {
    const state = twoHandZoomAtom.get()
    return [{ id: 'two-hand-zoom:gesture', type: 'two-hand-zoom', props: state }]
  }

  render(ctx: CanvasRenderingContext2D, overlays: TLTwoHandZoomOverlay[]): void {
    for (const o of overlays) {
      const { leftX, leftY, rightX, rightY, zoomMultiplier } = o.props
      const midX = (leftX + rightX) / 2
      const midY = (leftY + rightY) / 2

      ctx.save()

      // Dashed line between fingertips
      ctx.setLineDash([8, 6])
      ctx.strokeStyle = 'rgba(80, 180, 255, 0.85)'
      ctx.lineWidth = 3
      ctx.beginPath()
      ctx.moveTo(leftX, leftY)
      ctx.lineTo(rightX, rightY)
      ctx.stroke()
      ctx.setLineDash([])

      // Circles at each tip
      const tips: [number, number][] = [[leftX, leftY], [rightX, rightY]]
      for (const [cx, cy] of tips) {
        ctx.beginPath()
        ctx.arc(cx, cy, 14, 0, Math.PI * 2)
        ctx.fillStyle = 'rgba(80, 180, 255, 0.4)'
        ctx.fill()
        ctx.strokeStyle = 'rgba(80, 180, 255, 0.9)'
        ctx.lineWidth = 2.5
        ctx.stroke()
      }

      // Zoom label at midpoint
      const label = 'x' + zoomMultiplier.toFixed(2)
      ctx.font = 'bold 14px sans-serif'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      const padding = 6
      const textWidth = ctx.measureText(label).width
      ctx.fillStyle = 'rgba(0,0,0,0.65)'
      ctx.fillRect(midX - textWidth / 2 - padding, midY - 12, textWidth + padding * 2, 24)
      ctx.fillStyle = '#fff'
      ctx.fillText(label, midX, midY)

      ctx.restore()
    }
  }
}

// ---------------------------------------------------------------------------
// Latch state for two-hand zoom
// ---------------------------------------------------------------------------

interface LatchState {
  refSpan: number
  refMidX: number
  refMidY: number
  refCamX: number
  refCamY: number
  refCamZ: number
  smoothedSpan: number
  smoothedMidX: number
  smoothedMidY: number
  stableFrames: number
}

// ---------------------------------------------------------------------------
// TwoHandZoomController
// ---------------------------------------------------------------------------

interface TwoHandZoomControllerProps {
  containerRef: React.RefObject<HTMLDivElement | null>
}

function TwoHandZoomController({ containerRef }: TwoHandZoomControllerProps) {
  const editor = useEditor()
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const rafRef = useRef<number | null>(null)
  const landmarkerRef = useRef<HandLandmarker | null>(null)
  const isPinchedRef = useRef(false)
  const latchRef = useRef<LatchState | null>(null)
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
          if (now <= lastTs) {
            rafRef.current = requestAnimationFrame(detect)
            return
          }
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
      if (landmarkerRef.current) {
        landmarkerRef.current.close()
        landmarkerRef.current = null
      }
      const video = videoRef.current
      if (video && video.srcObject) {
        ;(video.srcObject as MediaStream).getTracks().forEach((t) => t.stop())
        video.srcObject = null
      }
      handPointerAtom.set({ visible: false, x: 0, y: 0, pinching: false })
      twoHandZoomAtom.set({ active: false, leftX: 0, leftY: 0, rightX: 0, rightY: 0, zoomMultiplier: 1 })
      tlenvReactive.set({ ...tlenvReactive.get(), isCoarsePointer: false })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function processResult(result: HandLandmarkerResult) {
    const container = containerRef.current
    if (!container) return

    const rect = container.getBoundingClientRect()
    const W = rect.width
    const H = rect.height

    function findHand(label: 'Left' | 'Right'): number {
      for (let i = 0; i < result.handedness.length; i++) {
        if (result.handedness[i].some((c) => c.categoryName === label)) return i
      }
      return -1
    }

    const rightIdx = findHand('Right')
    const leftIdx = findHand('Left')

    if (leftIdx !== -1 && rightIdx !== -1) {
      // Two-hand zoom mode

      // Cancel any lingering single-hand pointer state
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
      handPointerAtom.set({ visible: false, x: 0, y: 0, pinching: false })

      const leftTip = result.landmarks[leftIdx][INDEX_TIP]
      const rightTip = result.landmarks[rightIdx][INDEX_TIP]

      const lx = (1 - leftTip.x) * W
      const ly = leftTip.y * H
      const rx = (1 - rightTip.x) * W
      const ry = rightTip.y * H

      const rawSpan = Math.sqrt((rx - lx) * (rx - lx) + (ry - ly) * (ry - ly))
      const rawMidX = (lx + rx) / 2
      const rawMidY = (ly + ry) / 2

      const latch = latchRef.current

      if (latch === null) {
        latchRef.current = {
          refSpan: rawSpan,
          refMidX: rawMidX,
          refMidY: rawMidY,
          refCamX: editor.getCamera().x,
          refCamY: editor.getCamera().y,
          refCamZ: editor.getCamera().z,
          smoothedSpan: rawSpan,
          smoothedMidX: rawMidX,
          smoothedMidY: rawMidY,
          stableFrames: 1,
        }
        const lPage = editor.screenToPage({ x: lx, y: ly })
        const rPage = editor.screenToPage({ x: rx, y: ry })
        twoHandZoomAtom.set({
          active: true,
          leftX: lPage.x,
          leftY: lPage.y,
          rightX: rPage.x,
          rightY: rPage.y,
          zoomMultiplier: 1,
        })
        return
      }

      latch.stableFrames++
      latch.smoothedSpan = SMOOTHING_ALPHA * rawSpan + (1 - SMOOTHING_ALPHA) * latch.smoothedSpan
      latch.smoothedMidX = SMOOTHING_ALPHA * rawMidX + (1 - SMOOTHING_ALPHA) * latch.smoothedMidX
      latch.smoothedMidY = SMOOTHING_ALPHA * rawMidY + (1 - SMOOTHING_ALPHA) * latch.smoothedMidY

      if (latch.stableFrames < LATCH_STABLE_FRAMES) {
        latch.refSpan = latch.smoothedSpan
        latch.refMidX = latch.smoothedMidX
        latch.refMidY = latch.smoothedMidY
        latch.refCamX = editor.getCamera().x
        latch.refCamY = editor.getCamera().y
        latch.refCamZ = editor.getCamera().z
        return
      }

      const zoomDelta = latch.smoothedSpan / latch.refSpan
      const newZoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, latch.refCamZ * zoomDelta))
      const panDx = latch.smoothedMidX - latch.refMidX
      const panDy = latch.smoothedMidY - latch.refMidY
      const newX = latch.refCamX - panDx / newZoom
      const newY = latch.refCamY - panDy / newZoom

      editor.setCamera({ x: newX, y: newY, z: newZoom }, { immediate: true })

      const lPage = editor.screenToPage({ x: lx, y: ly })
      const rPage = editor.screenToPage({ x: rx, y: ry })
      twoHandZoomAtom.set({
        active: true,
        leftX: lPage.x,
        leftY: lPage.y,
        rightX: rPage.x,
        rightY: rPage.y,
        zoomMultiplier: zoomDelta,
      })
    } else {
      // Single-hand (or no-hand) pointer mode
      latchRef.current = null
      twoHandZoomAtom.set({ active: false, leftX: 0, leftY: 0, rightX: 0, rightY: 0, zoomMultiplier: 1 })

      if (rightIdx === -1) {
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
        type: 'pointer',
        name: 'pointer_move',
        target: 'canvas',
        button: 0,
        isPen: false,
        pointerId: 1,
        point,
        shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, accelKey: false,
      })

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
  }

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
        {status === 'ready' && 'Two-hand zoom active: Spread/squeeze to zoom, right hand to draw'}
        {status === 'error' && 'Hand tracking unavailable'}
      </div>
    </>
  )
}

// ---------------------------------------------------------------------------
// Page component
// ---------------------------------------------------------------------------

const overlayUtils = [
  ...defaultOverlayUtils,
  SingleHandPointerOverlayUtil,
  TwoHandZoomOverlayUtil,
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
