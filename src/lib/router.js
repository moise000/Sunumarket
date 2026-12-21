/** Routeur minimal : motifs `/activites/:slug`, enchaînement de middlewares `async (ctx, next)`. */
export class Router {
  constructor() { this.routes = []; }

  add(method, pattern, ...handlers) {
    const names = [];
    const source = pattern
      .replace(/[.*+?^${}()|[\]\\]/g, (c) => (c === ':' ? c : '\\' + c))
      .replace(/:(\w+)/g, (_, n) => { names.push(n); return '([^/]+)'; });
    this.routes.push({ method, regex: new RegExp(`^${source}/?$`), names, handlers });
    return this;
  }
  get(p, ...h) { return this.add('GET', p, ...h); }
  post(p, ...h) { return this.add('POST', p, ...h); }

  /** Retourne { handlers, params } ou null ; `allowed` liste les méthodes valides si le chemin existe. */
  match(method, path) {
    const allowed = new Set();
    for (const r of this.routes) {
      const m = r.regex.exec(path);
      if (!m) continue;
      allowed.add(r.method);
      if (r.method !== method && !(method === 'HEAD' && r.method === 'GET')) continue;
      const params = {};
      r.names.forEach((n, i) => {
        try { params[n] = decodeURIComponent(m[i + 1]); } catch { params[n] = m[i + 1]; }
      });
      return { handlers: r.handlers, params };
    }
    return { handlers: null, params: null, allowed: [...allowed] };
  }
}

/** Exécute une liste de handlers en chaîne. */
export async function runChain(handlers, ctx) {
  let i = -1;
  const dispatch = async (n) => {
    if (n <= i) throw new Error('next() appelé plusieurs fois');
    i = n;
    const h = handlers[n];
    if (!h) return;
    await h(ctx, () => dispatch(n + 1));
  };
  await dispatch(0);
}
