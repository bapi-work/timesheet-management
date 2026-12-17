import axios from 'axios';

const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL || '/api',
  withCredentials: true,
});

// The access token lives in memory only, out of reach of any script reading browser storage.
// After a reload a new one comes from the httpOnly refresh cookie before the first request goes out.
let accessToken: string | null = null;

export function setAccessToken(token: string | null): void {
  accessToken = token;
}

const isSessionEndpoint = (url?: string) => /\/auth\/(login|refresh|logout)$/.test(url || '');

function hasStoredSession(): boolean {
  try {
    return JSON.parse(localStorage.getItem('auth-storage') || '{}')?.state?.isAuthenticated === true;
  } catch {
    return false;
  }
}

// One refresh at a time: every request waiting for a token shares it
let refreshPromise: Promise<string> | null = null;
function refreshAccessToken(): Promise<string> {
  if (!refreshPromise) {
    refreshPromise = api.post('/auth/refresh', undefined, { _retry: true } as never)
      .then(({ data }) => {
        setAccessToken(data.accessToken);
        return data.accessToken as string;
      })
      .finally(() => { refreshPromise = null; });
  }
  return refreshPromise;
}

api.interceptors.request.use(async (config) => {
  if (!accessToken && !isSessionEndpoint(config.url) && hasStoredSession()) {
    // Failure falls through: the request gets a 401 and the response handler signs the user out
    await refreshAccessToken().catch(() => undefined);
  }
  if (accessToken) config.headers.Authorization = `Bearer ${accessToken}`;
  // Lets the server agree with this screen about which day is today
  config.headers['X-Timezone'] = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return config;
});

api.interceptors.response.use(
  (res) => res,
  async (error) => {
    const orig = error.config;

    // The account has to be secured before anything else will work
    const code = error.response?.data?.code;
    if (error.response?.status === 403 && code === 'PASSWORD_CHANGE_REQUIRED' && window.location.pathname !== '/change-password') {
      window.location.href = '/change-password';
    } else if (error.response?.status === 403 && code === 'MFA_SETUP_REQUIRED' && window.location.pathname !== '/profile') {
      window.location.href = '/profile?setup=mfa';
    }

    // A failed sign-in is a wrong password, not an expired session
    if (error.response?.status === 401 && !orig._retry && !isSessionEndpoint(orig.url)) {
      orig._retry = true;
      try {
        const token = await refreshAccessToken();
        orig.headers.Authorization = `Bearer ${token}`;
        return api(orig);
      } catch {
        setAccessToken(null);
        localStorage.removeItem('auth-storage');
        if (window.location.pathname !== '/login') window.location.href = '/login';
      }
    }
    return Promise.reject(error);
  }
);

export default api;
