import manifest from '../package.json';
export async function api(path, data) {
  let response;
  try {
    response = await fetch('/api/v1/' + path, {
      method: data ? 'POST' : 'GET',
      headers: {
        'X-RV-Client-Version': manifest.version,
        ...(data ? { 'Content-Type': 'application/json' } : {}),
      },
      body: data ? JSON.stringify(data) : undefined,
      cache: 'no-store',
      signal: AbortSignal.timeout(10000),
    });
  } catch {
    throw Object.assign(
      Error('Нет ответа локального сервера. Результат операции требует проверки.'),
      { offline: true },
    );
  }
  let result;
  try {
    result = await response.json();
  } catch {
    throw Error('Некорректный ответ сервера. Обновите данные.');
  }
  if (!response.ok) throw Object.assign(Error(result.error), { status: response.status });
  return result;
}
