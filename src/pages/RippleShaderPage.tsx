/**
 * RippleShaderPage
 * ────────────────
 * Applies a GPU-accelerated ripple-distortion effect to the entire tldraw
 * canvas — shapes, backgrounds, and all — whenever the user clicks.
 *
 * Architecture (three layers)
 * ───────────────────────────
 *
 *  ① WebGL background  (rendered via tldraw's `Background` component slot)
 *    A continuously-animated water-caustic WebGL2 fragment shader drawn in a
 *    <canvas> behind all tldraw content.
 *
 *  ② tldraw layer  (default z-order, transparent background)
 *    Normal tldraw canvas so shapes can be created and edited as usual.
 *
 *  ③ Ripple distortion  (SVG filter + JS displacement canvas)
 *    • A 256×256 <canvas> is repainted every rAF tick with a displacement map:
 *      – R channel → per-pixel X warp  (128 = no shift)
 *      – G channel → per-pixel Y warp  (128 = no shift)
 *    • The canvas is embedded as a data-URL in an SVG <feImage> element that
 *      feeds an <feDisplacementMap> filter.
 *    • That filter (`id="ripple-distort"`) is applied via
 *      `element.style.filter = 'url(#ripple-distort)'` to the div wrapping
 *      tldraw, so EVERY pixel (shapes included) is warped by the shader.
 *    • A capture-phase pointermove/pointerdown listener on the wrapper fires
 *      ripple creation without swallowing tldraw's own pointer events.
 *
 * Ripple maths (JS-side fragment-shader equivalent)
 * ──────────────────────────────────────────────────
 *   dist      = length(uv – click_centre)   [in DM pixels]
 *   timeFade  = max(0, 1 – t / DURATION)
 *   envelope  = timeFade × exp(–dist × SPATIAL_DECAY)
 *   phase     = dist × FREQ – t × SPEED
 *   offset    = AMPLITUDE × envelope × sin(phase)
 *   (dx, dy)  = offset × normalise(uv – click_centre)
 */

import { useEffect, useRef } from 'react'
import {
  Tldraw,
  createTLStore,
  defaultShapeUtils,
  defaultBindingUtils,
} from 'tldraw'
import type { TLComponents } from 'tldraw'

// ─── Shared store ─────────────────────────────────────────────────────────────

const store = createTLStore({
  shapeUtils: [...defaultShapeUtils],
  bindingUtils: [...defaultBindingUtils],
})

// ─────────────────────────────────────────────────────────────────────────────
// ① WebGL background — animated water caustic
// ─────────────────────────────────────────────────────────────────────────────

const VERT = `#version 300 es
precision highp float;
in  vec2 a_pos;
out vec2 v_uv;
void main() {
  v_uv        = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`

const FRAG = `#version 300 es
precision highp float;
uniform float u_time;
uniform vec2  u_res;
in  vec2 v_uv;
out vec4 fragColor;

float wave(vec2 uv, vec2 p, float t) {
  float d = length(uv - p);
  return sin(d * 11.0 - t * 2.4) * exp(-d * 2.6);
}

void main() {
  vec2 uv = (v_uv * 2.0 - 1.0);
  uv.x *= u_res.x / u_res.y;
  float t = u_time;

  float w = 0.0;
  w += wave(uv, vec2( 0.42,  0.28), t * 1.00);
  w += wave(uv, vec2(-0.52,  0.12), t * 0.84);
  w += wave(uv, vec2( 0.08, -0.44), t * 1.14);
  w += wave(uv, vec2(-0.31, -0.53), t * 0.95);
  w += wave(uv, vec2( 0.61, -0.22), t * 1.08);
  w = w * 0.2 + 0.5;

  vec3 deep    = vec3(0.02, 0.07, 0.20);
  vec3 surface = vec3(0.08, 0.40, 0.65);
  vec3 glint   = vec3(0.65, 0.90, 1.00);
  vec3 col = mix(deep, surface, w) + glint * 0.11 * smoothstep(0.73, 0.87, w);
  fragColor = vec4(col, 1.0);
}`

function compileShader(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const s = gl.createShader(type)!
  gl.shaderSource(s, src)
  gl.compileShader(s)
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS))
    throw new Error(`Shader compile: ${gl.getShaderInfoLog(s)}`)
  return s
}

function linkProgram(gl: WebGL2RenderingContext, vs: string, fs: string): WebGLProgram {
  const p = gl.createProgram()!
  gl.attachShader(p, compileShader(gl, gl.VERTEX_SHADER,   vs))
  gl.attachShader(p, compileShader(gl, gl.FRAGMENT_SHADER, fs))
  gl.linkProgram(p)
  if (!gl.getProgramParameter(p, gl.LINK_STATUS))
    throw new Error(`Program link: ${gl.getProgramInfoLog(p)}`)
  return p
}

