/**
 * Minimal AWS Signature Version 4 signer for Amazon SP-API.
 * Only depends on Node crypto (no AWS SDK).
 */
import crypto from 'crypto';

function hmac(key: Buffer | string, data: string): Buffer {
  return crypto.createHmac('sha256', key).update(data, 'utf8').digest();
}

function hash(data: string): string {
  return crypto.createHash('sha256').update(data, 'utf8').digest('hex');
}

function amzDate(d = new Date()): { amz: string; date: string } {
  const iso = d.toISOString().replace(/[:-]|\.\d{3}/g, '');
  return { amz: iso, date: iso.slice(0, 8) };
}

export type SignedRequest = {
  url: string;
  method: string;
  headers: Record<string, string>;
};

/**
 * Sign a request for execute-api (SP-API).
 */
export function signSpApiRequest(opts: {
  method: string;
  serviceHost: string;
  pathWithQuery: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  accessToken: string;
  body?: string;
}): SignedRequest {
  const method = opts.method.toUpperCase();
  const body = opts.body || '';
  const { amz, date } = amzDate();
  const service = 'execute-api';
  const credentialScope = `${date}/${opts.region}/${service}/aws4_request`;

  const canonicalHeaders =
    `host:${opts.serviceHost}\n` +
    `user-agent:OrderFlow/1.0\n` +
    `x-amz-access-token:${opts.accessToken}\n` +
    `x-amz-date:${amz}\n`;

  const signedHeaders = 'host;user-agent;x-amz-access-token;x-amz-date';

  const [path, query = ''] = opts.pathWithQuery.split('?');
  const sortedQuery = query
    ? query
        .split('&')
        .filter(Boolean)
        .map((p) => {
          const [k, v = ''] = p.split('=');
          return [decodeURIComponent(k), decodeURIComponent(v)] as [string, string];
        })
        .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
        .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
        .join('&')
    : '';

  const canonicalRequest = [
    method,
    path,
    sortedQuery,
    canonicalHeaders,
    signedHeaders,
    hash(body)
  ].join('\n');

  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amz,
    credentialScope,
    hash(canonicalRequest)
  ].join('\n');

  const kDate = hmac(`AWS4${opts.secretAccessKey}`, date);
  const kRegion = hmac(kDate, opts.region);
  const kService = hmac(kRegion, service);
  const kSigning = hmac(kService, 'aws4_request');
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign, 'utf8').digest('hex');

  const authorization =
    `AWS4-HMAC-SHA256 Credential=${opts.accessKeyId}/${credentialScope}, ` +
    `SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const url = `https://${opts.serviceHost}${path}${sortedQuery ? `?${sortedQuery}` : ''}`;

  return {
    url,
    method,
    headers: {
      Host: opts.serviceHost,
      'User-Agent': 'OrderFlow/1.0',
      'x-amz-access-token': opts.accessToken,
      'x-amz-date': amz,
      Authorization: authorization,
      Accept: 'application/json'
    }
  };
}

export const SP_API_HOSTS: Record<string, { host: string; region: string }> = {
  na: { host: 'sellingpartnerapi-na.amazon.com', region: 'us-east-1' },
  eu: { host: 'sellingpartnerapi-eu.amazon.com', region: 'eu-west-1' },
  fe: { host: 'sellingpartnerapi-fe.amazon.com', region: 'us-west-2' }
};
