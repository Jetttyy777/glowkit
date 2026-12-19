// WebGL2 building blocks: programs (compile + link with readable errors, uniform locations taken
// from the shader's own `uniform` declarations), sampler units, textures and render targets.

let strictUniforms = false;

/** Strict uniform checks: reading a uniform a shader never declared throws instead of drawing
 *  wrong. Off by default (it wraps every program's locations in a Proxy); `debug: true` turns it on. */
export function setStrict(on: boolean): void {
  strictUniforms = on;
}

/** Fullscreen triangle from gl_VertexID, no buffers. Pair it with an empty VAO. */
export const FULLSCREEN_VS = `#version 300 es
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

// ---- uniform names, at the type level ----
// A shader written as a plain template literal (no ${...}) has a literal type, so its uniform
// names become the keys of `Program.u` and a typo is a compile error. Generated sources are
// `string`: any key type-checks, and strict mode (setStrict) throws on a name the shader never declared.

type LastWord<S extends string> = S extends `${string} ${infer R}` ? LastWord<R> : S;
type NoArray<S extends string> = S extends `${infer N}[${string}` ? N : S;
type Declared<S extends string> = S extends `${string}uniform ${infer D};${infer Rest}`
  ? NoArray<LastWord<D>> | Declared<Rest>
  : never;
export type UniformNames<S extends string> = string extends S ? string : Declared<S>;

export type Locations<K extends string> = Record<K, WebGLUniformLocation | null>;

export interface Program<K extends string = string> {
  p: WebGLProgram;
  u: Locations<K>;
}

/** Names of every `uniform` the source declares (comments stripped; arrays by their base name). */
export function uniformNames(src: string): string[] {
  const code = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
  const out = new Set<string>();
  for (const m of code.matchAll(/\buniform\s+([^;{]+);/g)) {
    // "highp float a, b[4]" -> a, b
    for (const part of m[1].split(",")) {
      const name = /([A-Za-z_]\w*)\s*(\[[^\]]*\])?\s*$/.exec(part.trim());
      if (name) out.add(name[1]);
    }
  }
  return [...out];
}

/** `log` with the offending source lines under it ("ERROR: 0:42: ..." points at line 42). */
function explain(log: string, src: string): string {
  const lines = src.split("\n");
  const shown = new Set<number>();
  for (const m of log.matchAll(/(?:ERROR|WARNING): \d+:(\d+):/g)) shown.add(Number(m[1]));
  const ctx = [...shown]
    .sort((a, b) => a - b)
    .slice(0, 4)
    .map((n) => `  ${n}| ${(lines[n - 1] ?? "").trim()}`);
  return ctx.length ? `${log.trim()}\n${ctx.join("\n")}` : log.trim();
}

/** Compile + link. Throws with the driver's log and the failing source lines. */
export function compileProgram(gl: WebGL2RenderingContext, vsSrc: string, fsSrc: string): WebGLProgram {
  const made: WebGLShader[] = [];
  const compile = (type: number, src: string) => {
    const sh = gl.createShader(type);
    if (!sh) throw new Error("createShader failed");
    made.push(sh);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(sh) ?? "";
      throw new Error(`${type === gl.VERTEX_SHADER ? "vertex" : "fragment"} shader: ${explain(log, src)}`);
    }
    return sh;
  };
  try {
    const vs = compile(gl.VERTEX_SHADER, vsSrc);
    const fs = compile(gl.FRAGMENT_SHADER, fsSrc);
    const prog = gl.createProgram();
    if (!prog) throw new Error("createProgram failed");
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      const log = gl.getProgramInfoLog(prog) ?? "";
      gl.deleteProgram(prog);
      throw new Error(`link: ${log.trim()}`);
    }
    return prog;
  } finally {
    for (const sh of made) gl.deleteShader(sh); // the program keeps what it linked
  }
}

/** Compile + link, plus a location for every declared uniform (null when the driver dropped it). */
export function program<V extends string, F extends string>(
  gl: WebGL2RenderingContext,
  vs: V,
  fs: F,
): Program<UniformNames<V> | UniformNames<F>> {
  const p = compileProgram(gl, vs, fs);
  const u: Record<string, WebGLUniformLocation | null> = {};
  for (const n of new Set([...uniformNames(vs), ...uniformNames(fs)])) u[n] = gl.getUniformLocation(p, n);
  return { p, u: (strictUniforms ? strict(u) : u) as Locations<UniformNames<V> | UniformNames<F>> };
}

/** Strict mode only: reading a uniform the shader doesn't declare is a typo, say so instead of drawing wrong. */
function strict(u: Record<string, WebGLUniformLocation | null>) {
  return new Proxy(u, {
    get(t, k) {
      if (typeof k === "string" && !(k in t)) throw new Error(`uniform "${k}" is not declared in this shader`);
      return t[k as string];
    },
  });
}

/** Fixed sampler units for a program (set once; leaves no program bound). */
export function samplers<K extends string>(gl: WebGL2RenderingContext, pr: Program<K>, units: Partial<Record<K, number>>): void {
  gl.useProgram(pr.p);
  for (const k in units) gl.uniform1i(pr.u[k], units[k]!);
  gl.useProgram(null);
}

export interface TexOpts {
  /** Mip levels (default 1). */
  levels?: number;
  /** Default LINEAR for both filters. */
  min?: number;
  mag?: number;
  /** Default CLAMP_TO_EDGE. */
  wrap?: number;
}

/** Immutable 2D texture, bound on the active unit when this returns. */
export function makeTexture(
  gl: WebGL2RenderingContext,
  w: number,
  h: number,
  format: number,
  o: TexOpts = {},
): WebGLTexture {
  const t = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texStorage2D(gl.TEXTURE_2D, o.levels ?? 1, format, w, h);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, o.min ?? gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, o.mag ?? gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, o.wrap ?? gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, o.wrap ?? gl.CLAMP_TO_EDGE);
  return t;
}

/** Square n x n render target: RGBA16F when `float`, else RGBA8. Bound on the active unit. */
export function makeTarget(gl: WebGL2RenderingContext, n: number, float: boolean, wrap: number): WebGLTexture {
  return makeTexture(gl, n, n, float ? gl.RGBA16F : gl.RGBA8, { wrap });
}

/** Can this context render into RGBA16F? (EXT_color_buffer_float, near universal on desktop.)
 *  Probes with a tiny target on `fbo` and leaves no framebuffer bound. */
export function canRenderFloat(gl: WebGL2RenderingContext, fbo: WebGLFramebuffer): boolean {
  if (!gl.getExtension("EXT_color_buffer_float")) return false;
  const t = makeTarget(gl, 4, true, gl.CLAMP_TO_EDGE);
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
  const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, null, 0);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.deleteTexture(t);
  return ok;
}
