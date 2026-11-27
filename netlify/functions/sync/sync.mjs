import { getStore } from '@netlify/blobs';
import { createHandler } from './handler.mjs';

export default createHandler(() => getStore({ name: 'finanzplan', consistency: 'strong' }));

export const config = { path: '/api/sync' };
