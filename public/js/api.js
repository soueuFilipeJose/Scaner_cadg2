// Cliente da API. Em caso de 401 avisa o app para voltar ao login.

let onUnauthorized = () => {};
export const setUnauthorizedHandler = (fn) => (onUnauthorized = fn);

async function call(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    credentials: 'same-origin',
  });
  let data = null;
  try {
    data = await res.json();
  } catch {
    /* sem corpo */
  }
  if (res.status === 401 && !url.endsWith('/api/login') && !url.endsWith('/api/me')) onUnauthorized();
  if (!res.ok) {
    const err = new Error(data?.erro || `Erro ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

export const api = {
  get: (u) => call('GET', u),
  post: (u, b = {}) => call('POST', u, b),
  put: (u, b) => call('PUT', u, b),
  del: (u) => call('DELETE', u),
};
