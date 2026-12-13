/** Fetch and Axios expose headers differently. A caller's request ID is not a response trace. */
export function responseTraceId(headers: unknown): string | undefined {
  if (!headers || typeof headers !== 'object') return undefined;
  const read = (name: string): unknown =>
    'get' in headers && typeof headers.get === 'function'
      ? headers.get(name)
      : Object.entries(headers).find(([key]) => key.toLowerCase() === name.toLowerCase())?.[1];
  const id = read('X-Trace-Id') ?? read('X-Request-Id');
  return typeof id === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/.test(id) && id.trim() === id
    ? id
    : undefined;
}

/** Only an HTTP response can supply a trace ID. Keep upstream 5xx text private. */
export function formatRequestError(
  message: string,
  response?: { status: number; headers?: Record<string, unknown> }
): string {
  const safeMessage =
    response && response.status >= 500 ? '服务暂时不可用，请稍后重试' : message;
  const traceId = responseTraceId(response?.headers);
  if (!traceId) return safeMessage;
  return `${safeMessage}（追踪 ID：${traceId}）`;
}
