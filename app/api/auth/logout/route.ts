import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';

const API_BASE =
  process.env.INTERNAL_API_URL ||
  process.env.NEXT_PUBLIC_API_URL ||
  'http://localhost:3001';

export async function POST() {
  const cookieStore = await cookies();
  const authToken = cookieStore.get('auth_token')?.value;
  const refreshToken = cookieStore.get('refresh_token')?.value;
  const csrfToken = cookieStore.get('csrf_token')?.value;

  const cookieHeader = [
    authToken ? `auth_token=${authToken}` : null,
    refreshToken ? `refresh_token=${refreshToken}` : null,
    csrfToken ? `csrf_token=${csrfToken}` : null,
  ]
    .filter(Boolean)
    .join('; ');

  try {
    await fetch(`${API_BASE}/api/auth/logout`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(cookieHeader ? { Cookie: cookieHeader } : {}),
        ...(csrfToken ? { 'X-CSRF-Token': csrfToken } : {}),
      },
      body: JSON.stringify({}),
    });
  } catch (error) {
    console.error('Backend logout failed:', error);
  }

  const response = NextResponse.json({ message: 'Logged out successfully' });
  response.cookies.delete('auth_token');
  response.cookies.delete('refresh_token');
  response.cookies.delete('csrf_token');
  return response;
}
