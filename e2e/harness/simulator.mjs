// Simulador mínimo de la Graph API de Instagram para las pruebas E2E.
//
// Reproduce los endpoints que usa el servidor (ver server/src/instagram/client.ts):
//   GET  /{v}/me                         (Instagram Login: perfil)
//   GET  /{v}/{igUserId}                 (Facebook Login: perfil)
//   GET  /refresh_access_token           (renovar token, sin versión en la ruta)
//   GET  /{v}/{igUserId}/content_publishing_limit
//   POST /{v}/{igUserId}/media           (crear contenedor; descarga la URL del medio, como Instagram)
//   GET  /{v}/{containerId}?fields=status_code,status
//   POST /{v}/{igUserId}/media_publish
//   GET  /{v}/{mediaId}?fields=permalink
//   GET  /{v}/{igUserId}/media           (publicaciones del perfil: previas sembradas + las publicadas desde la app; paginado con `after`)
//   DELETE /{v}/{mediaId}                (borrar publicación: solo tokens fbt_*; hijos de carrusel → error -1 / 2207073)
//   GET  /{v}/{mediaId}/comments         (comentarios con respuestas, paginado con `after`)
//   POST /{v}/{commentId}/replies        (responder)   POST /{v}/{commentId}?hide=true|false (ocultar/mostrar)
//   DELETE /{v}/{commentId}              (borrar comentario; también POST con method=delete)
//
// Convención de tokens de prueba:
//   igt_<userId>_<usuario>   token válido de Instagram Login
//   fbt_<userId>_<usuario>   token válido de Facebook Login
//   igx_<userId>_<usuario>   token caducado (error 190)
//
// Control desde los tests (no forma parte de la Graph API):
//   GET  /__sim/state        contenedores, publicaciones y peticiones recibidas
//   POST /__sim/reset        borra el estado y las reglas
//   POST /__sim/profile-media { igUserId, items: [{ caption, media_type?, media_product_type?, daysAgo? }] } siembra publicaciones previas en el perfil
//   POST /__sim/comments { mediaId, items: [{ text, username?, hidden?, replies?: [{ text, username? }] }] } siembra comentarios
//   POST /__sim/rules        { rules: [...] } añade reglas de fallo (ver `applyRule`)
//   POST /__sim/clock        { offsetMs } adelanta el reloj del servidor (lo gestiona el arnés)
import http from 'node:http';

const TOKEN_RE = /^(igt|fbt|igx)_(\d+)_([A-Za-z0-9._]+?)(?:_r\d+)?$/;
const DEFAULT_LIMIT = 100;

function json(res, status, body) {
  const text = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(text) });
  res.end(text);
}

const graphError = (res, httpStatus, error) =>
  json(res, httpStatus, { error: { type: 'OAuthException', fbtrace_id: 'SIMTRACE', ...error } });

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * @param {{ baseUrl: string, setClockOffset: (ms: number) => void, getClockOffset: () => number }} hooks
 */
