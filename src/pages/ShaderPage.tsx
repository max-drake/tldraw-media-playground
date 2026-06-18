/**
 * ShaderPage – a tldraw editor with a live WebGL2 fluid shader running as the
 * canvas background.
 *
 * The shader is wired in via the `components.Background` prop so it sits
 * perfectly behind the tldraw canvas layer.  Dark-mode is automatically
 * detected from the tldraw editor preferences and passed as a uniform so the
 * shader palette switches seamlessly.
 */

import { useEffect, useRef } from 'react'
import {
  Tldraw,
  useEditor,
  createTLStore,
  defaultShapeUtils,
  defaultBindingUtils,
} from 'tldraw'
import { WebGLCanvas } from '../shaders/WebGLCanvas'
import { FluidManager } from '../shaders/FluidManager'
import type { WebGLManager } from '../shaders/WebGLManager'

// Persistent store so canvas state survives tab navigation
const store = createTLStore({
  shapeUtils: [...defaultShapeUtils],
  bindingUtils: [...defaultBindingUtils],
})

// ---------------------------------------------------------------------------
// Background component — rendered inside the Tldraw tree (has editor access)
// ---------------------------------------------------------------------------

function FluidBackground() {
  const editor = useEditor()
  const managerRef = useRef<FluidManager | null>(null)

  // Keep the dark-mode uniform in sync
  useEffect(() => {
    const unsubscribe = editor.store.listen(() => {
      const mgr = managerRef.current
      if (!mgr) return
      mgr.darkMode = editor.user.getIsDarkMode()
    })
    return unsubscribe
  }, [editor])

  function factory(canvas: HTMLCanvasElement): WebGLManager {
    const mgr = new FluidManager(canvas)
    mgr.darkMode = editor.user.getIsDarkMode()
    managerRef.current = mgr
    return mgr
  }

  return <WebGLCanvas managerFactory={factory} />
}

// ---------------------------------------------------------------------------
// Page component
// ---------------------------------------------------------------------------

export default function ShaderPage() {
  return (
    <div style={{ width: '100%', height: '100%', position: 'relative' }}>
      <Tldraw
        store={store}
        components={{
          Background: FluidBackground,
        }}
      />
    </div>
  )
}
