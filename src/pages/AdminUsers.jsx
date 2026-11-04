import { useEffect, useState } from "react";
import API from "../services/api";
import { getStoredAdminSession } from "../services/authService";
import { AdminLayout } from "./AdminDashboard";

const roles = [
  ["super_admin", "Super Admin"],
  ["administrator", "Administrator"],
  ["seo_manager", "SEO Manager"],
  ["editor", "Editor"],
  ["contributor", "Contributor"],
];

const formatDate = (date) => date ? new Date(date).toLocaleString() : "—";

export default function AdminUsers() {
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [events, setEvents] = useState({});
  const [recentEvents, setRecentEvents] = useState([]);
  const [form, setForm] = useState({ name: "", email: "", password: "", role: "contributor" });
  const currentUserId = String(getStoredAdminSession()?.user?.id || "");

  const loadUsers = async () => {
    setLoading(true);
    setError("");
    try {
      const [usersResponse, auditResponse] = await Promise.all([
        API.get("/auth/admin/users?limit=100"),
        API.get("/auth/admin/audit"),
      ]);
      setUsers(usersResponse.data.users || []);
      setRecentEvents(auditResponse.data.events || []);
    } catch (requestError) {
      setError(requestError.response?.data?.message || "Users could not be loaded.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { loadUsers(); }, []);

  const createUser = async (event) => {
    event.preventDefault();
    setError("");
    setMessage("");
    try {
      await API.post("/auth/admin/users", form);
      setForm({ name: "", email: "", password: "", role: "contributor" });
      setMessage("User created. Share the temporary password with that user through a secure channel.");
      await loadUsers();
    } catch (requestError) {
      setError(requestError.response?.data?.message || "User could not be created.");
    }
  };

  const updateRole = async (user, role) => {
    setError("");
    try {
      await API.patch(`/auth/admin/users/${user.id}/role`, { role });
      await loadUsers();
    } catch (requestError) {
      setError(requestError.response?.data?.message || "Role could not be changed.");
    }
  };

  const toggleActive = async (user) => {
    setError("");
    try {
      await API.patch(`/auth/admin/users/${user.id}/active`, { isActive: !user.isActive });
      await loadUsers();
    } catch (requestError) {
      setError(requestError.response?.data?.message || "Account status could not be changed.");
    }
  };

  const toggleAudit = async (userId) => {
    if (events[userId]) {
      setEvents((current) => ({ ...current, [userId]: null }));
      return;
    }
    try {
      const response = await API.get(`/auth/admin/users/${userId}/audit`);
      setEvents((current) => ({ ...current, [userId]: response.data.events || [] }));
    } catch (requestError) {
      setError(requestError.response?.data?.message || "Audit history could not be loaded.");
    }
  };

  return (
    <AdminLayout pageEyebrow="Security" pageTitle="User Management">
      {error && <p role="alert" className="mb-4 rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
      {message && <p role="status" className="mb-4 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800">{message}</p>}
      <form onSubmit={createUser} className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="text-xl font-black">Create account</h2>
        <p className="mt-1 text-sm text-slate-600">Passwords must be at least 12 characters. Account recovery and invitation links are not configured.</p>
        <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          <label className="text-sm font-semibold">Name<input required maxLength={80} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} className="mt-1 w-full rounded-xl border border-slate-200 p-3 font-normal" /></label>
          <label className="text-sm font-semibold">Email<input required type="email" autoComplete="off" value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} className="mt-1 w-full rounded-xl border border-slate-200 p-3 font-normal" /></label>
          <label className="text-sm font-semibold">Initial password<input required type="password" minLength={12} maxLength={72} autoComplete="new-password" value={form.password} onChange={(event) => setForm({ ...form, password: event.target.value })} className="mt-1 w-full rounded-xl border border-slate-200 p-3 font-normal" /></label>
          <label className="text-sm font-semibold">Role<select value={form.role} onChange={(event) => setForm({ ...form, role: event.target.value })} className="mt-1 w-full rounded-xl border border-slate-200 p-3 font-normal">{roles.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        </div>
        <button type="submit" className="mt-4 rounded-xl bg-red-600 px-4 py-2.5 text-sm font-bold text-white">Create user</button>
      </form>

      <section className="mt-6 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="text-xl font-black">Accounts</h2>
        {loading ? <p className="mt-4 text-slate-500">Loading users...</p> : (
          <div className="mt-4 overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
              <thead className="bg-slate-50 text-slate-600"><tr><th className="px-3 py-3">User</th><th className="px-3 py-3">Role</th><th className="px-3 py-3">Status</th><th className="px-3 py-3">Created</th><th className="px-3 py-3">Actions</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {users.map((user) => {
                  const isSelf = String(user.id) === currentUserId;
                  return (
                    <tr key={user.id}>
                      <td className="px-3 py-3"><p className="font-semibold">{user.name}</p><p className="text-slate-500">{user.email}</p></td>
                      <td className="px-3 py-3"><select aria-label={`Role for ${user.email}`} disabled={isSelf} value={user.role} onChange={(event) => updateRole(user, event.target.value)} className="rounded-lg border border-slate-200 p-2 disabled:bg-slate-100">{roles.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></td>
                      <td className="px-3 py-3"><span className={user.isActive ? "text-emerald-700" : "text-rose-700"}>{user.isActive ? "Active" : "Inactive"}</span></td>
                      <td className="px-3 py-3 text-slate-500">{formatDate(user.createdAt)}</td>
                      <td className="px-3 py-3"><div className="flex flex-wrap gap-2"><button type="button" disabled={isSelf} onClick={() => toggleActive(user)} className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold disabled:opacity-50">{user.isActive ? "Deactivate" : "Activate"}</button><button type="button" onClick={() => toggleAudit(user.id)} className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold">Audit log</button></div></td>
                    </tr>
                  );
                })}
                {!users.length && <tr><td colSpan="5" className="px-3 py-8 text-center text-slate-500">No accounts found.</td></tr>}
              </tbody>
            </table>
          </div>
        )}
        {Object.entries(events).map(([userId, userEvents]) => userEvents && (
          <div key={userId} className="mt-4 rounded-2xl bg-slate-50 p-4">
            <h3 className="font-bold">Recent account events</h3>
            {userEvents.length ? <ul className="mt-2 space-y-2 text-sm">{userEvents.map((entry) => <li key={entry.id} className="border-t border-slate-200 pt-2"><span className="font-semibold">{entry.action}</span><span className="text-slate-500"> · {entry.actor?.name || "System"} · {formatDate(entry.createdAt)}</span><p className="text-xs text-slate-500">{JSON.stringify({ before: entry.before, after: entry.after })}</p></li>)}</ul> : <p className="mt-2 text-sm text-slate-500">No recorded events.</p>}
          </div>
        ))}
      </section>
      <section className="mt-6 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="text-xl font-black">Recent administrative activity</h2>
        <ul className="mt-3 divide-y divide-slate-100 text-sm">
          {recentEvents.map((entry) => <li key={entry.id} className="py-3"><span className="font-semibold">{entry.action}</span><span className="text-slate-500"> · {entry.actor?.name || "System"} · {entry.targetType} · {formatDate(entry.createdAt)}</span><p className="mt-1 text-xs text-slate-500">{JSON.stringify({ before: entry.before, after: entry.after })}</p></li>)}
          {!recentEvents.length && <li className="py-3 text-slate-500">No recorded events.</li>}
        </ul>
      </section>
    </AdminLayout>
  );
}
