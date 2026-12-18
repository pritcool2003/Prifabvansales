import { apiClient } from './api';

export interface User {
  id: string;
  email: string;
  role: string;
  full_name?: string;
  username?: string;
}

export const signIn = async (email: string, password: string) => {
  try {
    const response = await apiClient.login(email, password);
    return response;
  } catch (error) {
    console.error('SignIn error:', error);
    throw error;
  }
};

export const getCurrentUser = async (): Promise<User | null> => {
  try {
    const response = await apiClient.getCurrentUser();
    return response.user;
  } catch (error) {
    return null;
  }
};

export const checkAuth = async () => {
  try {
    const user = await getCurrentUser();
    return !!user;
  } catch (error) {
    return false;
  }
};