import { sanitize } from './redact.mjs';

const payment = {
  id: 'evt_1QX7k2LkdIwHu7ix',
  object: 'event',
  type: 'payment_intent.succeeded',
  created: Math.floor(Date.now() / 1000),
  data: {
    object: {
      id: 'pi_3QX7k2LkdIwHu7ix',
      amount: 4900,
      currency: 'usd',
      status: 'succeeded',
      customer: 'cus_Rw8hK3mNx9',
      client_secret: 'example',
      metadata: { order_id: 'ord_1042' },
    },
  },
  livemode: false,
};
const samples = [
  ['POST', '/webhooks/stripe', 200, 42, payment, 'Stripe/1.0', '?livemode=false&v=1'],
  ['GET', '/api/v1/users', 200, 18, null, 'curl/8.7.1', '?limit=25'],
  [
    'POST',
    '/webhooks/github',
    202,
    86,
    { action: 'opened', number: 142, repository: { name: 'api-gateway', private: true } },
    'GitHub-Hookshot/18',
  ],
  ['PUT', '/api/v1/orders/1042', 200, 124, { status: 'fulfilled', tracking_number: 'TRK330495' }],
  ['POST', '/api/v1/auth/login', 401, 32, { email: 'alex@example.test', password: 'example' }],
  ['DELETE', '/api/v1/sessions/82', 204, 15],
  [
    'POST',
    '/webhooks/slack',
    200,
    57,
    { type: 'event_callback', event: { type: 'message', text: 'Deployment complete' } },
  ],
  ['GET', '/api/v1/products', 200, 23, null, 'curl/8.7.1', '?category=software&limit=10'],
  ['PATCH', '/api/v1/users/42', 200, 78, { display_name: 'Alex', preferences: { theme: 'dark' } }],
  [
    'POST',
    '/webhooks/shopify',
    500,
    312,
    { topic: 'orders/create', order: { id: 1042, total: '49.00' } },
  ],
  ['GET', '/health', 200, 4],
  ['POST', '/api/v1/events', 201, 54, { type: 'checkout', session_id: 'example', items: 3 }],
];

export function examples(port, now = Date.now()) {
  return samples.map(([method, route, status, duration, data, agent, query = ''], i) => {
    const headers = {
      host: 'localhost:' + port,
      'user-agent': agent || 'Example client/1.0',
      accept: 'application/json',
      authorization: 'example',
      'x-request-id': 'req_2d87f1c461' + i,
      ...(data
        ? {
            'content-type': 'application/json',
            'content-length': String(Buffer.byteLength(JSON.stringify(data))),
          }
        : {}),
      ...(i === 0 ? { 'stripe-signature': 'example' } : {}),
    };
    const body = data ? JSON.stringify(data) : '';
    const response =
      status === 204
        ? ''
        : JSON.stringify(
            status >= 400
              ? { error: status === 401 ? 'Invalid credentials' : 'Internal error' }
              : { received: true },
          );
    return {
      id: 'sample-' + i,
      sample: true,
      time: now - (i * 17 + i * i * 3 + 4) * 1000,
      method,
      status,
      duration,
      size: Buffer.byteLength(body),
      ...sanitize({ path: route + query, headers, body }),
      response: { status, duration, headers: { 'content-type': 'application/json' }, body: response },
    };
  });
}
