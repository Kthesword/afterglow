import type { ApiError } from '../../shared/api';

/** An error that is safe to show to the player. */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly headers: Record<string, string> = {},
  ) {
    super(message);
  }
}

export function json(data: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return Response.json(data, { status, headers: { 'cache-control': 'no-store', ...headers } });
}

export function errorResponse(error: HttpError): Response {
  const body: ApiError = { error: error.code, message: error.message };
  return json(body, error.status, error.headers);
}

/** Reads a small JSON object, stopping as soon as the body passes the limit. `empty` stands in for no body. */
export async function readJson(
  request: Request, maxBytes: number, empty?: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const tooLarge = () => new HttpError(413, 'too_large', 'That request is too large.');
  if (Number(request.headers.get('content-length') ?? 0) > maxBytes) throw tooLarge();

  const chunks: Uint8Array[] = [];
  let size = 0;
  if (request.body) {
    const reader = request.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        throw tooLarge();
      }
      chunks.push(value);
    }
  }
  if (size === 0 && empty) return empty;
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }

  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new HttpError(400, 'bad_json', 'The request body is not valid JSON.');
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new HttpError(400, 'bad_json', 'The request body must be a JSON object.');
  }
  return value as Record<string, unknown>;
}

export function isAllowedOrigin(origin: string | null, allowed: string): origin is string {
  if (!origin) return false;
  if (allowed.split(',').some((entry) => entry.trim() === origin)) return true;
  return /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin);
}

export function withCors(response: Response, origin: string | null, allowed: string): Response {
  const result = new Response(response.body, response);
  result.headers.set('vary', 'Origin');
  result.headers.set('x-content-type-options', 'nosniff');
  result.headers.set('referrer-policy', 'no-referrer');
  if (isAllowedOrigin(origin, allowed)) {
    result.headers.set('access-control-allow-origin', origin);
    result.headers.set('access-control-expose-headers', 'Retry-After');
  }
  return result;
}

export function preflight(): Response {
  return new Response(null, {
    status: 204,
    headers: {
      'access-control-allow-methods': 'GET, POST, DELETE',
      'access-control-allow-headers': 'Authorization, Content-Type',
      'access-control-max-age': '86400',
    },
  });
}