function WebGLBackground() {
  const ref = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return

    const gl = canvas.getContext('webgl2', { alpha: false })
    if (!gl) { console.warn('[RippleShader] WebGL2 not available'); return }

    let prog: WebGLProgram
    try { prog = linkProgram(gl, VERT, FRAG) }
    catch (e) { console.error('[RippleShader]', e); return }

    const buf = gl.createBuffer()!
    gl.bindBuffer(gl.ARRAY_BUFFER, buf)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([
      -1,-1, 1,-1, -1, 1,
      -1, 1, 1,-1,  1, 1,
    ]), gl.STATIC_DRAW)

    const vao = gl.createVertexArray()!
    gl.bindVertexArray(vao)
    const a = gl.getAttribLocation(prog, 'a_pos')
    gl.enableVertexAttribArray(a)
    gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0)
    gl.bindVertexArray(null)

    const uTime = gl.getUniformLocation(prog, 'u_time')
    const uRes  = gl.getUniformLocation(prog, 'u_res')

    const resize = () => {
      const el = canvas.parentElement ?? canvas
      canvas.width  = el.clientWidth  || 1
      canvas.height = el.clientHeight || 1
      gl.viewport(0, 0, canvas.width, canvas.height)
    }
    resize()
    const ro = new ResizeObserver(resize)
    ro.observe(canvas.parentElement ?? canvas)

    const t0 = performance.now()
    let raf = 0
    const glCtx = gl  // capture as non-nullable after null check
    function draw() {
      glCtx.useProgram(prog)
      glCtx.uniform1f(uTime, (performance.now() - t0) / 1000)
      glCtx.uniform2f(uRes, canvas!.width, canvas!.height)
      glCtx.bindVertexArray(vao)
      glCtx.drawArrays(glCtx.TRIANGLES, 0, 6)
      glCtx.bindVertexArray(null)
      raf = requestAnimationFrame(draw)
    }
    raf = requestAnimationFrame(draw)

    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
      gl.deleteProgram(prog)
      gl.deleteBuffer(buf)
      gl.deleteVertexArray(vao)
    }
  }, [])

  return (
    <canvas
      ref={ref}
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }}
    />
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// ③ Ripple distortion — JS displacement map + SVG feDisplacementMap filter
// ─────────────────────────────────────────────────────────────────────────────

const DM_SIZE        = 256   // displacement-map canvas resolution (px)
const MAX_RIPPLES    =   6   // max concurrent click-ripples
const RIPPLE_DURATION= 2500  // lifetime of one ripple (ms)
const WAVE_FREQ      = 0.06  // radians/px in DM space
const WAVE_SPEED     = 6.5   // DM-px / second the ring expands
const WAVE_AMPLITUDE = 22    // peak displacement (DM-px)
const SPATIAL_DECAY  = 0.010 // 1/e fall-off per DM pixel

interface RippleWave {
  nx: number         // click x in [0,1] normalised wrapper coords
  ny: number         // click y in [0,1] normalised wrapper coords
  startTime: number  // performance.now() timestamp
}

function paintDisplacement(
  ctx: CanvasRenderingContext2D,
  waves: readonly RippleWave[],
  now: number,
): void {
  const N = DM_SIZE
  const img = ctx.createImageData(N, N)
  const d = img.data

  for (let py = 0; py < N; py++) {
    const fny = py / (N - 1)
    for (let px = 0; px < N; px++) {
      const fnx = px / (N - 1)
      let dx = 0
      let dy = 0

      for (const w of waves) {
        const t = (now - w.startTime) / 1000
        if (t < 0) continue

        const rx = (fnx - w.nx) * N
        const ry = (fny - w.ny) * N
        const dist = Math.sqrt(rx * rx + ry * ry)
        if (dist < 0.5) continue

        const timeFade    = Math.max(0, 1 - t / (RIPPLE_DURATION / 1000))
        const spatialFade = Math.exp(-dist * SPATIAL_DECAY)
        const amplitude   = WAVE_AMPLITUDE * timeFade * spatialFade
        const displacement = amplitude * Math.sin(dist * WAVE_FREQ - t * WAVE_SPEED)

        dx += displacement * (rx / dist)
        dy += displacement * (ry / dist)
      }

      const i = (py * N + px) * 4
      d[i]   = Math.max(0, Math.min(255, 128 + dx))
      d[i+1] = Math.max(0, Math.min(255, 128 + dy))
      d[i+2] = 128
      d[i+3] = 255
    }
  }

  ctx.putImageData(img, 0, 0)
}

