/**
 * Stateless Vercel Node.js Serverless Dispatcher for `/api/v1/*` operational endpoints.
 */

import type { NodeRequestLike, NodeResponseLike } from '../health.ts';
import type { NodeRequestWithBodyLike } from './identity/bootstrap.ts';
import { evaluateV1ApiRequest } from '../../server/v1/api-router.ts';

async function readBodyStream(req: NodeRequestWithBodyLike): Promise<unknown> {
  if (req.body !== undefined) {
    return req.body;
  }
  if (typeof req.on !== 'function') {
    return undefined;
  }
  return new Promise<string>((resolve, reject) => {
    const chunks: string[] = [];
    let totalBytes = 0;
    req.on!('data', (chunk: unknown) => {
      const str = typeof chunk === 'string' ? chunk : new TextDecoder().decode(chunk as Uint8Array);
      totalBytes += str.length;
      if (totalBytes > 6 * 1024 * 1024) {
        reject(new Error('PAYLOAD_TOO_LARGE'));
        return;
      }
      chunks.push(str);
    });
    req.on!('end', () => resolve(chunks.join('')));
    req.on!('error', (err: unknown) => reject(err));
  });
}

export default async function v1RouterHandler(
  req: NodeRequestLike & NodeRequestWithBodyLike,
  res: NodeResponseLike,
  deps?: Parameters<typeof evaluateV1ApiRequest>[1],
): Promise<void> {
  const method = (req.method ?? 'GET').toUpperCase();
  let body: unknown;
  if (method === 'POST' || method === 'PUT' || method === 'PATCH') {
    try {
      body = await readBodyStream(req);
    } catch {
      body = undefined;
    }
  }

  const outcome = await evaluateV1ApiRequest(
    {
      method,
      url: req.url,
      headers: req.headers,
      body,
    },
    deps,
  );

  // Never append JSON headers or write payload to an already-started or ended stream
  const streamState = res as { headersSent?: boolean; writableEnded?: boolean };
  if (streamState.headersSent || streamState.writableEnded) {
    return;
  }

  if (typeof res.setHeader === 'function') {
    for (const [k, v] of Object.entries(outcome.headers)) {
      res.setHeader(k, v);
    }
  }

  if (outcome.statusCode === 204) {
    res.statusCode = 204;
    if (typeof res.end === 'function') {
      res.end();
    }
    return;
  }

  if (typeof res.status === 'function' && typeof res.json === 'function') {
    const statusTarget = res.status(outcome.statusCode);
    if (typeof statusTarget?.json === 'function') {
      statusTarget.json(outcome.body);
    } else {
      res.json(outcome.body);
    }
    return;
  }

  res.statusCode = outcome.statusCode;
  if (typeof res.end === 'function') {
    res.end(JSON.stringify(outcome.body));
  }
}
