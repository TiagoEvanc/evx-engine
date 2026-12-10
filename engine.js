// EvanExport · motor de remoção de fundo
// Roda 100% no navegador. Modelos baixados uma vez e guardados no cache local.
//   rapido  -> MODNet (Apache-2.0) · pessoas
//   maxima  -> BEN2   (MIT)        · qualquer objeto, cabelo fino
import { AutoModel, AutoProcessor, RawImage, env } from 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2/dist/transformers.min.js';

const MODELS = {
  rapido: { id: 'Xenova/modnet', input: 'input', dtype: 'fp32', sigmoid: false },
  maxima: { id: 'onnx-community/BEN2-ONNX', input: 'pixel_values', dtype: 'fp16', sigmoid: false }
};
env.allowLocalModels = false;
env.useBrowserCache = true;

if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});
try { navigator.storage && navigator.storage.persist && navigator.storage.persist(); } catch (e) {}

const target = window.parent !== window ? window.parent : null;
const post = (m, transfer) => { if (target) target.postMessage(m, '*', transfer || []); };

const state = {}; // key -> { loading, model, processor }

function load(key) {
  const cfg = MODELS[key];
  if (!cfg) return Promise.reject(new Error('Modelo desconhecido: ' + key));
  const s = state[key] || (state[key] = {});
  if (s.loading) return s.loading;
  s.loading = (async () => {
    const progress_callback = p => {
      if (p.status === 'progress' && /\.onnx$/.test(p.file || ''))
        post({ type: 'progress', stage: 'download', model: key, loaded: p.loaded, total: p.total });
    };
    post({ type: 'progress', stage: 'load', model: key });
    s.processor = await AutoProcessor.from_pretrained(cfg.id);
    // CPU (wasm): na GPU integrada os resultados saíram incorretos, então fica no processador
    s.model = await AutoModel.from_pretrained(cfg.id, {
      device: 'wasm', dtype: cfg.dtype, progress_callback,
      session_options: { enableMemPattern: false, enableCpuMemArena: false }
    });
    post({ type: 'ready', model: key });
  })();
  s.loading.catch(() => { s.loading = null; });
  return s.loading;
}

// ---------- utilidades de imagem ----------
function canvas(w, h) {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
  const c = document.createElement('canvas'); c.width = w; c.height = h; return c;
}

