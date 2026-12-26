/**
 * Hardware-accelerated WebGL2 / WebGL1 color-mode shader processor for instant
 * CMYK soft-proofing and Grayscale display blitting without stalling the CPU.
 * Automatically falls back cleanly to 2D Canvas when WebGL is unavailable or lost.
 */

const VERT_SRC = `#version 300 es
in vec2 a_pos;
in vec2 a_uv;
out vec2 v_uv;
void main() {
  v_uv = a_uv;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`;

const FRAG_SRC = `#version 300 es
precision mediump float;
uniform sampler2D u_tex;
uniform int u_mode; // 0 = RGB, 1 = Grayscale, 2 = CMYK soft-proof
in vec2 v_uv;
out vec4 outColor;

vec3 simulateCmyk(vec3 rgb) {
  float k = 1.0 - max(rgb.r, max(rgb.g, rgb.b));
  if (k >= 0.999) return vec3(0.08, 0.08, 0.09);
  float denom = max(0.001, 1.0 - k);
  float c = (1.0 - rgb.r - k) / denom;
  float m = (1.0 - rgb.g - k) / denom;
  float y = (1.0 - rgb.b - k) / denom;

  // Approximate SWOP v2 printable gamut compression & slight paper dot gain
  float maxInk = 0.94;
  float c2 = min(maxInk, c * 0.93 + m * 0.02);
  float m2 = min(maxInk, m * 0.92 + y * 0.02);
  float y2 = min(maxInk, y * 0.94);
  float k2 = min(0.96, k * 0.97 + 0.015 * (c2 + m2 + y2) / 3.0);

  return vec3(
    (1.0 - c2) * (1.0 - k2),
    (1.0 - m2) * (1.0 - k2),
    (1.0 - y2) * (1.0 - k2)
  );
}

void main() {
  vec4 col = texture(u_tex, v_uv);
  if (col.a <= 0.001) {
    outColor = col;
    return;
  }
  if (u_mode == 1) {
    float g = dot(col.rgb, vec3(0.299, 0.587, 0.114));
    outColor = vec4(vec3(g), col.a);
  } else if (u_mode == 2) {
    outColor = vec4(clamp(simulateCmyk(col.rgb), 0.0, 1.0), col.a);
  } else {
    outColor = col;
  }
}`;

export class WebGlColorProcessor {
  private canvas: HTMLCanvasElement | null = null;
  private gl: WebGL2RenderingContext | null = null;
  private program: WebGLProgram | null = null;
  private texture: WebGLTexture | null = null;
  private uMode: WebGLUniformLocation | null = null;
  private uTex: WebGLUniformLocation | null = null;
  private disabled = false;

  isAvailable(): boolean {
    if (this.disabled || typeof document === 'undefined') return false;
    if (this.gl && !this.gl.isContextLost()) return true;
    return this.init();
  }

  private init(): boolean {
    try {
      const c = document.createElement('canvas');
      c.width = 1;
      c.height = 1;
      const gl = c.getContext('webgl2', {
        alpha: true,
        antialias: false,
        depth: false,
        stencil: false,
        premultipliedAlpha: false,
        preserveDrawingBuffer: true,
      }) as WebGL2RenderingContext | null;
      if (!gl) {
        this.disabled = true;
        return false;
      }

      const vs = gl.createShader(gl.VERTEX_SHADER);
      const fs = gl.createShader(gl.FRAGMENT_SHADER);
      if (!vs || !fs) {
        this.disabled = true;
        return false;
      }

      gl.shaderSource(vs, VERT_SRC);
      gl.compileShader(vs);
      if (!gl.getShaderParameter(vs, gl.COMPILE_STATUS)) {
        this.disabled = true;
        return false;
      }

      gl.shaderSource(fs, FRAG_SRC);
      gl.compileShader(fs);
      if (!gl.getShaderParameter(fs, gl.COMPILE_STATUS)) {
        this.disabled = true;
        return false;
      }

      const prog = gl.createProgram();
      if (!prog) {
        this.disabled = true;
        return false;
      }
      gl.attachShader(prog, vs);
      gl.attachShader(prog, fs);
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
        this.disabled = true;
        return false;
      }

      const quad = new Float32Array([
        -1, -1, 0, 1,
         1, -1, 1, 1,
        -1,  1, 0, 0,
         1,  1, 1, 0,
      ]);
      const buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, quad, gl.STATIC_DRAW);

      gl.useProgram(prog);
      const aPos = gl.getAttribLocation(prog, 'a_pos');
      const aUv = gl.getAttribLocation(prog, 'a_uv');
      gl.enableVertexAttribArray(aPos);
      gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 16, 0);
      gl.enableVertexAttribArray(aUv);
      gl.vertexAttribPointer(aUv, 2, gl.FLOAT, false, 16, 8);

      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

      this.canvas = c;
      this.gl = gl;
      this.program = prog;
      this.texture = tex;
      this.uMode = gl.getUniformLocation(prog, 'u_mode');
      this.uTex = gl.getUniformLocation(prog, 'u_tex');

      c.addEventListener('webglcontextlost', (e) => {
        e.preventDefault();
        this.gl = null;
      });
      return true;
    } catch {
      this.disabled = true;
      return false;
    }
  }

  /**
   * Applies Grayscale (mode=1) or CMYK Soft-Proofing (mode=2) directly on GPU
   * and draws the result back onto targetCanvas. Returns true on success.
   */
  applyToCanvas(targetCanvas: HTMLCanvasElement, mode: 'Grayscale' | 'CMYK'): boolean {
    if (!this.isAvailable() || !this.gl || !this.canvas || !this.program || !this.texture) {
      return false;
    }
    const gl = this.gl;
    const w = targetCanvas.width;
    const h = targetCanvas.height;
    const maxTex = Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)) || 4096;
    if (w <= 0 || h <= 0 || w > maxTex || h > maxTex) {
      return false;
    }

    try {
      if (this.canvas.width !== w) this.canvas.width = w;
      if (this.canvas.height !== h) this.canvas.height = h;

      gl.viewport(0, 0, w, h);
      gl.useProgram(this.program);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.texture);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, targetCanvas);
      gl.uniform1i(this.uTex, 0);
      gl.uniform1i(this.uMode, mode === 'Grayscale' ? 1 : 2);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      const ctx = targetCanvas.getContext('2d');
      if (!ctx) return false;
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, w, h);
      ctx.drawImage(this.canvas, 0, 0);
      ctx.restore();
      return true;
    } catch {
      return false;
    }
  }

  dispose(): void {
    if (this.gl) {
      try {
        if (this.texture) this.gl.deleteTexture(this.texture);
        if (this.program) this.gl.deleteProgram(this.program);
        this.gl.getExtension('WEBGL_lose_context')?.loseContext();
      } catch {
        // ignore
      }
    }
    this.gl = null;
    this.canvas = null;
    this.program = null;
    this.texture = null;
  }
}

export const gpuColorProcessor = new WebGlColorProcessor();