function useRippleEffect(wrapperRef: React.RefObject<HTMLDivElement | null>) {
  const dmCanvasRef   = useRef<HTMLCanvasElement | null>(null)
  const feImageRef    = useRef<SVGFEImageElement | null>(null)
  const feDisplaceRef = useRef<SVGFEDisplacementMapElement | null>(null)
  const wavesRef      = useRef<RippleWave[]>([])
  const rafRef        = useRef<number>(0)

  const attachDmCanvas   = (el: HTMLCanvasElement | null)          => { dmCanvasRef.current   = el }
  const attachFeImage    = (el: SVGFEImageElement | null)          => { feImageRef.current    = el }
  const attachFeDisplace = (el: SVGFEDisplacementMapElement | null) => { feDisplaceRef.current = el }

  // Register capture-phase pointerdown to spawn ripples without blocking tldraw
  useEffect(() => {
    const wrapper = wrapperRef.current
    if (!wrapper) return

    const onPointerDown = (e: PointerEvent) => {
      const rect = wrapper.getBoundingClientRect()
      wavesRef.current = [
        ...wavesRef.current.slice(-(MAX_RIPPLES - 1)),
        {
          nx: (e.clientX - rect.left) / rect.width,
          ny: (e.clientY - rect.top)  / rect.height,
          startTime: performance.now(),
        },
      ]
    }
    wrapper.addEventListener('pointerdown', onPointerDown, { capture: true })
    return () => wrapper.removeEventListener('pointerdown', onPointerDown, { capture: true })
  }, [wrapperRef])

  // rAF loop: repaint displacement map and push into SVG filter
  useEffect(() => {
    const wrapper = wrapperRef.current
    if (!wrapper) return

    let ctx: CanvasRenderingContext2D | null = null
    let active = true

    function tick() {
      if (!active) return

      const now = performance.now()
      wavesRef.current = wavesRef.current.filter(w => now - w.startTime < RIPPLE_DURATION)

      if (wavesRef.current.length === 0) {
        wrapper!.style.filter = 'none'
        rafRef.current = requestAnimationFrame(tick)
        return
      }

      if (!ctx) {
        const dm = dmCanvasRef.current
        if (!dm) { rafRef.current = requestAnimationFrame(tick); return }
        ctx = dm.getContext('2d')
        if (!ctx) { rafRef.current = requestAnimationFrame(tick); return }
      }

      paintDisplacement(ctx, wavesRef.current, now)

      const url = dmCanvasRef.current!.toDataURL('image/png')
      if (feImageRef.current) {
        feImageRef.current.setAttribute('href', url)
        feImageRef.current.setAttribute('width',  String(wrapper!.clientWidth))
        feImageRef.current.setAttribute('height', String(wrapper!.clientHeight))
      }

      if (feDisplaceRef.current) {
        const scale = Math.sqrt(
          (wrapper!.clientWidth * wrapper!.clientHeight) / (DM_SIZE * DM_SIZE)
        ) * 0.85
        feDisplaceRef.current.setAttribute('scale', String(scale))
      }

      wrapper!.style.filter = 'url(#ripple-distort)'
      rafRef.current = requestAnimationFrame(tick)
    }

    rafRef.current = requestAnimationFrame(tick)
    return () => {
      active = false
      cancelAnimationFrame(rafRef.current)
      if (wrapper) wrapper.style.filter = 'none'
    }
  }, [wrapperRef])

  return { attachDmCanvas, attachFeImage, attachFeDisplace }
}

// ─────────────────────────────────────────────────────────────────────────────
// Page component
// ─────────────────────────────────────────────────────────────────────────────

const components: TLComponents = {
  Background: WebGLBackground,
}

export default function RippleShaderPage() {
  const wrapperRef = useRef<HTMLDivElement | null>(null)
  const { attachDmCanvas, attachFeImage, attachFeDisplace } = useRippleEffect(wrapperRef)

  return (
    <div style={{ width: '100%', height: '100%', position: 'relative', overflow: 'hidden' }}>

      {/* SVG filter graph — zero-size element that just defines the filter */}
      <svg
        style={{ position: 'absolute', width: 0, height: 0, overflow: 'hidden', zIndex: -1 }}
        aria-hidden="true"
      >
        <defs>
          <filter
            id="ripple-distort"
            x="0%"
            y="0%"
            width="100%"
            height="100%"
            filterUnits="userSpaceOnUse"
            colorInterpolationFilters="sRGB"
          >
            {/* href is updated each rAF frame from the displacement-map canvas */}
            <feImage
              ref={attachFeImage}
              result="dispMap"
              preserveAspectRatio="none"
              x="0"
              y="0"
            />
            {/* R channel → X shift, G channel → Y shift */}
            <feDisplacementMap
              ref={attachFeDisplace}
              in="SourceGraphic"
              in2="dispMap"
              scale="1"
              xChannelSelector="R"
              yChannelSelector="G"
            />
          </filter>
        </defs>
      </svg>

      {/* Hidden displacement-map canvas — painted by paintDisplacement() */}
      <canvas
        ref={attachDmCanvas}
        width={DM_SIZE}
        height={DM_SIZE}
        style={{ display: 'none' }}
      />

      {/* tldraw wrapper — CSS filter applied here distorts everything inside */}
      <div
        ref={wrapperRef}
        style={{ position: 'absolute', inset: 0, touchAction: 'none' }}
      >
        <Tldraw
          store={store}
          components={components}
        />
      </div>

      {/* Hint overlay */}
      <div
        style={{
          position: 'absolute',
          bottom: 20,
          left: '50%',
          transform: 'translateX(-50%)',
          background: 'rgba(0,0,0,0.55)',
          color: '#e8f4ff',
          fontSize: 13,
          fontWeight: 500,
          borderRadius: 8,
          padding: '7px 18px',
          zIndex: 500,
          pointerEvents: 'none',
          whiteSpace: 'nowrap',
          letterSpacing: '0.02em',
        }}
      >
        🌊 Tap or click anywhere on the canvas to create a ripple
      </div>
    </div>
  )
}