export function createSimulator(hooks) {
  let state;
  const reset = () => {
    state = {
      seq: 0,
      containers: new Map(),
      media: new Map(),
      published: [],
      profileMedia: new Map(),
      comments: new Map(),
      childIds: new Set(),
      deleted: [],
      requests: [],
      rules: [],
      quotaUsage: 0,
      refreshes: 0,
    };
    hooks.setClockOffset(0);
  };
  reset();

  const nextId = (prefix) => `${prefix}${++state.seq}${String(Date.now()).slice(-5)}`;

  /**
   * Una regla fuerza un fallo:
   *   { op, match?: { campo: "subcadena" }, times?: 1 (-1 = siempre),
   *     http?: 400, error?: { message, code, error_subcode, is_transient }, statusCode?: "ERROR" }
   * `op`: profile | refresh | limit | create_container | container_status | media_publish | permalink |
   *       list_media | delete_media | list_comments | comment_write
   * `match` compara con los parámetros del contenedor (caption, image_url, media_type...).
   */
  function applyRule(op, params) {
    const rule = state.rules.find((r) => {
      if (r.op !== op || r.times === 0) return false;
      return Object.entries(r.match ?? {}).every(([k, v]) => String(params[k] ?? '').includes(v));
    });
    if (!rule) return null;
    if (rule.times > 0) rule.times -= 1;
    return rule;
  }

  const accountFromToken = (token) => {
    const m = TOKEN_RE.exec(token ?? '');
    return m ? { kind: m[1], userId: m[2], username: m[3] } : null;
  };

  function requireToken(res, token) {
    const acc = accountFromToken(token);
    if (!acc) {
      graphError(res, 400, { message: 'Invalid OAuth access token - Cannot parse access token', code: 190 });
      return null;
    }
    if (acc.kind === 'igx') {
      graphError(res, 400, {
        message: 'Error validating access token: Session has expired',
        code: 190,
        error_subcode: 463,
      });
      return null;
    }
    return acc;
  }

  const commentView = (c) => ({
    id: c.id,
    text: c.text,
    username: c.username,
    timestamp: c.timestamp,
    like_count: c.like_count,
    hidden: c.hidden,
    ...(c.replies.length ? { replies: { data: c.replies.map(commentView) } } : {}),
  });

  function makeComment(item) {
    return {
      id: nextId(item.isReply ? 'rep' : 'cmt'),
      text: item.text ?? '',
      username: item.username ?? 'seguidor',
      timestamp: new Date(Date.now() + hooks.getClockOffset()).toISOString().replace('Z', '+0000'),
      like_count: item.like_count ?? 0,
      hidden: Boolean(item.hidden),
      replies: (item.replies ?? []).map((r) => makeComment({ ...r, isReply: true })),
    };
  }

  /** Busca un comentario (o respuesta) por id; devuelve { list, index, comment }. */
  function findComment(id) {
    for (const list of state.comments.values()) {
      const index = list.findIndex((c) => c.id === id);
      if (index >= 0) return { list, index, comment: list[index] };
      for (const parent of list) {
        const ri = parent.replies.findIndex((r) => r.id === id);
        if (ri >= 0) return { list: parent.replies, index: ri, comment: parent.replies[ri] };
      }
    }
    return null;
  }

  /** Borra una publicación (`id`) del perfil simulado; null si no existe. */
  function removeMedia(id) {
    const pi = state.published.findIndex((m) => m.id === id);
    if (pi >= 0) {
      state.published.splice(pi, 1);
      state.media.delete(id);
      return true;
    }
    for (const list of state.profileMedia.values()) {
      const i = list.findIndex((m) => m.id === id);
      if (i >= 0) {
        list.splice(i, 1);
        return true;
      }
    }
    return false;
  }

  /** Instagram descarga el medio al crear el contenedor: si no es accesible, el contenedor falla. */
  async function checkDownload(url) {
    try {
      const r = await fetch(url);
      const bytes = (await r.arrayBuffer()).byteLength;
      return { ok: r.ok && bytes > 0, status: r.status, contentType: r.headers.get('content-type'), bytes };
    } catch {
      return { ok: false, status: 0, contentType: null, bytes: 0 };
    }
  }

  function deleteMedia(res, acc, id, method, params) {
    const rule = applyRule('delete_media', params);
    if (rule) return graphError(res, rule.http ?? 400, rule.error ?? { message: 'Error simulado', code: 1 });
    // Solo Facebook Login (graph.facebook.com) puede borrar publicaciones.
    if (acc.kind !== 'fbt') {
      return graphError(res, 400, { message: 'Unsupported delete request.', code: 100 });
    }
    if (state.childIds.has(id)) {
      return graphError(res, 400, { message: 'Media type not supported', code: -1, error_subcode: 2207073 });
    }
    if (!removeMedia(id)) {
      return graphError(res, 400, { message: 'Unsupported delete request. Object does not exist', code: 100, error_subcode: 33 });
    }
    state.comments.delete(id);
    state.deleted.push({ id, kind: 'media', method });
    return json(res, 200, { success: true, deleted_id: id });
  }

  async function handleGraph(req, res, url, form) {
    const params = Object.fromEntries(new URLSearchParams(form ?? url.searchParams));
    const token = params.access_token;
    const segments = url.pathname.split('/').filter(Boolean);
    state.requests.push({
      method: req.method,
      path: url.pathname,
      token,
      params: Object.fromEntries(Object.entries(params).filter(([k]) => k !== 'access_token')),
    });

    // Renovación de token (sin versión en la ruta)
    if (segments[0] === 'refresh_access_token' && req.method === 'GET') {
      const rule = applyRule('refresh', params);
      if (rule) return graphError(res, rule.http ?? 400, rule.error ?? { message: 'Error simulado', code: 1 });
      const acc = requireToken(res, token);
      if (!acc) return;
      if (acc.kind !== 'igt') {
        return graphError(res, 400, { message: 'Este token no se puede renovar', code: 10 });
      }
      state.refreshes += 1;
      const base = token.replace(/_r\d+$/, '');
      return json(res, 200, {
        access_token: `${base}_r${state.refreshes}`,
        token_type: 'bearer',
        expires_in: 5184000,
      });
    }

    // /v27.0/<...>
    const rest = segments.slice(1);
    const acc = requireToken(res, token);
    if (!acc) return;

    // Perfil con Instagram Login
    if (rest[0] === 'me' && req.method === 'GET') {
      const rule = applyRule('profile', params);
      if (rule) return graphError(res, rule.http ?? 400, rule.error ?? { message: 'Error simulado', code: 1 });
      return json(res, 200, {
        user_id: acc.userId,
        id: `app_scoped_${acc.userId}`,
        username: acc.username,
        account_type: 'BUSINESS',
        profile_picture_url: `${hooks.baseUrl}/__sim/avatar.svg`,
        followers_count: 1234,
      });
    }

    // Límite de publicación
    if (rest[1] === 'content_publishing_limit' && req.method === 'GET') {
      const rule = applyRule('limit', params);
      if (rule) return graphError(res, rule.http ?? 400, rule.error ?? { message: 'Error simulado', code: 1 });
      return json(res, 200, {
        data: [{ quota_usage: state.quotaUsage, config: { quota_total: DEFAULT_LIMIT, quota_duration: 86400 } }],
      });
    }

    // Publicaciones del perfil (más recientes primero), paginadas por cursor `after` (índice)
    if (rest[1] === 'media' && req.method === 'GET') {
      const rule = applyRule('list_media', params);
      if (rule) return graphError(res, rule.http ?? 400, rule.error ?? { message: 'Error simulado', code: 1 });
      const own = state.published
        .filter((m) => m.igUserId === rest[0])
        .map((m) => ({
          id: m.id,
          caption: m.params.caption ?? '',
          media_type: m.params.media_type === 'CAROUSEL' ? 'CAROUSEL_ALBUM' : m.params.video_url ? 'VIDEO' : 'IMAGE',
          media_product_type: m.params.media_type === 'REELS' ? 'REELS' : 'FEED',
          media_url: `${hooks.baseUrl}/__sim/avatar.svg?m=${m.id}`,
          permalink: m.permalink,
          timestamp: new Date(Date.now() + hooks.getClockOffset()).toISOString().replace('Z', '+0000'),
          like_count: 0,
          comments_count: 0,
        }))
        .reverse();
      const all = [...own, ...(state.profileMedia.get(rest[0]) ?? [])];
      const limit = Math.max(1, Math.min(Number(params.limit) || 25, 100));
      const start = Number(params.after) || 0;
      const data = all.slice(start, start + limit);
      const next = start + limit;
      const paging = { cursors: { before: 'b', after: String(next) } };
      if (next < all.length) paging.next = `${hooks.baseUrl}${url.pathname}?after=${next}`;
      return json(res, 200, { data, paging });
    }

    // Comentarios de una publicación
    if (rest[1] === 'comments' && req.method === 'GET') {
      const rule = applyRule('list_comments', params);
      if (rule) return graphError(res, rule.http ?? 400, rule.error ?? { message: 'Error simulado', code: 1 });
      const all = state.comments.get(rest[0]) ?? [];
      const limit = Math.max(1, Math.min(Number(params.limit) || 25, 50));
      const start = Number(params.after) || 0;
      const next = start + limit;
      const paging = { cursors: { before: 'b', after: String(next) } };
      if (next < all.length) paging.next = `${hooks.baseUrl}${url.pathname}?after=${next}`;
      return json(res, 200, { data: all.slice(start, next).map(commentView), paging });
    }

    // Responder a un comentario
    if (rest[1] === 'replies' && req.method === 'POST') {
      const rule = applyRule('comment_write', params);
      if (rule) return graphError(res, rule.http ?? 400, rule.error ?? { message: 'Error simulado', code: 1 });
      const found = findComment(rest[0]);
      if (!found) return graphError(res, 400, { message: 'Object does not exist', code: 100, error_subcode: 33 });
      const reply = makeComment({ text: params.message, username: acc.username, isReply: true });
      found.comment.replies.push(reply);
      return json(res, 200, { id: reply.id });
    }

    // Ocultar / mostrar un comentario, o borrado vía POST + method=delete
    if (rest.length === 1 && req.method === 'POST' && (params.hide !== undefined || params.method === 'delete')) {
      const found = findComment(rest[0]);
      if (params.method === 'delete') {
        const isMedia = !found && (state.media.has(rest[0]) || [...state.profileMedia.values()].some((l) => l.some((m) => m.id === rest[0])));
        if (isMedia) return deleteMedia(res, acc, rest[0], 'POST', params);
        const rule = applyRule('comment_write', params);
        if (rule) return graphError(res, rule.http ?? 400, rule.error ?? { message: 'Error simulado', code: 1 });
        if (!found) return graphError(res, 400, { message: 'Object does not exist', code: 100, error_subcode: 33 });
        found.list.splice(found.index, 1);
        state.deleted.push({ id: rest[0], kind: 'comment', method: 'POST' });
        return json(res, 200, { success: true });
      }
      const rule = applyRule('comment_write', params);
      if (rule) return graphError(res, rule.http ?? 400, rule.error ?? { message: 'Error simulado', code: 1 });
      if (!found) return graphError(res, 400, { message: 'Object does not exist', code: 100, error_subcode: 33 });
      found.comment.hidden = params.hide === 'true';
      return json(res, 200, { success: true });
    }

    // Borrar un comentario o una publicación
    if (rest.length === 1 && req.method === 'DELETE') {
      const found = findComment(rest[0]);
      if (found) {
        const rule = applyRule('comment_write', params);
        if (rule) return graphError(res, rule.http ?? 400, rule.error ?? { message: 'Error simulado', code: 1 });
        found.list.splice(found.index, 1);
        state.deleted.push({ id: rest[0], kind: 'comment', method: 'DELETE' });
        return json(res, 200, { success: true });
      }
      return deleteMedia(res, acc, rest[0], 'DELETE', params);
    }

    // Crear contenedor
    if (rest[1] === 'media' && req.method === 'POST') {
      const rule = applyRule('create_container', params);
      if (rule) return graphError(res, rule.http ?? 400, rule.error ?? { message: 'Error simulado', code: 1 });
      const mediaUrl = params.image_url ?? params.video_url;
      let download = null;
      if (mediaUrl) {
        download = await checkDownload(mediaUrl);
        if (!download.ok) {
          return graphError(res, 400, {
            message: 'Media upload has failed with error code 2207052',
            code: 9004,
            error_subcode: 2207052,
            error_user_title: 'Media download has failed',
            error_user_msg: 'The media URI doesn\'t resolve to a media',
          });
        }
      }
      if (params.media_type === 'CAROUSEL') {
        const children = String(params.children ?? '').split(',').filter(Boolean);
        const bad = children.find((id) => !state.containers.has(id));
        if (children.length < 2 || children.length > 10 || bad) {
          return graphError(res, 400, { message: 'Invalid carousel children', code: 100 });
        }
      }
      const id = nextId('ctr');
      state.containers.set(id, { id, ownerUserId: rest[0], params, download, polls: 0, status: 'IN_PROGRESS' });
      return json(res, 200, { id });
    }

    // Publicar contenedor
    if (rest[1] === 'media_publish' && req.method === 'POST') {
      const container = state.containers.get(params.creation_id);
      const rule = applyRule('media_publish', container?.params ?? {});
      if (rule) return graphError(res, rule.http ?? 400, rule.error ?? { message: 'Error simulado', code: 1 });
      if (!container) return graphError(res, 400, { message: 'Invalid creation_id', code: 100 });
      if (container.status !== 'FINISHED') {
        return graphError(res, 400, {
          message: 'Media ID is not available',
          code: 9007,
          error_subcode: 2207027,
          error_user_msg: 'The media is not ready to be published.',
        });
      }
      const mediaId = nextId('med');
      const entry = {
        id: mediaId,
        containerId: container.id,
        igUserId: rest[0],
        params: container.params,
        children: String(container.params.children ?? '').split(',').filter(Boolean).map((c) => state.containers.get(c)?.params),
        permalink: `https://www.instagram.com/p/SIM${mediaId}/`,
      };
      for (const child of String(container.params.children ?? '').split(',').filter(Boolean)) state.childIds.add(child);
      state.media.set(mediaId, entry);
      state.published.push(entry);
      state.quotaUsage += 1;
      return json(res, 200, { id: mediaId });
    }

    // GET /{id}?fields=... : contenedor, medio o cuenta (Facebook Login)
    if (rest.length === 1 && req.method === 'GET') {
      const id = rest[0];
      const container = state.containers.get(id);
      if (container) {
        const rule = applyRule('container_status', container.params);
        if (rule && rule.statusCode) {
          container.status = rule.statusCode;
          return json(res, 200, { id, status_code: rule.statusCode, status: `${rule.statusCode}: ${rule.detail ?? 'Error 2207026: unsupported video format'}` });
        }
        if (rule) return graphError(res, rule.http ?? 400, rule.error ?? { message: 'Error simulado', code: 1 });
        container.polls += 1;
        // La primera consulta devuelve IN_PROGRESS para ejercitar el sondeo.
        container.status = container.polls >= 2 ? 'FINISHED' : 'IN_PROGRESS';
        return json(res, 200, { id, status_code: container.status });
      }
      const media = state.media.get(id);
      if (media) {
        const rule = applyRule('permalink', media.params);
        if (rule) return graphError(res, rule.http ?? 400, rule.error ?? { message: 'Error simulado', code: 1 });
        return json(res, 200, { id, permalink: media.permalink });
      }
      // Perfil con Facebook Login: GET /{igUserId}
      if (/^\d+$/.test(id)) {
        const rule = applyRule('profile', params);
        if (rule) return graphError(res, rule.http ?? 400, rule.error ?? { message: 'Error simulado', code: 1 });
        return json(res, 200, {
          id,
          username: acc.username,
          profile_picture_url: `${hooks.baseUrl}/__sim/avatar.svg`,
          followers_count: 4321,
        });
      }
    }

    return graphError(res, 404, { message: `Ruta no simulada: ${req.method} ${url.pathname}`, code: 803 });
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', hooks.baseUrl);

      if (url.pathname === '/__sim/avatar.svg') {
        res.writeHead(200, { 'Content-Type': 'image/svg+xml' });
        return res.end('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#6d28d9"/></svg>');
      }
      if (url.pathname === '/__sim/state') {
        return json(res, 200, {
          containers: [...state.containers.values()],
          published: state.published,
          requests: state.requests,
          deleted: state.deleted,
          comments: Object.fromEntries([...state.comments].map(([k, v]) => [k, v.map(commentView)])),
          quotaUsage: state.quotaUsage,
          refreshes: state.refreshes,
          clockOffsetMs: hooks.getClockOffset(),
        });
      }
      if (url.pathname === '/__sim/reset' && req.method === 'POST') {
        reset();
        return json(res, 200, { ok: true });
      }
      if (url.pathname === '/__sim/profile-media' && req.method === 'POST') {
        const body = JSON.parse((await readBody(req)) || '{}');
        const list = state.profileMedia.get(body.igUserId) ?? [];
        for (const it of body.items ?? []) {
          const n = list.length + 1;
          const id = `pre${body.igUserId}_${n}`;
          list.push({
            id,
            caption: it.caption ?? '',
            media_type: it.media_type ?? 'IMAGE',
            media_product_type: it.media_product_type ?? 'FEED',
            media_url: `${hooks.baseUrl}/__sim/avatar.svg?m=${id}`,
            permalink: `https://www.instagram.com/p/PRE${n}${body.igUserId.slice(-4)}/`,
            timestamp: new Date(Date.now() - (it.daysAgo ?? n + 1) * 86400_000).toISOString().replace('Z', '+0000'),
            like_count: it.like_count ?? 5,
            comments_count: it.comments_count ?? 1,
          });
          for (let c = 1; c <= (it.children ?? 0); c += 1) state.childIds.add(`${id}_child${c}`);
        }
        state.profileMedia.set(body.igUserId, list);
        return json(res, 200, { ok: true, count: list.length });
      }
      if (url.pathname === '/__sim/comments' && req.method === 'POST') {
        const body = JSON.parse((await readBody(req)) || '{}');
        const list = state.comments.get(body.mediaId) ?? [];
        for (const it of body.items ?? []) list.push(makeComment(it));
        state.comments.set(body.mediaId, list);
        return json(res, 200, { ok: true, ids: list.map((c) => c.id) });
      }
      if (url.pathname === '/__sim/rules' && req.method === 'POST') {
        const body = JSON.parse((await readBody(req)) || '{}');
        for (const r of body.rules ?? []) state.rules.push({ times: 1, ...r });
        return json(res, 200, { ok: true, rules: state.rules.length });
      }
      if (url.pathname === '/__sim/clock' && req.method === 'POST') {
        const body = JSON.parse((await readBody(req)) || '{}');
        hooks.setClockOffset(Number(body.offsetMs) || 0);
        return json(res, 200, { offsetMs: hooks.getClockOffset() });
      }

      const form = req.method === 'POST' ? await readBody(req) : null;
      return await handleGraph(req, res, url, form);
    } catch (err) {
      return json(res, 500, { error: { message: `Error del simulador: ${err instanceof Error ? err.message : err}`, code: 2 } });
    }
  });

  return { server, reset };
}
