/**
 * WebGLCanvas – React component that renders a WebGL2 canvas as a tldraw
 * background via the `components.Background` prop.
 */

import { useEffect, useRef } from 'react'
import { useEditor } from 'tldraw'
import type { WebGLManager } from './WebGLManager'

interface WebGLCanvasProps {
  managerFactory: (canvas: HTMLCanvasElement) => WebGLManager
}

export function WebGLCanvas({ managerFactory }: WebGLCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const managerRef = useRef<WebGLManager | null>(null)
  const editor = useEditor()

  // Mount / unmount
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return

    let mgr: WebGLManager
    try {
      mgr = managerFactory(canvas)
      managerRef.current = mgr
    } catch (e) {
      console.error('[WebGLCanvas] Failed to create manager:', e)
      return
    }

    const vp = editor.getViewportPageBounds()
    const zoom = editor.getZoomLevel()
    mgr.updateViewport({ x: vp.x, y: vp.y, w: vp.w, h: vp.h, zoom })

    mgr.start()

    return () => {
      mgr.destroy()
      managerRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Keep viewport in sync on every render
  useEffect(() => {
    const mgr = managerRef.current
    if (!mgr) return
    const vp = editor.getViewportPageBounds()
    const zoom = editor.getZoomLevel()
    mgr.updateViewport({ x: vp.x, y: vp.y, w: vp.w, h: vp.h, zoom })
  })

  return (
    <canvas
      ref={canvasRef}
      style={{
        position: 'absolute',
        inset: 0,
        width: '100%',
        height: '100%',
        pointerEvents: 'none',
      }}
    />
  )
}
