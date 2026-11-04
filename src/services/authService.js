import API from "./api";
import { normalizeRole } from "./rolePermissions";

const SESSION_KEY = "inkl-admin-session";

export const getStoredAdminSession = () => {
  try {
    const session = JSON.parse(localStorage.getItem(SESSION_KEY) || "null");
    return session?.token && session?.user?.role ? session : null;
  } catch {
    localStorage.removeItem(SESSION_KEY);
    return null;
  }
};

export const updateStoredAdminUser = (user) => {
  const session = getStoredAdminSession();
  if (!session) return;
  const updated = { ...session, user: { ...user, role: normalizeRole(user.role) } };
  localStorage.setItem(SESSION_KEY, JSON.stringify(updated));
};

export const loginAdmin = async ({ email, password }) => {
  const response = await API.post("/auth/login", { email, password });
  const session = { token: response.data.token, user: { ...response.data.user, role: normalizeRole(response.data.user.role) } };
  localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  return session;
};

export const logoutAdmin = () => localStorage.removeItem(SESSION_KEY);
