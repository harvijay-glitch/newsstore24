import { useEffect, useState } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router-dom";
import API from "../services/api";
import { getStoredAdminSession, logoutAdmin, updateStoredAdminUser } from "../services/authService";
import { getAdminHomePath, getRoleLabel, hasRolePermission } from "../services/rolePermissions";

function AdminRoute({ children, permission }) {
  const location = useLocation();
  const navigate = useNavigate();
  const session = getStoredAdminSession();
  const [authState, setAuthState] = useState({ token: "", user: null, loading: true, error: "" });
  const [retry, setRetry] = useState(0);
  const permissions = Array.isArray(permission) ? permission : [permission];

  useEffect(() => {
    if (!session?.token) {
      setAuthState({ token: "", user: null, loading: false, error: "" });
      return undefined;
    }

    let active = true;
    setAuthState({ token: session.token, user: null, loading: true, error: "" });
    API.get("/auth/me")
      .then(({ data }) => {
        if (!active) return;
        updateStoredAdminUser(data.user);
        setAuthState({ token: session.token, user: data.user, loading: false, error: "" });
      })
      .catch((error) => {
        if (!active) return;
        if (error.response?.status === 401) {
          logoutAdmin();
          navigate("/admin/login", { replace: true, state: { from: location.pathname } });
          return;
        }
        setAuthState({
          token: session.token,
          user: null,
          loading: false,
          error: "Could not verify your account with the server. Check your connection and retry.",
        });
      });
    return () => { active = false; };
  }, [session?.token, location.pathname, navigate, retry]);

  if (!session) return <Navigate to="/admin/login" replace state={{ from: location.pathname }} />;
  if (authState.loading || authState.token !== session.token) {
    return <main className="p-8 text-center text-slate-600">Verifying admin session…</main>;
  }
  if (authState.error) {
    return <main className="mx-auto max-w-xl p-8 text-center"><p role="alert" className="text-rose-700">{authState.error}</p><button type="button" onClick={() => setRetry((current) => current + 1)} className="mt-4 rounded-lg bg-slate-900 px-4 py-2 text-white">Retry</button></main>;
  }
  if (!authState.user) return null;
  if (!hasRolePermission(authState.user.role, permissions)) {
    return <main className="mx-auto max-w-xl p-8 text-center"><h1 className="text-2xl font-bold">Access denied</h1><p className="mt-2 text-slate-600">Your {getRoleLabel(authState.user.role)} role cannot access this page.</p><Link className="mt-4 inline-block text-red-700 underline" to={getAdminHomePath(authState.user.role)}>Return to your admin home</Link></main>;
  }
  return children;
}

export default AdminRoute;
