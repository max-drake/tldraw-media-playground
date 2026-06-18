/**
 * WebGLManager – base class for WebGL2 backgrounds rendered behind a tldraw
 * canvas.  Subclasses override `initGL()` and `draw()`.
 *
 * Inspired by the tldraw/templates/shader example in the tldraw monorepo.
 */

export interface Viewport {
  x: number
  y: number
  w: number
  h: number
  zoom: number
}

export abstract class WebGLManager {
  protected canvas: HTMLCanvasElement
  protected gl: WebGL2RenderingContext

  private rafId: number | null = null
  private _destroyed = false

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas
    const gl = canvas.getContext('webgl2')
    if (!gl) throw new Error('WebGL2 not available')
    this.gl = gl
    this.initGL()
  }

  /** Subclasses set up shader programs, buffers, etc. here. */
  protected abstract initGL(): void

  /**
   * Subclasses implement the actual draw call here.
   * @param t – elapsed time in seconds
   * @param viewport – current tldraw viewport
   */
  protected abstract draw(t: number, viewport: Viewport): void

  /** Start the rAF render loop. */
  start() {
    if (this.rafId !== null || this._destroyed) return
    const startTime = performance.now()
    const tick = () => {
      if (this._destroyed) return
      const t = (performance.now() - startTime) / 1000
      this._resize()
      this.draw(t, this._viewport)
      this.rafId = requestAnimationFrame(tick)
    }
    this.rafId = requestAnimationFrame(tick)
  }

  /** Stop the rAF loop. */
  stop() {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId)
      this.rafId = null
    }
  }

  /** Tear down GL resources. */
  destroy() {
    this._destroyed = true
    this.stop()
  }

  // -------------------------------------------------------------------------
  // Viewport sync
  // -------------------------------------------------------------------------

  private _viewport: Viewport = { x: 0, y: 0, w: 1, h: 1, zoom: 1 }

  updateViewport(vp: Viewport) {
    this._viewport = vp
  }

  // -------------------------------------------------------------------------
  // Helpers
  // -------------------------------------------------------------------------

  private _resize() {
    const { canvas, gl } = this
    const dpr = window.devicePixelRatio || 1
    const w = Math.round(canvas.clientWidth * dpr)
    const h = Math.round(canvas.clientHeight * dpr)
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w
      canvas.height = h
      gl.viewport(0, 0, w, h)
    }
  }

  /** Compile + link a minimal vertex/fragment program. */
  protected buildProgram(vert: string, frag: string): WebGLProgram {
    const { gl } = this
    const vs = this._compile(gl.VERTEX_SHADER, vert)
    const fs = this._compile(gl.FRAGMENT_SHADER, frag)
    const prog = gl.createProgram()!
    gl.attachShader(prog, vs)
    gl.attachShader(prog, fs)
    gl.linkProgram(prog)
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      throw new Error('Link error: ' + gl.getProgramInfoLog(prog))
    }
    gl.deleteShader(vs)
    gl.deleteShader(fs)
    return prog
  }

  private _compile(type: number, src: string): WebGLShader {
    const { gl } = this
    const shader = gl.createShader(type)!
    gl.shaderSource(shader, src)
    gl.compileShader(shader)
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      throw new Error('Compile error: ' + gl.getShaderInfoLog(shader))
    }
    return shader
  }

  /** Create a full-screen quad (two triangles covering NDC [-1,1]^2). */
  protected makeFullscreenQuad(): WebGLVertexArrayObject {
    const { gl } = this
    const vao = gl.createVertexArray()!
    gl.bindVertexArray(vao)

    const buf = gl.createBuffer()!
    gl.bindBuffer(gl.ARRAY_BUFFER, buf)
    // Two triangles: positions as vec2 in clip space
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      gl.STATIC_DRAW
    )
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)

    gl.bindVertexArray(null)
    return vao
  }
}
