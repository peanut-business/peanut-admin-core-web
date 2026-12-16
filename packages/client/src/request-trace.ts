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

type ProblemResponse = { status: number; headers?: unknown; data?: unknown };

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/** Read the same envelope from an Axios response or a decoded Fetch response. */
export function readRequestProblem(response?: ProblemResponse) {
  const envelope = record(response?.data);
  const details = record(envelope?.data);
  const code = envelope?.code;
  return {
    errorCode: typeof details?.error_code === 'string' ? details.error_code : '',
    message: typeof envelope?.msg === 'string' ? envelope.msg : '',
    traceId: responseTraceId(response?.headers),
    serverFailure:
      !!response && (response.status >= 500 ||
        (typeof code === 'number' && code >= 50000 && code < 60000)),
  };
}

/** Only an HTTP response can supply a trace ID. Keep upstream 5xx text private. */
export function formatRequestError(
  message: string,
  response?: ProblemResponse,
  resolveMessage?: (errorCode: string, fallback: string) => string
): string {
  const { errorCode, message: envelopeMessage, traceId, serverFailure } = readRequestProblem(response);
  const safeMessage = serverFailure
    ? '服务暂时不可用，请稍后重试'
    : resolveMessage?.(errorCode, envelopeMessage || message) ?? message;
  if (!traceId) return safeMessage;
  const suffix = `（追踪 ID：${traceId}）`;
  return safeMessage.includes(suffix) ? safeMessage : safeMessage + suffix;
}
