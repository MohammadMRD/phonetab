// OpenGL ES 3.0 for the device, on WebGL 2. The runtime calls functions by number, with integers and addresses in one list and
// floats in another, as on the processors of phones. What WebGL does not have is made here: names for objects, vertices and indices
// in the memory of the app, mapped buffers, several contexts, and old shaders that use extensions.
'use strict';
function openGL({ buffer, alloc, free, log }) {
  const canvas = new OffscreenCanvas(1, 1);
  const gl = canvas.getContext('webgl2', { alpha: true, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance' });
  if (!gl) return null;
  const has = new Set(gl.getSupportedExtensions()); for (const e of has) if (e !== 'WEBGL_lose_context') gl.getExtension(e);
  const debug = gl.getExtension('WEBGL_debug_renderer_info'), card = gl.getParameter(debug ? debug.UNMASKED_RENDERER_WEBGL : gl.RENDERER);
  // A program that only looks like a card is slower than the renderer of the device. And every OpenGL ES 3 has the pictures of ETC2, which some computers lack.
  if (/SwiftShader|llvmpipe|Basic Render|Software/i.test(card) || !has.has('WEBGL_compressed_texture_etc')) { log(`no use of the graphics card: ${card}`); return null; }

  // ---- memory of the device ----
  let U8, I8, U16, I16, U32, I32, F32, ip = 0, fp = 0;
  const views = () => { const b = buffer(); if (U8 && U8.buffer === b) return; U8 = new Uint8Array(b); I8 = new Int8Array(b); U16 = new Uint16Array(b); I16 = new Int16Array(b); U32 = new Uint32Array(b); I32 = new Int32Array(b); F32 = new Float32Array(b); };
  const dec = new TextDecoder(), enc = new TextEncoder();
  const u = k => U32[ip + 2 * k], n = k => I32[ip + 2 * k], z = k => (U32[ip + 2 * k] & 255) !== 0, f = k => F32[fp + k];
  const w32 = (p, v) => { if (p) I32[p >> 2] = v; };
  const text = p => { let e = p; while (U8[e]) e++; return dec.decode(U8.slice(p, e)); };
  const give = (s, max, len, to) => { const b = enc.encode(s), k = Math.max(0, Math.min(b.length, max - 1)); if (to && max > 0) { U8.set(b.subarray(0, k), to); U8[to + k] = 0; } w32(len, k); };
  const kept = new Map(), constant = s => { let p = kept.get(s); if (!p) { const b = enc.encode(s); p = alloc(b.length + 1); views(); U8.set(b, p); U8[p + b.length] = 0; kept.set(s, p); } return p; };

  // ---- names ----
  const table = make => { const l = [null]; let last = 0; return {
    of: k => k ? (l[k] ||= name(make(), k)) : null, put: o => { while (l[++last]); l[last] = o; return name(o, last)._n; },
    gen(c, p) { for (let i = 0; i < c; i++) { while (l[++last]); l[last] = name(make(), last); U32[(p >> 2) + i] = last; } },
    drop(k) { const o = l[k]; l[k] = undefined; return o; }, has: k => +!!l[k], peek: k => l[k] ?? null, all: () => l.filter(Boolean) } };
  const name = (o, k) => { o._n = k; return o; };
  const bufs = table(() => gl.createBuffer()), texs = table(() => gl.createTexture()), fbs = table(() => gl.createFramebuffer()), rbs = table(() => gl.createRenderbuffer());
  const samplers = table(() => gl.createSampler()), queries = table(() => gl.createQuery()), feeds = table(() => gl.createTransformFeedback()), syncs = table(() => null);
  const vaos = table(() => ({ vao: gl.createVertexArray(), attr: [], elem: 0 })), shaders = table(() => null), progs = table(() => null);
  let err = 0;
  const fail = e => { err ||= e; return 0; };

  // ---- contexts: one of WebGL, whose settings are exchanged ----
  // Each context knows its settings: what they are called here, and the call that makes them. WebGL is not asked, for that would mean to wait for the card, and is not told what it knows.
  const BOTH = [gl.FRONT, gl.BACK], sides = s => s === gl.FRONT_AND_BACK ? BOTH : [s];
  const FIRST = new Map([
    ...[gl.BLEND, gl.CULL_FACE, gl.DEPTH_TEST, gl.POLYGON_OFFSET_FILL, gl.SAMPLE_ALPHA_TO_COVERAGE, gl.SAMPLE_COVERAGE, gl.SCISSOR_TEST, gl.STENCIL_TEST, gl.RASTERIZER_DISCARD].map(e => [e, ['disable', e]]), [gl.DITHER, ['enable', gl.DITHER]],
    ...[gl.ARRAY_BUFFER, gl.COPY_READ_BUFFER, gl.COPY_WRITE_BUFFER, gl.PIXEL_PACK_BUFFER, gl.PIXEL_UNPACK_BUFFER, gl.UNIFORM_BUFFER, gl.TRANSFORM_FEEDBACK_BUFFER].map(t => [t, ['bindBuffer', t, null]]),
    ...[[gl.PACK_ALIGNMENT, 4], [gl.PACK_ROW_LENGTH, 0], [gl.PACK_SKIP_PIXELS, 0], [gl.PACK_SKIP_ROWS, 0], [gl.UNPACK_ALIGNMENT, 4], [gl.UNPACK_ROW_LENGTH, 0], [gl.UNPACK_IMAGE_HEIGHT, 0], [gl.UNPACK_SKIP_PIXELS, 0], [gl.UNPACK_SKIP_ROWS, 0], [gl.UNPACK_SKIP_IMAGES, 0]].map(([e, v]) => [e, ['pixelStorei', e, v]]),
    [gl.DRAW_FRAMEBUFFER, ['bindFramebuffer', gl.DRAW_FRAMEBUFFER, null]], [gl.READ_FRAMEBUFFER, ['bindFramebuffer', gl.READ_FRAMEBUFFER, null]], [gl.RENDERBUFFER, ['bindRenderbuffer', gl.RENDERBUFFER, null]], ['program', ['useProgram', null]],
    ['view', ['viewport', 0, 0, 1, 1]], ['box', ['scissor', 0, 0, 1, 1]], ['clear', ['clearColor', 0, 0, 0, 0]], ['cleard', ['clearDepth', 1]], ['clears', ['clearStencil', 0]], ['mask', ['colorMask', true, true, true, true]], ['maskd', ['depthMask', true]], ['depth', ['depthFunc', gl.LESS]], ['range', ['depthRange', 0, 1]],
    ['eq', ['blendEquationSeparate', gl.FUNC_ADD, gl.FUNC_ADD]], ['mix', ['blendFuncSeparate', gl.ONE, gl.ZERO, gl.ONE, gl.ZERO]], ['tint', ['blendColor', 0, 0, 0, 0]], ['cull', ['cullFace', gl.BACK]], ['front', ['frontFace', gl.CCW]], ['offset', ['polygonOffset', 0, 0]], ['cover', ['sampleCoverage', 1, false]],
    ...BOTH.flatMap(f => [['func' + f, ['stencilFuncSeparate', f, gl.ALWAYS, 0, 0xffffffff]], ['op' + f, ['stencilOpSeparate', f, gl.KEEP, gl.KEEP, gl.KEEP]], ['write' + f, ['stencilMaskSeparate', f, 0xffffffff]]]),
  ]);
  const TEXTURES = [gl.TEXTURE_2D, gl.TEXTURE_CUBE_MAP, gl.TEXTURE_3D, gl.TEXTURE_2D_ARRAY];
  const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]), get = e => gl.getParameter(e);
  function let_(key, ...how) { const l = cur.set, was = l.get(key) ?? FIRST.get(key); if (was && same(was, how)) return; l.set(key, how); gl[how[0]](...how.slice(1)); }
  function swap(from, to) { for (const key of new Set([...from.keys(), ...to.keys()])) { const a = from.get(key) ?? FIRST.get(key), b = to.get(key) ?? FIRST.get(key); if (b && !(a && same(a, b))) gl[b[0]](...b.slice(1)); } }
  /** An object is gone: nobody has it bound any more. */
  const unbound = o => { for (const c of ctxs.values()) for (const how of c.set.values()) for (let i = 1; i < how.length; i++) if (how[i] === o) how[i] = null; };
  const setting = key => cur.set.get(key) ?? FIRST.get(key);
  /** Textures and samplers, for each unit: 2D, cube, 3D, list, sampler. They are many, so nobody asks WebGL for them; only what differs is changed. */
  function rebind(from, to) {
    for (let i = 0; i < Math.max(from.tex.length, to.tex.length); i++) {
      const a = from.tex[i] ?? NOTHING, b = to.tex[i] ?? NOTHING;
      if (a.every((x, k) => x === b[k])) continue;
      gl.activeTexture(gl.TEXTURE0 + i); TEXTURES.forEach((t, k) => { if (a[k] !== b[k]) gl.bindTexture(t, b[k]); }); if (a[4] !== b[4]) gl.bindSampler(i, b[4]);
    }
    gl.activeTexture(gl.TEXTURE0 + to.unit);
  }
  const NOTHING = [null, null, null, null, null], none = { tex: [], unit: 0, set: new Map() }, unit = i => cur.tex[i] ||= [...NOTHING];
  const ctxs = new Map(); let last = 0, cur = null;
  const create = () => { ctxs.set(++last, { set: new Map(), own: { vao: gl.createVertexArray(), attr: [], elem: 0 }, vao: null, arr: 0, pack: 0, unpack: 0, tex: [], unit: 0 }); return last; };
  const current = h => { const c = ctxs.get(h); if (!c || c === cur) return; swap((cur ?? none).set, c.set); rebind(cur ?? none, c); cur = c; gl.bindVertexArray((c.vao || c.own).vao); };
  const destroy = h => { const c = ctxs.get(h); if (!c) return; gl.deleteVertexArray(c.own.vao); ctxs.delete(h); if (cur === c) { swap(c.set, none.set); rebind(c, none); cur = null; } };

  // ---- vertices and indices in the memory of the app ----
  const SIZE = { 0x1400: 1, 0x1401: 1, 0x1402: 2, 0x1403: 2, 0x1404: 4, 0x1405: 4, 0x1406: 4, 0x140b: 2 }, wide = t => SIZE[t] ?? 4;
  const stream = gl.createBuffer(), indices = gl.createBuffer(), here = () => cur.vao || cur.own;
  const attr = k => here().attr[k] ||= { on: false, own: false, size: 4, type: 0x1406, norm: false, stride: 0, p: 0, int: false, div: 0 };
  /** Bring those that lie in memory to the card: vertices from..to, so many instances. */
  function bring(from, to, inst) {
    const l = here().attr.map((a, k) => ({ a, k })).filter(({ a }) => a && a.on && a.own);
    if (!l.length) return;
    let at = 0; const parts = [];
    for (const { a, k } of l.sort((x, y) => x.a.p - y.a.p)) {
      const one = a.size * (a.type === 0x8368 || a.type === 0x8d9f ? 1 : wide(a.type)), step = a.stride || one, [s, e] = a.div ? [0, Math.ceil(inst / a.div)] : [from, to], p = a.p + s * step, end = a.p + (e - 1) * step + one;
      const q = parts.at(-1);
      // several of them, one beside the other
      const i = q && q.step === step && p - q.p < step && !a.div === !q.div ? q : (parts.push({ p, end, step, div: a.div, at: 0, l: [] }), parts.at(-1));
      i.end = Math.max(i.end, end); i.l.push([a, k, p]);
    }
    for (const q of parts) { q.at = at; at += q.end - q.p + 7 & ~7; }
    gl.bindBuffer(gl.ARRAY_BUFFER, stream); gl.bufferData(gl.ARRAY_BUFFER, at, gl.STREAM_DRAW);
    for (const q of parts) {
      if (q.end > q.p) gl.bufferSubData(gl.ARRAY_BUFFER, q.at, U8, q.p, q.end - q.p);
      for (const [a, k, p] of q.l) if (a.int) gl.vertexAttribIPointer(k, a.size, a.type, q.step, q.at + p - q.p); else gl.vertexAttribPointer(k, a.size, a.type, a.norm, q.step, q.at + p - q.p);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, bufs.of(cur.arr));
  }
  const lies = all => { const l = here().attr.filter(a => a && a.on && !a.div); return all ? l.length > 0 && l.every(a => a.own) : here().attr.some(a => a && a.on && a.own); };
  function arrays(mode, first, count, inst) {
    if (count <= 0 || inst === 0) return 0;
    if (lies(false)) { if (lies(true)) { bring(first, first + count, inst ?? 1); first = 0; } else bring(0, first + count, inst ?? 1); }
    if (inst === undefined) gl.drawArrays(mode, first, count); else gl.drawArraysInstanced(mode, first, count, inst);
    return 0;
  }
  function elements(mode, count, type, p, inst) {
    if (count <= 0 || inst === 0) return 0;
    const v = here(), s = wide(type), all = s === 1 ? U8 : s === 2 ? U16 : U32;
    let l = null;
    if (!v.elem) { l = p % s ? new all.constructor(U8.slice(p, p + count * s).buffer) : all.subarray(p / s, p / s + count); }
    if (lies(false)) {
      if (!l) { l = new all.constructor(count); gl.getBufferSubData(gl.ELEMENT_ARRAY_BUFFER, p, l); }
      const none = s === 1 ? 255 : s === 2 ? 65535 : 0xffffffff; let top = 0; for (let i = 0; i < count; i++) { const x = l[i]; if (x > top && x !== none) top = x; }
      bring(0, top + 1, inst ?? 1);
    }
    if (!v.elem) { gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indices); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, l, gl.STREAM_DRAW); p = 0; }
    if (inst === undefined) gl.drawElements(mode, count, type, p); else gl.drawElementsInstanced(mode, count, type, p, inst);
    if (!v.elem) gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null);
    return 0;
  }
  function pointer(k, size, type, norm, stride, p, int) {
    Object.assign(attr(k), { size, type, norm, stride, p, int, own: !cur.arr });
    if (cur.arr) { if (int) gl.vertexAttribIPointer(k, size, type, stride, p); else gl.vertexAttribPointer(k, size, type, norm, stride, p); }
    return 0;
  }

  // ---- mapped buffers ----
  const maps = new Map(), bound = t => t === gl.ELEMENT_ARRAY_BUFFER ? here().elem : t === gl.ARRAY_BUFFER ? cur.arr : t === gl.PIXEL_PACK_BUFFER ? cur.pack : t === gl.PIXEL_UNPACK_BUFFER ? cur.unpack : gl.getParameter({ 0x8f36: 0x8f36, 0x8f37: 0x8f37, 0x8a11: 0x8a28, 0x8c8e: 0x8c8f }[t])?._n ?? 0;
  function map(t, off, size, access) {
    const b = bound(t); if (!b || maps.has(b) || size <= 0) return fail(gl.INVALID_OPERATION);
    const p = alloc(size); views();
    if (access & 1 || !(access & 12)) gl.getBufferSubData(t, off, U8, p, size);
    maps.set(b, { p, off, size, access });
    return p;
  }
  function unmap(t) {
    const b = bound(t), m = maps.get(b); if (!m) return fail(gl.INVALID_OPERATION);
    if (m.access & 2 && !(m.access & 16)) gl.bufferSubData(t, m.off, U8, m.p, m.size);
    maps.delete(b); free(m.p, m.size);
    return 1;
  }

  // ---- pictures ----
  const SIZED = { '1908,1406': 0x8814, '1907,1406': 0x8815, '1908,140b': 0x881a, '1907,140b': 0x881b, '1903,1406': 0x822e, '1903,140b': 0x822d, '8227,1406': 0x8230, '8227,140b': 0x822f, '1903,1401': 0x8229, '8227,1401': 0x822b, '1902,1403': 0x81a5, '1902,1405': 0x81a6, '1902,1406': 0x8cac, '84f9,84fa': 0x88f0, '84f9,8dad': 0x8cad, '8c40,1401': 0x8c41, '8c42,1401': 0x8c43 };
  const kinds = (i, fm, t) => { if (t === 0x8d61) t = 0x140b; if (i === 0x80e1) i = 0x1908; if (i === 0x93a1) i = 0x8058; const plain = fm === 0x80e1 ? 0x1908 : fm; if (i === plain) i = SIZED[plain.toString(16) + ',' + t.toString(16)] ?? i; return [i, plain === 0x8c40 ? 0x1907 : plain === 0x8c42 ? 0x1908 : plain, t, fm === 0x80e1]; };
  const view = t => { switch (t) { case 0x1400: return I8; case 0x1402: return I16; case 0x1403: case 0x8363: case 0x8033: case 0x8034: case 0x140b: return U16; case 0x1404: return I32; case 0x1405: case 0x8368: case 0x8c3b: case 0x8c3e: case 0x84fa: return U32; case 0x1406: return F32; default: return U8; } };
  /** Pixels at an address, as WebGL wants them: a list and where in it they begin */
  function pixels(p, t, turn, w, h, d) {
    const v = view(t), s = v.BYTES_PER_ELEMENT;
    if (!turn) return p % s ? [new v.constructor(U8.slice(p, p + (U8.length - p & ~7)).buffer), 0] : [v, p / s];
    const row = setting(gl.UNPACK_ROW_LENGTH)[2] || w, o = U8.slice(p, p + (row * (setting(gl.UNPACK_IMAGE_HEIGHT)[2] || h) * d + setting(gl.UNPACK_SKIP_PIXELS)[2] + setting(gl.UNPACK_SKIP_ROWS)[2] * row) * 4);
    for (let i = 0; i < o.length; i += 4) { const x = o[i]; o[i] = o[i + 2]; o[i + 2] = x; }
    return [o, 0];
  }
  const picture = (fn, head, w, h, d, fm, t, turn, p) => { if (cur.unpack) gl[fn](...head, fm, t, p); else if (!p) { if (/Sub/.test(fn)) return 0; gl[fn](...head, fm, t, null); } else gl[fn](...head, fm, t, ...pixels(p, t, turn, w, h, d)); return 0; };
  const packed = (fn, head, size, p) => { if (cur.unpack) gl[fn](...head, size, p); else gl[fn](...head, U8, p, size); return 0; };

  // ---- shaders ----
  /** The same text as a shader of version 3: old ones cannot ask for extensions in WebGL 2. */
  function newer(s, vertex) {
    const body = s.replace(/^[ \t]*#version.*$/m, '').replace(/^[ \t]*#extension.*$/gm, ''), many = /gl_FragData/.test(body);
    const names = { attribute: 'in', varying: vertex ? 'out' : 'in', texture2D: 'texture', textureCube: 'texture', texture2DProj: 'textureProj', texture2DLod: 'textureLod', texture2DProjLod: 'textureProjLod', textureCubeLod: 'textureLod', texture2DLodEXT: 'textureLod', textureCubeLodEXT: 'textureLod', texture2DGradEXT: 'textureGrad', textureCubeGradEXT: 'textureGrad', gl_FragDepthEXT: 'gl_FragDepth', gl_FragColor: 'pt_color', gl_FragData: 'pt_data', GL_OES_standard_derivatives: '1', GL_EXT_shader_texture_lod: '1',
      // names that were free before
      texture: 'pt_texture', sample: 'pt_sample', smooth: 'pt_smooth', flat: 'pt_flat', layout: 'pt_layout', in_: 'in_', uint: 'pt_uint', switch: 'pt_switch', case: 'pt_case' };
    const o = body.replace(/\b[A-Za-z_]\w*\b/g, w => Object.hasOwn(names, w) ? names[w] : w);
    return `#version 300 es\n${vertex ? '' : 'precision mediump float;\n' + (many ? `layout(location=0) out highp vec4 pt_data[${gl.getParameter(gl.MAX_DRAW_BUFFERS)}];\n` : 'layout(location=0) out highp vec4 pt_color;\n')}#line 1\n${o}`;
  }
  const build = (kind, s) => { const x = gl.createShader(kind); gl.shaderSource(x, s); gl.compileShader(x); return x; };
  const next = s => s.next ||= build(s.kind, newer(s.src, s.kind === gl.VERTEX_SHADER));
  const old = s => !/^\s*#version\s+3/m.test(s.src), ok = x => gl.getShaderParameter(x, gl.COMPILE_STATUS);
  function compile(s) {
    if (s.next) { gl.deleteShader(s.next); s.next = null; }
    gl.shaderSource(s.gl, s.src); gl.compileShader(s.gl);
    // asking costs time, so only those are asked that may need the other way
    s.other = old(s) && /#extension|for\s*\(|while/.test(s.src) && !ok(s.gl) && ok(next(s));
  }
  function link(p) {
    const l = p.sh.map(k => shaders.peek(k)).filter(Boolean), other = l.some(s => s.other) && l.every(old);
    for (const x of gl.getAttachedShaders(p.gl)) gl.detachShader(p.gl, x);
    for (const s of l) gl.attachShader(p.gl, other ? next(s) : s.gl);
    gl.linkProgram(p.gl); p.locs = null;
  }
  /** Uniforms have numbers, and the elements of a list follow each other. */
  function locs(p) {
    if (p.locs) return p.locs;
    const l = { at: [], by: new Map() };
    if (gl.getProgramParameter(p.gl, gl.LINK_STATUS)) for (let i = 0, c = gl.getProgramParameter(p.gl, gl.ACTIVE_UNIFORMS); i < c; i++) {
      const a = gl.getActiveUniform(p.gl, i), base = a.name.replace(/\[0\]$/, ''); if (!gl.getUniformLocation(p.gl, a.name)) continue;
      l.by.set(base, l.at.length); if (base !== a.name) l.by.set(a.name, l.at.length);
      for (let k = 0; k < a.size; k++) { if (k) l.by.set(`${base}[${k}]`, l.at.length); l.at.push(gl.getUniformLocation(p.gl, k ? `${base}[${k}]` : a.name)); }
    }
    return p.locs = l;
  }
  const loc = k => k < 0 || !cur.prog ? null : locs(cur.prog).at[k] ?? null;

  // ---- answers ----
  const plain = v => v === null || v === undefined ? [0] : typeof v === 'object' ? 'length' in v ? [...v].map(Number) : [v._n ?? 0] : [Number(v)];
  const tex = k => cur.tex[cur.unit]?.[k]?._n ?? 0;
  const OWN = { 0x0ba2: () => setting('view').slice(1), 0x0c10: () => setting('box').slice(1), 0x8ca6: () => setting(gl.DRAW_FRAMEBUFFER)[2]?._n ?? 0, 0x8caa: () => setting(gl.READ_FRAMEBUFFER)[2]?._n ?? 0, 0x8ca7: () => setting(gl.RENDERBUFFER)[2]?._n ?? 0, 0x84e0: () => gl.TEXTURE0 + cur.unit, 0x8069: () => tex(0), 0x8514: () => tex(1), 0x821b: () => 3, 0x821c: () => 0, 0x821d: () => exts.length, 0x86a2: () => get(0x86a3).length, 0x8894: () => cur.arr, 0x8895: () => here().elem, 0x85b5: () => cur.vao?._n ?? 0, 0x8b8d: () => cur.prog?._n ?? 0 };
  const number = e => plain(OWN[e] ? OWN[e]() : get(e));
  const EXT = { EXT_texture_filter_anisotropic: 'GL_EXT_texture_filter_anisotropic', WEBGL_compressed_texture_astc: 'GL_KHR_texture_compression_astc_ldr', WEBGL_compressed_texture_s3tc: 'GL_EXT_texture_compression_s3tc', WEBGL_compressed_texture_s3tc_srgb: 'GL_EXT_texture_sRGB', EXT_color_buffer_float: 'GL_EXT_color_buffer_float', EXT_color_buffer_half_float: 'GL_EXT_color_buffer_half_float', OES_texture_float_linear: 'GL_OES_texture_float_linear', EXT_float_blend: 'GL_EXT_float_blend' };
  const exts = 'GL_OES_rgb8_rgba8 GL_OES_texture_npot GL_OES_packed_depth_stencil GL_OES_depth24 GL_OES_depth_texture GL_OES_element_index_uint GL_OES_standard_derivatives GL_OES_vertex_array_object GL_OES_mapbuffer GL_EXT_discard_framebuffer GL_OES_texture_half_float GL_OES_texture_half_float_linear GL_OES_texture_float GL_EXT_shader_texture_lod'.split(' ').concat(Object.keys(EXT).filter(e => has.has(e)).map(e => EXT[e]));
  const list = (l, p, float) => { if (p) for (let i = 0; i < l.length; i++) if (float) F32[(p >> 2) + i] = l[i]; else I32[(p >> 2) + i] = l[i]; return 0; };
  const info = s => s ?? '', size = s => { const k = enc.encode(info(s)).length; return k ? k + 1 : 0; };
  const longest = (p, c, one) => { let m = 0; for (let i = 0; i < gl.getProgramParameter(p, c); i++) m = Math.max(m, one(i).length + 1); return m; };

  // ---- the functions ----
  const drop = (t, del) => () => { for (let i = 0; i < n(0); i++) { const o = t.drop(U32[(u(1) >> 2) + i]); if (o) del(o); } return 0; };
  const F = {
    glGetError: () => { const e = err || gl.getError(); err = 0; return e; },
    glGetString: () => constant({ 0x1f00: 'WebGL', 0x1f01: card, 0x1f02: 'OpenGL ES 3.0 ' + gl.getParameter(gl.VERSION), 0x8b8c: 'OpenGL ES GLSL ES 3.00', 0x1f03: exts.join(' ') }[u(0)] ?? ''),
    glGetStringi: () => constant(exts[u(1)] ?? ''),
    glGetIntegerv: () => list(number(u(0)), u(1)), glGetFloatv: () => list(number(u(0)), u(1), true),
    glGetBooleanv: () => { number(u(0)).forEach((v, i) => U8[u(1) + i] = +!!v); return 0; }, glGetInteger64v: () => { number(u(0)).forEach((v, i) => { I32[(u(1) >> 2) + 2 * i] = v; I32[(u(1) >> 2) + 2 * i + 1] = Math.floor(v / 2 ** 32); }); return 0; },
    glFlush: () => gl.flush(), glFinish: () => gl.finish(), glHint: () => 0, glReleaseShaderCompiler: () => 0, glGetGraphicsResetStatus: () => 0,

    // buffers
    glGenBuffers: () => bufs.gen(n(0), u(1)), glDeleteBuffers: drop(bufs, o => { const k = o._n; if (cur.arr === k) cur.arr = 0; if (cur.pack === k) cur.pack = 0; if (cur.unpack === k) cur.unpack = 0; unbound(o); if (here().elem === k) here().elem = 0; const m = maps.get(k); if (m) { free(m.p, m.size); maps.delete(k); } gl.deleteBuffer(o); }), glIsBuffer: () => bufs.has(u(0)),
    glBindBuffer: () => { if (u(0) === gl.ARRAY_BUFFER) cur.arr = u(1); if (u(0) === gl.PIXEL_PACK_BUFFER) cur.pack = u(1); if (u(0) === gl.PIXEL_UNPACK_BUFFER) cur.unpack = u(1); if (u(0) === gl.ELEMENT_ARRAY_BUFFER) here().elem = u(1); if (u(0) === gl.ELEMENT_ARRAY_BUFFER) gl.bindBuffer(u(0), bufs.of(u(1))); else let_(u(0), 'bindBuffer', u(0), bufs.of(u(1))); },
    glBindBufferBase: () => { const b = bufs.of(u(2)); gl.bindBufferBase(u(0), u(1), b); cur.set.set(u(0), ['bindBuffer', u(0), b]); }, glBindBufferRange: () => { const b = bufs.of(u(2)); gl.bindBufferRange(u(0), u(1), b, u(3), u(4)); cur.set.set(u(0), ['bindBuffer', u(0), b]); },
    glBufferData: () => { if (u(2) && u(1)) gl.bufferData(u(0), U8, u(3), u(2), u(1)); else gl.bufferData(u(0), u(1), u(3)); }, glBufferSubData: () => { if (u(2)) gl.bufferSubData(u(0), u(1), U8, u(3), u(2)); },
    glCopyBufferSubData: () => gl.copyBufferSubData(u(0), u(1), u(2), u(3), u(4)),
    glMapBufferRange: () => map(u(0), u(1), u(2), u(3)), glUnmapBuffer: () => unmap(u(0)), glFlushMappedBufferRange: () => { const m = maps.get(bound(u(0))); if (m && u(2)) gl.bufferSubData(u(0), m.off + u(1), U8, m.p + u(1), u(2)); },
    glGetBufferParameteriv: () => { const m = maps.get(bound(u(0))); w32(u(2), u(1) === 0x88bc ? +!!m : u(1) === 0x9120 ? m?.size ?? 0 : u(1) === 0x9121 ? m?.off ?? 0 : u(1) === 0x911f ? m?.access ?? 0 : gl.getBufferParameter(u(0), u(1))); },
    glGetBufferPointerv: () => { w32(u(2), maps.get(bound(u(0)))?.p ?? 0); w32(u(2) + 4, 0); },

    // vertices
    glGenVertexArrays: () => vaos.gen(n(0), u(1)), glDeleteVertexArrays: drop(vaos, o => { if (cur.vao === o) { cur.vao = null; gl.bindVertexArray(cur.own.vao); } gl.deleteVertexArray(o.vao); }), glIsVertexArray: () => vaos.has(u(0)),
    glBindVertexArray: () => { cur.vao = vaos.of(u(0)); gl.bindVertexArray(here().vao); },
    glEnableVertexAttribArray: () => { attr(u(0)).on = true; gl.enableVertexAttribArray(u(0)); }, glDisableVertexAttribArray: () => { attr(u(0)).on = false; gl.disableVertexAttribArray(u(0)); },
    glVertexAttribPointer: () => pointer(u(0), n(1), u(2), z(3), n(4), u(5), false), glVertexAttribIPointer: () => pointer(u(0), n(1), u(2), false, n(3), u(4), true),
    glVertexAttribDivisor: () => { attr(u(0)).div = u(1); gl.vertexAttribDivisor(u(0), u(1)); },
    glVertexAttribI4i: () => gl.vertexAttribI4i(u(0), n(1), n(2), n(3), n(4)), glVertexAttribI4ui: () => gl.vertexAttribI4ui(u(0), u(1), u(2), u(3), u(4)), glVertexAttribI4iv: () => gl.vertexAttribI4iv(u(0), I32.slice(u(1) >> 2, (u(1) >> 2) + 4)), glVertexAttribI4uiv: () => gl.vertexAttribI4uiv(u(0), U32.slice(u(1) >> 2, (u(1) >> 2) + 4)),
    glGetVertexAttribiv: () => list(plain(u(1) === 0x889f ? here().attr[u(0)]?.own ? 0 : gl.getVertexAttrib(u(0), u(1)) : gl.getVertexAttrib(u(0), u(1))), u(2)), glGetVertexAttribfv: () => list(plain(gl.getVertexAttrib(u(0), u(1))), u(2), true), glGetVertexAttribPointerv: () => { w32(u(2), here().attr[u(0)]?.p ?? 0); w32(u(2) + 4, 0); },
    glDrawArrays: () => arrays(u(0), n(1), n(2)), glDrawArraysInstanced: () => arrays(u(0), n(1), n(2), n(3)), glDrawElements: () => elements(u(0), n(1), u(2), u(3)), glDrawElementsInstanced: () => elements(u(0), n(1), u(2), u(3), n(4)), glDrawRangeElements: () => elements(u(0), n(3), u(4), u(5)),

    // textures
    glGenTextures: () => texs.gen(n(0), u(1)), glDeleteTextures: drop(texs, o => { for (const c of ctxs.values()) for (const l of c.tex) if (l) for (let k = 0; k < 4; k++) if (l[k] === o) l[k] = null; gl.deleteTexture(o); }), glIsTexture: () => texs.has(u(0)), glActiveTexture: () => { cur.unit = u(0) - gl.TEXTURE0; gl.activeTexture(u(0)); },
    glBindTexture: () => { const t = texs.of(u(1)), k = TEXTURES.indexOf(u(0)); if (k >= 0) unit(cur.unit)[k] = t; gl.bindTexture(u(0), t); },
    glTexParameteri: () => gl.texParameteri(u(0), u(1), n(2)), glTexParameterf: () => gl.texParameterf(u(0), u(1), f(0)), glTexParameteriv: () => gl.texParameteri(u(0), u(1), I32[u(2) >> 2]), glTexParameterfv: () => gl.texParameterf(u(0), u(1), F32[u(2) >> 2]),
    glGetTexParameteriv: () => list(plain(gl.getTexParameter(u(0), u(1))), u(2)), glGetTexParameterfv: () => list(plain(gl.getTexParameter(u(0), u(1))), u(2), true), glGenerateMipmap: () => gl.generateMipmap(u(0)), glPixelStorei: () => let_(u(0), 'pixelStorei', u(0), n(1)),
    glTexImage2D: () => { const [i, fm, t, turn] = kinds(u(2), u(6), u(7)); return picture('texImage2D', [u(0), n(1), i, n(3), n(4), n(5)], n(3), n(4), 1, fm, t, turn, u(8)); },
    glTexSubImage2D: () => { const [, fm, t, turn] = kinds(0, u(6), u(7)); return picture('texSubImage2D', [u(0), n(1), n(2), n(3), n(4), n(5)], n(4), n(5), 1, fm, t, turn, u(8)); },
    glTexImage3D: () => { const [i, fm, t, turn] = kinds(u(2), u(7), u(8)); return picture('texImage3D', [u(0), n(1), i, n(3), n(4), n(5), n(6)], n(3), n(4), n(5), fm, t, turn, u(9)); },
    glTexSubImage3D: () => { const [, fm, t, turn] = kinds(0, u(8), u(9)); return picture('texSubImage3D', [u(0), n(1), n(2), n(3), n(4), n(5), n(6), n(7)], n(5), n(6), n(7), fm, t, turn, u(10)); },
    glTexStorage2D: () => gl.texStorage2D(u(0), n(1), kinds(u(2), 0, 0)[0], n(3), n(4)), glTexStorage3D: () => gl.texStorage3D(u(0), n(1), kinds(u(2), 0, 0)[0], n(3), n(4), n(5)),
    glCompressedTexImage2D: () => packed('compressedTexImage2D', [u(0), n(1), u(2), n(3), n(4), n(5)], u(6), u(7)), glCompressedTexSubImage2D: () => packed('compressedTexSubImage2D', [u(0), n(1), n(2), n(3), n(4), n(5), u(6)], u(7), u(8)),
    glCompressedTexImage3D: () => packed('compressedTexImage3D', [u(0), n(1), u(2), n(3), n(4), n(5), n(6)], u(7), u(8)), glCompressedTexSubImage3D: () => packed('compressedTexSubImage3D', [u(0), n(1), n(2), n(3), n(4), n(5), n(6), n(7), u(8)], u(9), u(10)),
    glCopyTexImage2D: () => gl.copyTexImage2D(u(0), n(1), u(2), n(3), n(4), n(5), n(6), n(7)), glCopyTexSubImage2D: () => gl.copyTexSubImage2D(u(0), n(1), n(2), n(3), n(4), n(5), n(6), n(7)), glCopyTexSubImage3D: () => gl.copyTexSubImage3D(u(0), n(1), n(2), n(3), n(4), n(5), n(6), n(7), n(8)),
    glGenSamplers: () => samplers.gen(n(0), u(1)), glDeleteSamplers: drop(samplers, o => { for (const c of ctxs.values()) for (const l of c.tex) if (l && l[4] === o) l[4] = null; gl.deleteSampler(o); }), glIsSampler: () => samplers.has(u(0)), glBindSampler: () => { unit(u(0))[4] = samplers.of(u(1)); gl.bindSampler(u(0), samplers.of(u(1))); }, glSamplerParameteri: () => gl.samplerParameteri(samplers.of(u(0)), u(1), n(2)), glSamplerParameterf: () => gl.samplerParameterf(samplers.of(u(0)), u(1), f(0)),
    glSamplerParameteriv: () => gl.samplerParameteri(samplers.of(u(0)), u(1), I32[u(2) >> 2]), glSamplerParameterfv: () => gl.samplerParameterf(samplers.of(u(0)), u(1), F32[u(2) >> 2]), glGetSamplerParameteriv: () => list(plain(gl.getSamplerParameter(samplers.of(u(0)), u(1))), u(2)), glGetSamplerParameterfv: () => list(plain(gl.getSamplerParameter(samplers.of(u(0)), u(1))), u(2), true),

    // framebuffers
    glGenFramebuffers: () => fbs.gen(n(0), u(1)), glDeleteFramebuffers: drop(fbs, o => { unbound(o); gl.deleteFramebuffer(o); }), glIsFramebuffer: () => fbs.has(u(0)), glBindFramebuffer: () => { for (const t of u(0) === gl.FRAMEBUFFER ? [gl.DRAW_FRAMEBUFFER, gl.READ_FRAMEBUFFER] : [u(0)]) let_(t, 'bindFramebuffer', t, fbs.of(u(1))); }, glCheckFramebufferStatus: () => gl.checkFramebufferStatus(u(0)),
    glFramebufferTexture2D: () => gl.framebufferTexture2D(u(0), u(1), u(2), texs.of(u(3)), n(4)), glFramebufferTextureLayer: () => gl.framebufferTextureLayer(u(0), u(1), texs.of(u(2)), n(3), n(4)), glFramebufferRenderbuffer: () => gl.framebufferRenderbuffer(u(0), u(1), u(2), rbs.of(u(3))),
    glGetFramebufferAttachmentParameteriv: () => list(plain(gl.getFramebufferAttachmentParameter(u(0), u(1), u(2))), u(3)),
    glGenRenderbuffers: () => rbs.gen(n(0), u(1)), glDeleteRenderbuffers: drop(rbs, o => { unbound(o); gl.deleteRenderbuffer(o); }), glIsRenderbuffer: () => rbs.has(u(0)), glBindRenderbuffer: () => let_(gl.RENDERBUFFER, 'bindRenderbuffer', gl.RENDERBUFFER, rbs.of(u(1))), glRenderbufferStorage: () => gl.renderbufferStorage(u(0), u(1), n(2), n(3)), glRenderbufferStorageMultisample: () => gl.renderbufferStorageMultisample(u(0), n(1), u(2), n(3), n(4)), glGetRenderbufferParameteriv: () => w32(u(2), Number(gl.getRenderbufferParameter(u(0), u(1)))),
    glDrawBuffers: () => gl.drawBuffers([...U32.subarray(u(1) >> 2, (u(1) >> 2) + n(0))]), glReadBuffer: () => gl.readBuffer(u(0)), glInvalidateFramebuffer: () => gl.invalidateFramebuffer(u(0), [...U32.subarray(u(2) >> 2, (u(2) >> 2) + n(1))]), glInvalidateSubFramebuffer: () => gl.invalidateSubFramebuffer(u(0), [...U32.subarray(u(2) >> 2, (u(2) >> 2) + n(1))], n(3), n(4), n(5), n(6)),
    glDiscardFramebufferEXT: () => gl.invalidateFramebuffer(u(0), [...U32.subarray(u(2) >> 2, (u(2) >> 2) + n(1))].map(e => ({ 0x1800: 0x8ce0, 0x1801: 0x8d00, 0x1802: 0x8d20 })[e] ?? e)),
    glBlitFramebuffer: () => gl.blitFramebuffer(n(0), n(1), n(2), n(3), n(4), n(5), n(6), n(7), u(8), u(9)),
    glReadPixels: () => {
      const t = u(5) === 0x8d61 ? 0x140b : u(5), v = view(t), p = u(6), turn = u(4) === 0x80e1, fm = turn ? 0x1908 : u(4);
      if (cur.pack) { gl.readPixels(n(0), n(1), n(2), n(3), fm, t, p); return 0; }
      gl.readPixels(n(0), n(1), n(2), n(3), fm, t, v, p / v.BYTES_PER_ELEMENT);
      if (turn) for (let i = p, e = p + n(2) * n(3) * 4; i < e; i += 4) { const x = U8[i]; U8[i] = U8[i + 2]; U8[i + 2] = x; }
    },
    glClear: () => gl.clear(u(0)), glClearColor: () => let_('clear', 'clearColor', f(0), f(1), f(2), f(3)), glClearDepthf: () => let_('cleard', 'clearDepth', f(0)), glClearStencil: () => let_('clears', 'clearStencil', n(0)),
    glClearBufferfv: () => gl.clearBufferfv(u(0), n(1), F32, u(2) >> 2), glClearBufferiv: () => gl.clearBufferiv(u(0), n(1), I32, u(2) >> 2), glClearBufferuiv: () => gl.clearBufferuiv(u(0), n(1), U32, u(2) >> 2), glClearBufferfi: () => gl.clearBufferfi(u(0), n(1), f(0), n(2)),

    // settings
    glEnable: () => let_(u(0), 'enable', u(0)), glDisable: () => let_(u(0), 'disable', u(0)), glIsEnabled: () => +gl.isEnabled(u(0)), glViewport: () => let_('view', 'viewport', n(0), n(1), n(2), n(3)), glScissor: () => let_('box', 'scissor', n(0), n(1), n(2), n(3)),
    glBlendFunc: () => let_('mix', 'blendFuncSeparate', u(0), u(1), u(0), u(1)), glBlendFuncSeparate: () => let_('mix', 'blendFuncSeparate', u(0), u(1), u(2), u(3)), glBlendEquation: () => let_('eq', 'blendEquationSeparate', u(0), u(0)), glBlendEquationSeparate: () => let_('eq', 'blendEquationSeparate', u(0), u(1)), glBlendColor: () => let_('tint', 'blendColor', f(0), f(1), f(2), f(3)),
    glColorMask: () => let_('mask', 'colorMask', z(0), z(1), z(2), z(3)), glDepthMask: () => let_('maskd', 'depthMask', z(0)), glDepthFunc: () => let_('depth', 'depthFunc', u(0)), glDepthRangef: () => let_('range', 'depthRange', f(0), f(1)), glCullFace: () => let_('cull', 'cullFace', u(0)), glFrontFace: () => let_('front', 'frontFace', u(0)), glLineWidth: () => gl.lineWidth(f(0)), glPolygonOffset: () => let_('offset', 'polygonOffset', f(0), f(1)), glSampleCoverage: () => let_('cover', 'sampleCoverage', f(0), z(0)),
    glStencilFunc: () => { for (const f of BOTH) let_('func' + f, 'stencilFuncSeparate', f, u(0), n(1), u(2)); }, glStencilFuncSeparate: () => { for (const f of sides(u(0))) let_('func' + f, 'stencilFuncSeparate', f, u(1), n(2), u(3)); }, glStencilMask: () => { for (const f of BOTH) let_('write' + f, 'stencilMaskSeparate', f, u(0)); }, glStencilMaskSeparate: () => { for (const f of sides(u(0))) let_('write' + f, 'stencilMaskSeparate', f, u(1)); },
    glStencilOp: () => { for (const f of BOTH) let_('op' + f, 'stencilOpSeparate', f, u(0), u(1), u(2)); }, glStencilOpSeparate: () => { for (const f of sides(u(0))) let_('op' + f, 'stencilOpSeparate', f, u(1), u(2), u(3)); },

    // shaders and programs
    glCreateShader: () => { const x = gl.createShader(u(0)); return x ? shaders.put({ gl: x, kind: u(0), src: '', next: null, other: false }) : 0; },
    // a shader stays as long as a program has it
    glDeleteShader: () => { const s = shaders.peek(u(0)); if (s) { s.gone = true; sweep(); } }, glIsShader: () => shaders.has(u(0)),
    glShaderSource: () => { const s = shaders.peek(u(0)), p = U32[u(2) >> 2], k = u(3) ? I32[u(3) >> 2] : -1; if (!s) return fail(gl.INVALID_VALUE); s.src = k < 0 ? text(p) : dec.decode(U8.slice(p, p + k)); },
    glCompileShader: () => { const s = shaders.peek(u(0)); if (!s) return fail(gl.INVALID_VALUE); compile(s); },
    glGetShaderiv: () => { const s = shaders.peek(u(0)); if (!s) return fail(gl.INVALID_VALUE); const e = u(1); w32(u(2), e === 0x8b81 ? +(s.other || ok(s.gl)) : e === 0x8b84 ? size(gl.getShaderInfoLog(s.gl)) : e === 0x8b88 ? size(s.src) : e === 0x8b4f ? s.kind : +!!s.gone); },
    glGetShaderInfoLog: () => { const s = shaders.peek(u(0)); if (s) give(info(gl.getShaderInfoLog(s.gl)), n(1), u(2), u(3)); }, glGetShaderSource: () => { const s = shaders.peek(u(0)); if (s) give(s.src, n(1), u(2), u(3)); },
    glGetShaderPrecisionFormat: () => { const p = gl.getShaderPrecisionFormat(u(0), u(1)); if (p) { w32(u(2), p.rangeMin); w32(u(2) + 4, p.rangeMax); w32(u(3), p.precision); } },
    glCreateProgram: () => progs.put({ gl: gl.createProgram(), sh: [], locs: null }), glIsProgram: () => progs.has(u(0)),
    glDeleteProgram: () => { const p = progs.drop(u(0)); if (p) { gl.deleteProgram(p.gl); /* (it stays for as long as somebody uses it) */ p.sh = []; sweep(); } },
    glAttachShader: () => { const p = progs.peek(u(0)); if (!p || !shaders.has(u(1))) return fail(gl.INVALID_VALUE); if (!p.sh.includes(u(1))) p.sh.push(u(1)); }, glDetachShader: () => { const p = progs.peek(u(0)); if (p) { p.sh = p.sh.filter(k => k !== u(1)); sweep(); } },
    glGetAttachedShaders: () => { const l = (progs.peek(u(0))?.sh ?? []).slice(0, n(1)); w32(u(2), l.length); return list(l, u(3)); },
    glLinkProgram: () => { const p = progs.peek(u(0)); if (!p) return fail(gl.INVALID_VALUE); link(p); }, glValidateProgram: () => gl.validateProgram(progs.peek(u(0)).gl),
    glUseProgram: () => { cur.prog = progs.peek(u(0)); let_('program', 'useProgram', cur.prog?.gl ?? null); },
    glGetProgramiv: () => {
      const p = progs.peek(u(0))?.gl, e = u(1); if (!p) return fail(gl.INVALID_VALUE);
      w32(u(2), e === 0x8b84 ? size(gl.getProgramInfoLog(p)) : e === 0x8b85 ? progs.peek(u(0)).sh.length : e === 0x8b87 ? longest(p, gl.ACTIVE_UNIFORMS, i => gl.getActiveUniform(p, i).name) : e === 0x8b8a ? longest(p, gl.ACTIVE_ATTRIBUTES, i => gl.getActiveAttrib(p, i).name) : e === 0x8a35 ? longest(p, gl.ACTIVE_UNIFORM_BLOCKS, i => gl.getActiveUniformBlockName(p, i)) : e === 0x8c76 ? longest(p, gl.TRANSFORM_FEEDBACK_VARYINGS, i => gl.getTransformFeedbackVarying(p, i).name) : Number(gl.getProgramParameter(p, e)));
    },
    glGetProgramInfoLog: () => { const p = progs.peek(u(0)); if (p) give(info(gl.getProgramInfoLog(p.gl)), n(1), u(2), u(3)); },
    glBindAttribLocation: () => gl.bindAttribLocation(progs.peek(u(0)).gl, u(1), text(u(2))), glGetAttribLocation: () => { const p = progs.peek(u(0)); return p ? gl.getAttribLocation(p.gl, text(u(1))) : -1; }, glGetFragDataLocation: () => gl.getFragDataLocation(progs.peek(u(0)).gl, text(u(1))),
    glGetUniformLocation: () => { const p = progs.peek(u(0)); return p ? locs(p).by.get(text(u(1))) ?? -1 : -1; },
    glGetActiveUniform: () => { const a = gl.getActiveUniform(progs.peek(u(0)).gl, u(1)); if (a) { give(a.name, n(2), u(3), u(6)); w32(u(4), a.size); w32(u(5), a.type); } }, glGetActiveAttrib: () => { const a = gl.getActiveAttrib(progs.peek(u(0)).gl, u(1)); if (a) { give(a.name, n(2), u(3), u(6)); w32(u(4), a.size); w32(u(5), a.type); } },
    glGetUniformiv: () => { const p = progs.peek(u(0)); return list(plain(gl.getUniform(p.gl, locs(p).at[n(1)])), u(2)); }, glGetUniformfv: () => { const p = progs.peek(u(0)); return list(plain(gl.getUniform(p.gl, locs(p).at[n(1)])), u(2), true); },
    glGetUniformBlockIndex: () => gl.getUniformBlockIndex(progs.peek(u(0)).gl, text(u(1))), glUniformBlockBinding: () => gl.uniformBlockBinding(progs.peek(u(0)).gl, u(1), u(2)), glGetActiveUniformBlockName: () => give(gl.getActiveUniformBlockName(progs.peek(u(0)).gl, u(1)) ?? '', n(2), u(3), u(4)),
    glGetActiveUniformBlockiv: () => { const p = progs.peek(u(0)).gl; return list(u(2) === 0x8a41 ? [gl.getActiveUniformBlockName(p, u(1)).length + 1] : plain(gl.getActiveUniformBlockParameter(p, u(1), u(2))), u(3)); },
    glGetUniformIndices: () => list([...gl.getUniformIndices(progs.peek(u(0)).gl, Array.from({ length: n(1) }, (_, i) => text(U32[(u(2) >> 2) + 2 * i])))], u(3)),
    glGetActiveUniformsiv: () => { const p = progs.peek(u(0)).gl, l = [...U32.subarray(u(2) >> 2, (u(2) >> 2) + n(1))]; return list(u(3) === 0x8a39 ? l.map(i => gl.getActiveUniform(p, i).name.length + 1) : gl.getActiveUniforms(p, l, u(3)).map(Number), u(4)); },
    glTransformFeedbackVaryings: () => gl.transformFeedbackVaryings(progs.peek(u(0)).gl, Array.from({ length: n(1) }, (_, i) => text(U32[(u(2) >> 2) + 2 * i])), u(3)), glGetTransformFeedbackVarying: () => { const a = gl.getTransformFeedbackVarying(progs.peek(u(0)).gl, u(1)); if (a) { give(a.name, n(2), u(3), u(6)); w32(u(4), a.size); w32(u(5), a.type); } },
    glGenTransformFeedbacks: () => feeds.gen(n(0), u(1)), glDeleteTransformFeedbacks: drop(feeds, o => gl.deleteTransformFeedback(o)), glIsTransformFeedback: () => feeds.has(u(0)), glBindTransformFeedback: () => gl.bindTransformFeedback(u(0), feeds.of(u(1))), glBeginTransformFeedback: () => gl.beginTransformFeedback(u(0)), glEndTransformFeedback: () => gl.endTransformFeedback(), glPauseTransformFeedback: () => gl.pauseTransformFeedback(), glResumeTransformFeedback: () => gl.resumeTransformFeedback(),

    // questions that take time
    glGenQueries: () => queries.gen(n(0), u(1)), glDeleteQueries: drop(queries, o => gl.deleteQuery(o)), glIsQuery: () => queries.has(u(0)), glBeginQuery: () => gl.beginQuery(u(0), queries.of(u(1))), glEndQuery: () => gl.endQuery(u(0)), glGetQueryiv: () => w32(u(2), gl.getQuery(u(0), u(1))?._n ?? 0),
    // WebGL has no answer before the worker has rested, so whoever insists on one gets "seen": that costs time and no picture
    glGetQueryObjectuiv: () => { const q = queries.of(u(0)), there = gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE); w32(u(2), u(1) === gl.QUERY_RESULT ? there ? Number(gl.getQueryParameter(q, gl.QUERY_RESULT)) : 1 : +there); },
    glFenceSync: () => { const s = gl.fenceSync(u(0), u(1)); return s ? syncs.put(s) : 0; }, glDeleteSync: () => { const s = syncs.drop(u(0)); if (s) gl.deleteSync(s); }, glIsSync: () => syncs.has(u(0)), glWaitSync: () => 0,
    // the same here: a wait cannot end while the worker is busy, and WebGL keeps the order of things anyway
    glClientWaitSync: () => { const s = syncs.peek(u(0)); if (!s) return gl.WAIT_FAILED; const r = gl.clientWaitSync(s, u(1), 0); return r === gl.TIMEOUT_EXPIRED && (u(2) || U32[ip + 5]) ? gl.CONDITION_SATISFIED : r; }, glGetSynciv: () => { w32(u(3), 1); w32(u(4), gl.getSyncParameter(syncs.peek(u(0)), u(1))); },
    glGetInternalformativ: () => { const l = plain(gl.getInternalformatParameter(u(0), u(1), 0x80a9)); return list(u(2) === 0x9380 ? [l.length] : l.slice(0, n(3)), u(4)); },
  };
  for (let k = 1; k <= 4; k++) {
    const at = i => u(i) >> 2;
    F[`glUniform${k}f`] = () => gl[`uniform${k}f`](loc(n(0)), ...[f(0), f(1), f(2), f(3)].slice(0, k)); F[`glUniform${k}i`] = () => gl[`uniform${k}i`](loc(n(0)), ...[n(1), n(2), n(3), n(4)].slice(0, k)); F[`glUniform${k}ui`] = () => gl[`uniform${k}ui`](loc(n(0)), ...[u(1), u(2), u(3), u(4)].slice(0, k));
    F[`glUniform${k}fv`] = () => { if (n(1) > 0) gl[`uniform${k}fv`](loc(n(0)), F32, at(2), n(1) * k); }; F[`glUniform${k}iv`] = () => { if (n(1) > 0) gl[`uniform${k}iv`](loc(n(0)), I32, at(2), n(1) * k); }; F[`glUniform${k}uiv`] = () => { if (n(1) > 0) gl[`uniform${k}uiv`](loc(n(0)), U32, at(2), n(1) * k); };
    F[`glVertexAttrib${k}f`] = () => gl[`vertexAttrib${k}f`](u(0), ...[f(0), f(1), f(2), f(3)].slice(0, k)); F[`glVertexAttrib${k}fv`] = () => gl[`vertexAttrib${k}fv`](u(0), F32.slice(at(1), at(1) + k));
  }
  for (const [m, c] of [['2', 4], ['3', 9], ['4', 16], ['2x3', 6], ['3x2', 6], ['2x4', 8], ['4x2', 8], ['3x4', 12], ['4x3', 12]]) F[`glUniformMatrix${m}fv`] = () => { if (n(1) > 0) gl[`uniformMatrix${m}fv`](loc(n(0)), z(2), F32, u(3) >> 2, n(1) * c); };
  function sweep() {
    const used = new Set(progs.all().flatMap(p => p.sh));
    for (const s of shaders.all()) if (s.gone && !used.has(s._n)) { shaders.drop(s._n); gl.deleteShader(s.gl); if (s.next) gl.deleteShader(s.next); }
  }

  const names = Object.keys(F), calls = [() => 0, ...names.map(k => F[k])];
  return {
    create, destroy, current,
    find: s => names.indexOf(s) + 1,
    call(k, i, fl) { views(); ip = i >> 2; fp = fl >> 2; const r = calls[k](); return typeof r === 'number' ? r : 0; },
    canvas,
    window(w, h) { if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; } },
    end() { gl.getExtension('WEBGL_lose_context')?.loseContext(); },
  };
}
