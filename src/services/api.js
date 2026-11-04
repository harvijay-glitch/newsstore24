import axios from "axios";

const getApiBaseUrl = () => {
  const configured = import.meta.env.VITE_API_URL?.trim();
  if (configured) return configured.replace(/\/$/, "");

  if (import.meta.env.PROD) {
    throw new Error("VITE_API_URL must be configured for production builds.");
  }

  return "http://localhost:5000/api";
};

const API = axios.create({
  baseURL: getApiBaseUrl(),
});

const ADMIN_SESSION_KEY = "inkl-admin-session";

API.interceptors.request.use((config) => {
  const session = localStorage.getItem(ADMIN_SESSION_KEY);
  if (session) {
    try {
      const parsedSession = JSON.parse(session);
      const token = parsedSession?.token;
      if (token) {
        config.headers = config.headers || {};
        config.headers.Authorization = `Bearer ${token}`;
      }
    } catch {
      localStorage.removeItem("inkl-admin-session");
    }
  }
  return config;
});

API.interceptors.response.use(
  (response) => response,
  (error) => {
    const requestUrl = error.config?.url || "";
    const isAdminRequest = requestUrl.includes("/admin/") || /\/analytics(?:\?|$)/.test(requestUrl);

    if (
      error.response?.status === 401
      && isAdminRequest
      && localStorage.getItem(ADMIN_SESSION_KEY)
    ) {
      localStorage.removeItem(ADMIN_SESSION_KEY);
      window.dispatchEvent(new Event("admin-session-expired"));
    }

    return Promise.reject(error);
  },
);

export const getApiErrorMessage = (error, resource) => {
  if (axios.isAxiosError(error)) {
    if (!error.response) {
      return `Could not connect to the server while loading ${resource}. Check your connection and try again.`;
    }

    if (error.response.status === 401) {
      return "Your admin session has expired. Please sign in again.";
    }

    if (error.response.status === 403) {
      return "Your account does not have permission to access this data.";
    }

    const serverMessage = error.response.data?.message;
    if (typeof serverMessage === "string" && serverMessage.trim()) {
      return serverMessage;
    }
  }

  return `${resource} could not be loaded. Please try again.`;
};

export default API;
