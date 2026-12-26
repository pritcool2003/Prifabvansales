import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

const JWT_SECRET = process.env.JWT_SECRET;

function base64UrlDecode(str: string): Uint8Array {
  let base64 = str.replace(/-/g, '+').replace(/_/g, '/');
  while (base64.length % 4) {
    base64 += '=';
  }
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function parseJwtPayload(payloadB64: string): Record<string, any> | null {
  try {
    let base64 = payloadB64.replace(/-/g, '+').replace(/_/g, '/');
    while (base64.length % 4) {
      base64 += '=';
    }
    const json = atob(base64);
    return JSON.parse(json);
  } catch {
    return null;
  }
}

async function verifyJwtToken(token: string): Promise<boolean> {
  const secret = process.env.JWT_SECRET || JWT_SECRET;
  if (!secret) console.error('JWT_SECRET is not set for the web app: nobody can stay signed in. Give it the same value as the API.');
  if (!token || !secret) {
    return false;
  }

  const parts = token.split('.');
  if (parts.length !== 3) {
    return false;
  }

  const [headerB64, payloadB64, signatureB64] = parts;

  try {
    // 1. Check expiration and required exp claim
    const payload = parseJwtPayload(payloadB64);
    if (!payload || typeof payload.exp !== 'number' || Math.floor(Date.now() / 1000) >= payload.exp) {
      return false;
    }

    // 2. Verify HS256 signature via Web Crypto API (Edge Runtime compatible)
    const encoder = new TextEncoder();
    const keyData = encoder.encode(secret);
    const key = await crypto.subtle.importKey(
      'raw',
      keyData as BufferSource,
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['verify']
    );

    const data = encoder.encode(`${headerB64}.${payloadB64}`);
    const signature = base64UrlDecode(signatureB64);

    return await crypto.subtle.verify('HMAC', key, signature as BufferSource, data as BufferSource);
  } catch (err) {
    console.error('Middleware JWT verification error:', err instanceof Error ? err.message : err);
    return false;
  }
}

export async function middleware(req: NextRequest) {
  const token = req.cookies.get('auth_token')?.value || 
                req.headers.get('authorization')?.replace('Bearer ', '');

  const { pathname } = req.nextUrl;

  // Allow access to health check and login API without token verification
  if (pathname === '/health' || pathname.startsWith('/api/auth/login')) {
    return NextResponse.next();
  }

  const isAuthenticated = await verifyJwtToken(token || '');

  // If user is validly authenticated and trying to access login, redirect to dashboard
  if (isAuthenticated && pathname === '/login') {
    const dashboardUrl = new URL('/dashboard', req.url);
    return NextResponse.redirect(dashboardUrl);
  }

  // If user is not validly authenticated and trying to access protected routes, redirect to login
  if (!isAuthenticated && (pathname.startsWith('/dashboard') || pathname === '/')) {
    const loginUrl = new URL('/login', req.url);
    return NextResponse.redirect(loginUrl);
  }

  const response = NextResponse.next();
  // the browser must not keep a copy of a signed-in page and show it again after signing out
  if (pathname.startsWith('/dashboard')) response.headers.set('Cache-Control', 'private, no-store, max-age=0, must-revalidate');
  return response;
}

export const config = {
  matcher: [
    /*
     * Match all request paths except for the ones starting with:
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - favicon.ico (favicon file)
     * - public folder
     */
    '/((?!_next/static|_next/image|favicon.ico|public/).*)',
  ],
};