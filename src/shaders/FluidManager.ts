/**
 * FluidManager – a fluid / plasma WebGL2 shader background for tldraw.
 *
 * Uniform mapping:
 *   u_time       – seconds since page load
 *   u_resolution – canvas pixel dimensions
 *   u_camera     – (camera_x, camera_y, zoom) so the effect anchors to page-space
 *   u_darkMode   – 0.0 = light palette, 1.0 = dark palette
 */

import { WebGLManager, type Viewport } from './WebGLManager'

// --------------------------------------------------------------------------
// Vertex shader – full-screen quad, passes UV coords to fragment shader
// --------------------------------------------------------------------------
const VERT_SRC = `#version 300 es
layout(location = 0) in vec2 a_pos;
out vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`

// --------------------------------------------------------------------------
// Fragment shader – animated fluid / plasma effect using layered fbm noise
// --------------------------------------------------------------------------
const FRAG_SRC = `#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 fragColor;

uniform float u_time;
uniform vec2  u_resolution;
uniform vec3  u_camera;   // (page_x, page_y, zoom)
uniform float u_darkMode; // 0 or 1

// ---------- helpers ---------------------------------------------------------

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash(i + vec2(0,0)), hash(i + vec2(1,0)), u.x),
    mix(hash(i + vec2(0,1)), hash(i + vec2(1,1)), u.x),
    u.y
  );
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  vec2  shift = vec2(100.0);
  mat2  rot   = mat2(cos(0.5), sin(0.5), -sin(0.5), cos(0.5));
  for (int i = 0; i < 4; i++) {
    v += a * noise(p);
    p  = rot * p * 2.0 + shift;
    a *= 0.5;
  }
  return v;
}

void main() {
  vec2 aspect = vec2(u_resolution.x / u_resolution.y, 1.0);
  vec2 uv     = v_uv * aspect;

  // Scroll with camera so the effect is anchored to page-space.
  float zoom = max(u_camera.z, 0.01);
  vec2 pageOffset = vec2(u_camera.x, u_camera.y) / (u_resolution.y * zoom);
  uv += pageOffset;

  float t = u_time * 0.18;

  vec2 q = vec2(
    fbm(uv + t),
    fbm(uv + vec2(1.0, 1.4) + t * 0.9)
  );
  vec2 r = vec2(
    fbm(uv + 2.0 * q + vec2(1.7, 9.2) + t * 1.1),
    fbm(uv + 2.0 * q + vec2(8.3, 2.8) + t * 0.85)
  );

  float f = fbm(uv + 2.8 * r + t * 0.5);

  vec3 col;
  if (u_darkMode < 0.5) {
    // Light palette: soft blues and purples over white
    col = mix(
      vec3(0.88, 0.93, 1.00),
      vec3(0.58, 0.68, 1.00),
      clamp(f * f * 2.5, 0.0, 1.0)
    );
    col = mix(col, vec3(0.72, 0.52, 0.95), clamp(length(q) * 0.9, 0.0, 1.0));
    col = mix(col, vec3(0.95, 0.75, 0.90), clamp(r.x * r.x * 0.6, 0.0, 1.0));
    col = mix(col, vec3(1.0), 0.35);
  } else {
    // Dark palette: deep blues and cyans over navy
    col = mix(
      vec3(0.02, 0.04, 0.12),
      vec3(0.06, 0.18, 0.45),
      clamp(f * f * 2.5, 0.0, 1.0)
    );
    col = mix(col, vec3(0.05, 0.52, 0.82), clamp(length(q) * 0.9, 0.0, 1.0));
    col = mix(col, vec3(0.42, 0.08, 0.62), clamp(r.x * r.x * 0.6, 0.0, 1.0));
  }

  col = pow(clamp(col, 0.0, 1.0), vec3(0.9));
  fragColor = vec4(col, 1.0);
}
`

// --------------------------------------------------------------------------

export class FluidManager extends WebGLManager {
  private program!: WebGLProgram
  private vao!: WebGLVertexArrayObject

  private uTime!: WebGLUniformLocation
  private uResolution!: WebGLUniformLocation
  private uCamera!: WebGLUniformLocation
  private uDarkMode!: WebGLUniformLocation

  darkMode = false

  protected initGL(): void {
    this.program = this.buildProgram(VERT_SRC, FRAG_SRC)
    this.vao = this.makeFullscreenQuad()

    const { gl, program } = this
    this.uTime       = gl.getUniformLocation(program, 'u_time')!
    this.uResolution = gl.getUniformLocation(program, 'u_resolution')!
    this.uCamera     = gl.getUniformLocation(program, 'u_camera')!
    this.uDarkMode   = gl.getUniformLocation(program, 'u_darkMode')!
  }

  protected draw(t: number, viewport: Viewport): void {
    const { gl, program, vao } = this
    const w = gl.drawingBufferWidth
    const h = gl.drawingBufferHeight

    gl.clearColor(0, 0, 0, 1)
    gl.clear(gl.COLOR_BUFFER_BIT)

    gl.useProgram(program)
    gl.bindVertexArray(vao)

    gl.uniform1f(this.uTime, t)
    gl.uniform2f(this.uResolution, w, h)
    gl.uniform3f(this.uCamera, viewport.x, viewport.y, viewport.zoom)
    gl.uniform1f(this.uDarkMode, this.darkMode ? 1 : 0)

    gl.drawArrays(gl.TRIANGLES, 0, 6)

    gl.bindVertexArray(null)
  }
}