function boxBlur(src, w, h, r) {
  const tmp = new Float32Array(w * h), out = new Float32Array(w * h), inv = 1 / (2 * r + 1);
  for (let y = 0; y < h; y++) {
    const o = y * w; let acc = 0;
    for (let x = -r; x <= r; x++) acc += src[o + Math.min(w - 1, Math.max(0, x))];
    for (let x = 0; x < w; x++) {
      tmp[o + x] = acc * inv;
      acc += src[o + Math.min(w - 1, x + r + 1)] - src[o + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < w; x++) {
    let acc = 0;
    for (let y = -r; y <= r; y++) acc += tmp[Math.min(h - 1, Math.max(0, y)) * w + x];
    for (let y = 0; y < h; y++) {
      out[y * w + x] = acc * inv;
      acc += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
    }
  }
  return out;
}

// Estimativa da cor do primeiro plano (blur fusion): tira o halo do fundo antigo nas bordas
function fusionStep(Fin, Bin, a, w, h, r) {
  const n = w * h, ba = boxBlur(a, w, h, r), F = [], B = [];
  for (let c = 0; c < 3; c++) {
    const fa = new Float32Array(n), b1a = new Float32Array(n);
    for (let i = 0; i < n; i++) { fa[i] = Fin[c][i] * a[i]; b1a[i] = Bin[c][i] * (1 - a[i]); }
    const bfa = boxBlur(fa, w, h, r), bb1a = boxBlur(b1a, w, h, r);
    const f = new Float32Array(n), b = new Float32Array(n);
    for (let i = 0; i < n; i++) { f[i] = bfa[i] / (ba[i] + 1e-5); b[i] = bb1a[i] / (1 - ba[i] + 1e-5); }
    F.push(f); B.push(b);
  }
  return { F, B };
}

function scaleField(ch, w, h, W, H) {
  const c = canvas(w, h), x = c.getContext('2d'), d = x.createImageData(w, h);
  for (let i = 0, j = 0; i < w * h; i++, j += 4) { d.data[j] = ch[0][i] * 255; d.data[j + 1] = ch[1][i] * 255; d.data[j + 2] = ch[2][i] * 255; d.data[j + 3] = 255; }
  x.putImageData(d, 0, 0);
  const C = canvas(W, H), X = C.getContext('2d');
  X.imageSmoothingEnabled = true; X.imageSmoothingQuality = 'high';
  X.drawImage(c, 0, 0, W, H);
  return X.getImageData(0, 0, W, H).data;
}

async function removeBackground(key, bytes) {
  await load(key);
  const cfg = MODELS[key], s = state[key];
  const bmp = await createImageBitmap(new Blob([bytes]), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  const W = bmp.width, H = bmp.height;
  const full = canvas(W, H), fx = full.getContext('2d', { willReadFrequently: true });
  fx.drawImage(bmp, 0, 0); bmp.close();
  const src = fx.getImageData(0, 0, W, H);

  // 1) máscara pela IA
  post({ type: 'progress', stage: 'infer', model: key });
  const raw = new RawImage(new Uint8ClampedArray(src.data), W, H, 4).rgb();
  const { pixel_values } = await s.processor(raw);
  const out = await s.model({ [cfg.input]: pixel_values });
  let mt = Object.values(out)[0][0];
  if (cfg.sigmoid) mt = mt.sigmoid();
  const m = await RawImage.fromTensor(mt.mul(255).clamp(0, 255).to('uint8'));
  const mw = m.width, mh = m.height;

  // 2) máscara ampliada para a resolução original
  post({ type: 'progress', stage: 'refine', model: key });
  const mc = canvas(mw, mh), mx = mc.getContext('2d'), md = mx.createImageData(mw, mh);
  for (let i = 0, j = 0; i < mw * mh; i++, j += 4) { const v = m.data[i * m.channels]; md.data[j] = md.data[j + 1] = md.data[j + 2] = v; md.data[j + 3] = 255; }
  mx.putImageData(md, 0, 0);
  const MC = canvas(W, H), MX = MC.getContext('2d', { willReadFrequently: true });
  MX.imageSmoothingEnabled = true; MX.imageSmoothingQuality = 'high';
  MX.drawImage(mc, 0, 0, W, H);
  const alphaFull = MX.getImageData(0, 0, W, H).data;

  // 3) cor das bordas sem halo (campos suaves calculados em até 1024 px)
  const sc = Math.min(1, 1024 / Math.max(W, H));
  const w = Math.max(1, Math.round(W * sc)), h = Math.max(1, Math.round(H * sc));
  const small = canvas(w, h), sx = small.getContext('2d', { willReadFrequently: true });
  sx.imageSmoothingEnabled = true; sx.imageSmoothingQuality = 'high';
  sx.drawImage(full, 0, 0, w, h);
  const sd = sx.getImageData(0, 0, w, h).data;
  sx.clearRect(0, 0, w, h); sx.drawImage(mc, 0, 0, w, h);
  const ad = sx.getImageData(0, 0, w, h).data;
  const n = w * h, I = [new Float32Array(n), new Float32Array(n), new Float32Array(n)], a = new Float32Array(n);
  for (let i = 0, j = 0; i < n; i++, j += 4) { I[0][i] = sd[j] / 255; I[1][i] = sd[j + 1] / 255; I[2][i] = sd[j + 2] / 255; a[i] = ad[j] / 255; }
  const big = Math.max(w, h);
  const s1 = fusionStep(I, I, a, w, h, Math.max(2, Math.round(big * 0.045)));
  const s2 = fusionStep(s1.F, s1.B, a, w, h, Math.max(1, Math.round(big * 0.003)));
  const bF = scaleField(s2.F, w, h, W, H), bB = scaleField(s2.B, w, h, W, H);

  // 4) composição final na resolução original
  const px = src.data;
  for (let j = 0; j < px.length; j += 4) {
    const al = alphaFull[j] / 255;
    if (al > 0.004 && al < 0.996) {
      for (let c = 0; c < 3; c++) {
        const Ic = px[j + c] / 255, f = bF[j + c] / 255, b = bB[j + c] / 255;
        px[j + c] = Math.max(0, Math.min(255, Math.round((f + al * (Ic - al * f - (1 - al) * b)) * 255)));
      }
    }
    px[j + 3] = alphaFull[j];
  }
  fx.putImageData(src, 0, 0);
  const blob = full.convertToBlob ? await full.convertToBlob({ type: 'image/png' })
    : await new Promise(r => full.toBlob(r, 'image/png'));
  return { png: await blob.arrayBuffer(), width: W, height: H };
}

// ---------- mensagens ----------
let queue = Promise.resolve();
window.addEventListener('message', e => {
  if (target && e.source !== target) return;
  const m = e.data || {};
  if (m.type === 'init') load(m.model || 'rapido').catch(err => post({ type: 'error', message: String(err && err.message || err) }));
  if (m.type === 'remove') {
    queue = queue.then(async () => {
      try {
        const r = await removeBackground(m.model || 'rapido', m.bytes);
        post({ type: 'result', id: m.id, png: r.png, width: r.width, height: r.height }, [r.png]);
      } catch (err) {
        post({ type: 'error', id: m.id, message: String(err && err.message || err) });
      }
    });
  }
});
post({ type: 'hello', version: 1 });
