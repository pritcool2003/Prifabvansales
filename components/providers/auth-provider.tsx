'use client';

import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { User } from '@/lib/auth';
import { apiClient } from '@/lib/api';
import { LoadingSpinner } from '@/components/ui/loading-spinner';

interface AuthContextType {
  user: User | null;
  loading: boolean;
  signOut: () => Promise<void>;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  const refreshUser = async () => {
    try {
      const response = await apiClient.getCurrentUser();
      setUser(response.user);
      return response.user;
    } catch (error) {
      console.error('Failed to get current user:', error);
      setUser(null);
      throw error;
    }
  };

  useEffect(() => {
    const checkAuth = async () => {
      // the customer portal (/portal) has its own sign-in and never uses the staff session
      if (typeof window !== 'undefined' && window.location.pathname.startsWith('/portal')) { setLoading(false); return; }
      try {
        await refreshUser();
      } catch (error) {
        console.error('Auth check failed:', error);
        setUser(null);
      } finally {
        setLoading(false);
      }
    };

    checkAuth();
  }, []);

  // Back after signing out: Safari and Chrome bring the old page back exactly as it was left, without loading it again.
  // Cover it at once and ask the server whether this person is still signed in; if not, the request goes to the login page.
  const signedOut = useRef(false);
  useEffect(() => {
    const restored = (event: PageTransitionEvent) => {
      if (!event.persisted || !window.location.pathname.startsWith('/dashboard')) return;
      setLoading(true);
      if (signedOut.current) { window.location.replace('/login'); return; }
      refreshUser().catch(() => undefined).finally(() => setLoading(false));
    };
    window.addEventListener('pageshow', restored);
    return () => window.removeEventListener('pageshow', restored);
  }, []);

  const signOut = async () => {
    // take the page off the screen first: it would ask for its data again without a login and show an error
    signedOut.current = true;
    setLoading(true);
    await apiClient.logout();
  };

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50">
        <div className="text-center">
          <LoadingSpinner size="lg" />
          <p className="mt-4 text-gray-600">Loading...</p>
        </div>
      </div>
    );
  }

  return (
    <AuthContext.Provider value={{ user, loading, signOut, refreshUser }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}