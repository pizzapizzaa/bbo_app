export const prerender = false;

import type { APIRoute } from 'astro';

export const GET: APIRoute = ({ url }) =>
  new Response(null, { status: 308, headers: { Location: `/xmas26${url.search}` } });
