import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import API, { getApiErrorMessage } from "../services/api";
import { getStoredAdminSession } from "../services/authService";
import { hasRolePermission, normalizeRole } from "../services/rolePermissions";
import { AdminLayout } from "./AdminDashboard";

const tabs = ["Overview", "Live news", "Keywords", "Article coverage", "Editorial calendar", "AI Automation"];
const priorities = ["Test first", "Build authority", "Long-term"];
const planStatuses = ["planned", "researching", "drafted", "published", "updated"];
const categories = ["World", "Business", "Crypto", "Technology", "Entertainment", "Sports", "General"];
const EMPTY_LIST = [];

const emptyKeyword = {
  keyword: "",
  volume: 0,
  difficulty: 0,
  cpc: "",
  priority: "Test first",
  category: "General",
  angle: "",
};

const emptyPlan = {
  title: "",
  primaryKeyword: "",
  secondaryKeywords: [],
  category: "General",
  plannedFor: "",
  assignedTo: "",
  status: "planned",
};

const formatNumber = (value) => Number(value || 0).toLocaleString("en-US");
const formatDate = (value) => value ? new Date(value).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" }) : "—";
const formatDateTime = (value) => value ? new Date(value).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" }) : "Not available";
const toLocalInputDate = (value) => {
  const date = value ? new Date(value) : new Date();
  date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
  return date.toISOString().slice(0, 16);
};
const csvCell = (value) => {
  let text = String(value ?? "");
  if (/^[=+\-@]/.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
};

function MetricCard({ label, value, note }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <p className="text-sm font-medium text-slate-500">{label}</p>
      <p className="mt-2 text-3xl font-black text-slate-950">{value}</p>
      {note && <p className="mt-1 text-xs text-slate-500">{note}</p>}
    </div>
  );
}

function AdminSeoOpportunities() {
  const navigate = useNavigate();
  const role = normalizeRole(getStoredAdminSession()?.user?.role);
  const canManage = hasRolePermission(role, ["content:manage"]);
  const canManageAutomation = role === "administrator" || role === "super_admin";
  const [activeTab, setActiveTab] = useState("Overview");
  const [overview, setOverview] = useState(null);
  const [plans, setPlans] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);
  const [keywordForm, setKeywordForm] = useState(null);
  const [planForm, setPlanForm] = useState(null);
  const [filters, setFilters] = useState({ priority: "all", category: "all", difficulty: "all", contentStatus: "all", sort: "volume" });
  const [articleEdits, setArticleEdits] = useState({});
  const [liveData, setLiveData] = useState({ opportunities: [], feedStatuses: [], lastFetchedAt: null, unavailable: false });
  const [liveLoading, setLiveLoading] = useState(false);
  const [liveRefreshing, setLiveRefreshing] = useState(false);
  const [liveFilters, setLiveFilters] = useState({ category: "all", keyword: "all", source: "all", dateRange: "7d", sort: "newest", status: "new" });
  const [opportunityEdits, setOpportunityEdits] = useState({});
  const [calendarForm, setCalendarForm] = useState(null);
  const [automationSettings, setAutomationSettings] = useState({
    enabled: false,
    mode: "manual",
    frequencyMinutes: 60,
    allowedCategories: [],
    minimumQualityScore: 85,
    requireSourceVerification: true,
    requireSeoMetadata: true,
    requireArticleCompleteness: true,
    lastRunAt: null,
    lastRunStatus: "never",
  });
  const [automationCategories, setAutomationCategories] = useState([]);
  const [automationLogs, setAutomationLogs] = useState([]);
  const [automationSaving, setAutomationSaving] = useState(false);
  const [automationLoading, setAutomationLoading] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [overviewResponse, plansResponse] = await Promise.all([
        API.get("/news/admin/seo"),
        API.get("/news/admin/seo/plans"),
      ]);
      setOverview(overviewResponse.data);
      setPlans(plansResponse.data.plans || []);
    } catch (requestError) {
      setError(getApiErrorMessage(requestError, "SEO opportunity data"));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { loadData(); }, [loadData]);

  const loadLiveNews = useCallback(async () => {
    setLiveLoading(true);
    try {
      const response = await API.get("/news/admin/seo/live?status=all");
      setLiveData(response.data);
    } catch (requestError) {
      setError(getApiErrorMessage(requestError, "live news opportunities"));
    } finally {
      setLiveLoading(false);
    }
  }, []);

  useEffect(() => {
    if (activeTab === "Live news") loadLiveNews();
  }, [activeTab, loadLiveNews]);

  const loadAutomation = useCallback(async () => {
    if (!canManageAutomation) return;
    setAutomationLoading(true);
    try {
      const [settingsResponse, logsResponse] = await Promise.all([
        API.get("/ai/automation"),
        API.get("/ai/automation/logs?limit=30"),
      ]);
      setAutomationSettings(settingsResponse.data.settings);
      setAutomationCategories(settingsResponse.data.categories || []);
      setAutomationLogs(logsResponse.data.logs || []);
    } catch (requestError) {
      setError(getApiErrorMessage(requestError, "AI news automation"));
    } finally {
      setAutomationLoading(false);
    }
  }, [canManageAutomation]);

  useEffect(() => {
    if (activeTab === "AI Automation") loadAutomation();
  }, [activeTab, loadAutomation]);

  const keywords = overview?.keywords ?? EMPTY_LIST;
  const articles = overview?.seoSuggestions ?? EMPTY_LIST;
  const filteredKeywords = useMemo(() => {
    const filtered = keywords.filter((item) =>
      (filters.priority === "all" || item.priority === filters.priority)
      && (filters.category === "all" || item.category === filters.category)
      && (filters.contentStatus === "all" || item.contentStatus === filters.contentStatus)
      && (filters.difficulty === "all"
        || (filters.difficulty === "easy" && item.difficulty <= 30)
        || (filters.difficulty === "medium" && item.difficulty > 30 && item.difficulty <= 60)
        || (filters.difficulty === "hard" && item.difficulty > 60))
    );
    return filtered.sort((a, b) => {
      if (filters.sort === "difficulty") return a.difficulty - b.difficulty;
      if (filters.sort === "cpc") return (b.cpc ?? -1) - (a.cpc ?? -1);
      return b.volume - a.volume;
    });
  }, [keywords, filters]);
  const filteredOpportunities = useMemo(() => {
    const now = Date.now();
    const ageMs = liveFilters.dateRange === "24h" ? 24 * 3600000
      : liveFilters.dateRange === "7d" ? 7 * 86400000
        : liveFilters.dateRange === "30d" ? 30 * 86400000 : null;
    return (liveData.opportunities || [])
      .filter((item) => liveFilters.category === "all" || item.category === liveFilters.category)
      .filter((item) => liveFilters.keyword === "all"
        || item.primaryKeyword === liveFilters.keyword
        || item.secondaryKeywords.includes(liveFilters.keyword)
        || item.matchedKeywords.some((match) => match.keyword === liveFilters.keyword))
      .filter((item) => liveFilters.source === "all" || item.sources.some((source) => source.publisher === liveFilters.source))
      .filter((item) => liveFilters.status === "all" || item.status === liveFilters.status)
      .filter((item) => !ageMs || now - new Date(item.publishedAt).getTime() <= ageMs)
      .sort((a, b) => liveFilters.sort === "relevance"
        ? b.opportunityScore - a.opportunityScore
        : new Date(b.publishedAt) - new Date(a.publishedAt));
  }, [liveData.opportunities, liveFilters]);

  const refreshLiveNews = async () => {
    setLiveRefreshing(true);
    setError("");
    try {
      const response = await API.post("/news/admin/seo/live/refresh");
      setLiveData((current) => ({ ...current, feedStatuses: response.data.feedStatuses || current.feedStatuses }));
      if (response.data.unavailable) setError("All live news feeds are currently unavailable. Cached opportunities, if any, have been kept.");
      else setNotice(`Feed refresh finished; ${response.data.matchedCount} target-keyword matches were checked. No articles were created or published.`);
      await loadLiveNews();
    } catch (requestError) {
      setError(getApiErrorMessage(requestError, "live news feeds"));
      await loadLiveNews();
    } finally {
      setLiveRefreshing(false);
    }
  };

  const updateOpportunityStatus = async (item, status, extra = {}) => {
    try {
      await API.patch(`/news/admin/seo/live/${item._id}/status`, { ids: item.ids, status, ...extra });
      setNotice(status === "dismissed" ? "Opportunity dismissed." : `Opportunity marked ${status}.`);
      await loadLiveNews();
    } catch (requestError) {
      setError(getApiErrorMessage(requestError, "news opportunity"));
    }
  };

  const generateOpportunityArticle = async (item) => {
    const alreadyGenerated = item.generatedArticleIds?.length > 0;
    if (alreadyGenerated && !window.confirm("This opportunity already has a draft. Create another separate draft?")) return;
    setError("");
    try {
      const response = await API.post(`/news/admin/seo/live/${item._id}/article`, { ids: item.ids, regenerate: alreadyGenerated });
      setNotice(response.data.message || "Draft created.");
      navigate(`/admin/news/edit/${response.data.news._id}`);
    } catch (requestError) {
      setError(getApiErrorMessage(requestError, "opportunity article draft"));
      await loadLiveNews();
    }
  };

  const saveAutomationSettings = async () => {
    setAutomationSaving(true);
    setError("");
    try {
      const response = await API.put("/ai/automation", {
        ...automationSettings,
        requireSourceVerification: true,
        requireSeoMetadata: true,
        requireArticleCompleteness: true,
      });
      setAutomationSettings(response.data.settings);
      setNotice(response.data.settings.enabled
        ? `AI RSS processing enabled in ${response.data.settings.mode} mode.`
        : "AI RSS processing is paused.");
      await loadAutomation();
    } catch (requestError) {
      setError(getApiErrorMessage(requestError, "AI news automation settings"));
    } finally {
      setAutomationSaving(false);
    }
  };

  const assignOpportunityKeywords = async (item) => {
    const edit = opportunityEdits[item._id] || { primaryKeyword: item.primaryKeyword, secondaryKeywords: item.secondaryKeywords };
    try {
      await API.patch(`/news/admin/seo/live/${item._id}/status`, {
        ids: item.ids,
        status: item.status,
        primaryKeyword: edit.primaryKeyword,
        secondaryKeywords: edit.secondaryKeywords,
      });
      setNotice("Opportunity keywords updated.");
      await loadLiveNews();
    } catch (requestError) {
      setError(getApiErrorMessage(requestError, "opportunity keywords"));
    }
  };

  const saveOpportunityToCalendar = async (event) => {
    event.preventDefault();
    setSaving(true);
    try {
      const item = calendarForm.item;
      const response = await API.post(`/news/admin/seo/live/${item._id}/plan`, {
        ids: item.ids,
        plannedFor: new Date(calendarForm.plannedFor).toISOString(),
        assignedTo: calendarForm.assignedTo,
        primaryKeyword: calendarForm.primaryKeyword,
        secondaryKeywords: calendarForm.secondaryKeywords,
      });
      setNotice(`Saved "${response.data.plan.title}" to the editorial calendar. No article was created or published.`);
      setCalendarForm(null);
      await Promise.all([loadLiveNews(), loadData()]);
    } catch (requestError) {
      setError(getApiErrorMessage(requestError, "editorial calendar"));
    } finally {
      setSaving(false);
    }
  };

  const exportCsv = () => {
    const rows = [
      ["Keyword", "Search volume (estimate)", "KD (estimate)", "CPC (estimate)", "Priority", "Category", "Content status", "Assigned articles", "Last updated"],
      ...filteredKeywords.map((item) => [
        item.keyword,
        item.volume,
        item.difficulty,
        item.cpc ?? "",
        item.priority,
        item.category,
        item.contentStatus,
        item.assignedArticles.map((article) => article.title).join("; "),
        item.updatedAt || "",
      ]),
    ];
    const csv = rows.map((row) => row.map(csvCell).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "newsstore24-keywords.csv";
    link.click();
    URL.revokeObjectURL(url);
  };

  const saveKeyword = async (event) => {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      await API.post("/news/admin/seo/keywords", {
        ...keywordForm,
        key: keywordForm.key || undefined,
        volume: Number(keywordForm.volume),
        difficulty: Number(keywordForm.difficulty),
        cpc: keywordForm.cpc === "" ? null : Number(keywordForm.cpc),
      });
      setKeywordForm(null);
      setNotice("Keyword saved.");
      await loadData();
    } catch (requestError) {
      setError(getApiErrorMessage(requestError, "keyword"));
    } finally {
      setSaving(false);
    }
  };

  const removeKeyword = async (keyword) => {
    if (!window.confirm(`Remove "${keyword}" from the keyword database?`)) return;
    try {
      await API.delete(`/news/admin/seo/keywords/${encodeURIComponent(keyword)}`);
      setNotice("Keyword removed.");
      await loadData();
    } catch (requestError) {
      setError(getApiErrorMessage(requestError, "keyword"));
    }
  };

  const saveArticleKeywords = async (article) => {
    const edit = articleEdits[article.id] || {
      primaryKeyword: article.primaryKeyword,
      secondaryKeywords: "",
      editorialReason: article.keywordTargetReason || "",
    };
    const secondaryKeywords = String(edit.secondaryKeywords || "")
      .split(",").map((item) => item.trim()).filter(Boolean);
    try {
      await API.patch(`/news/admin/seo/articles/${article.id}/keywords`, {
        primaryKeyword: edit.primaryKeyword || "",
        secondaryKeywords,
        editorialReason: edit.editorialReason || "",
      });
      setNotice(`Keyword mapping saved for "${article.title}".`);
      await loadData();
    } catch (requestError) {
      setError(getApiErrorMessage(requestError, "article keyword mapping"));
    }
  };

  const savePlan = async (event) => {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      const payload = {
        ...planForm,
        plannedFor: new Date(planForm.plannedFor).toISOString(),
        secondaryKeywords: planForm.secondaryKeywords || [],
      };
      if (planForm._id) await API.put(`/news/admin/seo/plans/${planForm._id}`, payload);
      else await API.post("/news/admin/seo/plans", payload);
      setPlanForm(null);
      setNotice("Editorial plan saved.");
      await loadData();
    } catch (requestError) {
      setError(getApiErrorMessage(requestError, "editorial plan"));
    } finally {
      setSaving(false);
    }
  };

  const removePlan = async (plan) => {
    if (!window.confirm(`Delete the editorial plan "${plan.title}"?`)) return;
    try {
      await API.delete(`/news/admin/seo/plans/${plan._id}`);
      setNotice("Editorial plan deleted.");
      await loadData();
    } catch (requestError) {
      setError(getApiErrorMessage(requestError, "editorial plan"));
    }
  };

  if (loading && !overview) {
    return <AdminLayout pageEyebrow="SEO & Editorial" pageTitle="SEO & News Opportunities"><p className="rounded-2xl bg-white p-8 text-center text-slate-600">Loading opportunity data…</p></AdminLayout>;
  }

  return (
    <AdminLayout pageEyebrow="SEO & Editorial" pageTitle="SEO & News Opportunities">
      <div className="space-y-5">
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-950">
          Search volume, KD and CPC are supplied initial research estimates, not live Google metrics. Live news discovery and Search Console are not connected, so this page does not claim that a topic is currently trending or breaking.
        </div>
        {error && <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">{error}</div>}
        {notice && <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</div>}
        <nav className="flex flex-wrap gap-2" aria-label="SEO opportunity sections">
          {tabs.map((tab) => (
            <button key={tab} type="button" onClick={() => setActiveTab(tab)} className={`rounded-xl px-4 py-2 text-sm font-semibold ${activeTab === tab ? "bg-slate-950 text-white" : "border border-slate-200 bg-white text-slate-700"}`}>
              {tab}
            </button>
          ))}
        </nav>

        {activeTab === "Overview" && (
          <section className="space-y-6">
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
              <MetricCard label="Keywords" value={overview?.summary.keywordCount ?? 0} />
              <MetricCard label="Coverage gaps" value={overview?.summary.uncoveredCount ?? 0} note="No matching published article" />
              <MetricCard label="Covered" value={overview?.summary.coveredCount ?? 0} />
              <MetricCard label="Primary targets" value={overview?.summary.targetedCount ?? 0} />
              <MetricCard label="Possible cannibalization" value={overview?.summary.cannibalizationCount ?? 0} />
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div><h2 className="text-xl font-bold text-slate-950">Keyword coverage opportunities</h2><p className="mt-1 text-sm text-slate-500">Recommendations are based on the provided estimates and this site’s published-article coverage.</p></div>
                <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-700">Generated {overview?.generatedAt ? new Date(overview.generatedAt).toLocaleString() : "—"}</span>
              </div>
              <div className="mt-4 divide-y divide-slate-100">
                {(overview?.recommendations || []).slice(0, 8).map((item) => (
                  <article key={item.primaryKeyword} className="py-4">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div><h3 className="font-bold text-slate-900">{item.headline}</h3><p className="mt-1 text-sm text-slate-600">Primary: {item.primaryKeyword} · {item.category} · {item.priority}</p></div>
                      <span className="text-xs text-slate-500">Volume estimate {formatNumber(item.volume)} · KD {item.difficulty} · CPC {item.cpc == null ? "—" : `$${Number(item.cpc).toFixed(2)}`}</span>
                    </div>
                    <p className="mt-2 text-sm text-slate-700">{item.angle}</p>
                    <p className="mt-1 text-xs text-slate-500">Suggested slug: /article/{item.slug} · Secondary: {item.secondaryKeywords.join(", ") || "None identified"}</p>
                    {item.internalLinks.length > 0 && <p className="mt-1 text-xs text-slate-500">Possible internal links: {item.internalLinks.map((link) => link.title).join(" · ")}</p>}
                  </article>
                ))}
                {!overview?.recommendations?.length && <p className="py-5 text-sm text-slate-600">Every catalog keyword currently has a matching published article. This is coverage matching, not a measure of ranking or traffic.</p>}
              </div>
            </div>
          </section>
        )}

        {activeTab === "Live news" && (
          <section className="space-y-5">
            <div className="rounded-2xl border border-sky-200 bg-sky-50 p-4 text-sm leading-6 text-sky-950">
              Stories come from the publishers’ public RSS feeds listed below. Scores are internal editorial triage only—not Google ranking or search-trend predictions. Refreshing feeds only updates opportunities; a draft is created only after an editor requests it or an administrator enables scheduled AI processing.
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4">
              <div><h2 className="text-xl font-bold text-slate-950">Live news discovery</h2><p className="mt-1 text-sm text-slate-600">Last story fetch: {formatDateTime(liveData.lastFetchedAt)} · refresh fetches feeds on demand; provider caching and limits are respected.</p></div>
              {canManage && <button type="button" disabled={liveRefreshing} onClick={refreshLiveNews} className="rounded-xl bg-red-600 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50">{liveRefreshing ? "Checking feeds…" : "Refresh news"}</button>}
            </div>
            <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
              {(liveData.feedStatuses || []).map((feed) => <div key={feed.id} className="rounded-xl border border-slate-200 bg-white p-3 text-sm">
                <div className="flex items-center justify-between gap-2"><span className="font-semibold text-slate-900">{feed.publisher} · {feed.category}</span><span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${feed.state === "available" ? "bg-emerald-100 text-emerald-800" : feed.state === "stale" ? "bg-amber-100 text-amber-800" : "bg-slate-100 text-slate-600"}`}>{feed.state.replace("_", " ")}</span></div>
                <p className="mt-1 text-xs text-slate-500">Last fetched: {formatDateTime(feed.lastFetchedAt)}{feed.error ? ` · ${feed.error}` : ""}</p>
              </div>)}
            </div>
            {!liveData.feedStatuses.length && <p className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-600">Feed status is not available yet. Use Refresh news to check the sources.</p>}
            {!canManage && <p className="rounded-xl bg-slate-100 p-3 text-sm text-slate-600">Read-only access. A content manager can refresh feeds and update editorial workflow statuses.</p>}
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
              <select aria-label="Filter live stories by category" value={liveFilters.category} onChange={(event) => setLiveFilters({ ...liveFilters, category: event.target.value })} className="rounded-lg border border-slate-300 bg-white p-2 text-sm"><option value="all">All categories</option>{[...new Set((liveData.opportunities || []).map((item) => item.category))].sort().map((item) => <option key={item}>{item}</option>)}</select>
              <select aria-label="Filter live stories by keyword" value={liveFilters.keyword} onChange={(event) => setLiveFilters({ ...liveFilters, keyword: event.target.value })} className="rounded-lg border border-slate-300 bg-white p-2 text-sm"><option value="all">All target keywords</option>{keywords.map((item) => <option key={item.key || item.keyword}>{item.keyword}</option>)}</select>
              <select aria-label="Filter live stories by publisher" value={liveFilters.source} onChange={(event) => setLiveFilters({ ...liveFilters, source: event.target.value })} className="rounded-lg border border-slate-300 bg-white p-2 text-sm"><option value="all">All publishers</option>{[...new Set((liveData.feedStatuses || []).map((item) => item.publisher))].map((item) => <option key={item}>{item}</option>)}</select>
              <select aria-label="Filter live stories by date" value={liveFilters.dateRange} onChange={(event) => setLiveFilters({ ...liveFilters, dateRange: event.target.value })} className="rounded-lg border border-slate-300 bg-white p-2 text-sm"><option value="24h">Last 24 hours</option><option value="7d">Last 7 days</option><option value="30d">Last 30 days</option><option value="all">Any date in cache</option></select>
              <select aria-label="Sort live stories" value={liveFilters.sort} onChange={(event) => setLiveFilters({ ...liveFilters, sort: event.target.value })} className="rounded-lg border border-slate-300 bg-white p-2 text-sm"><option value="newest">Sort: newest</option><option value="relevance">Sort: relevance</option></select>
              <select aria-label="Filter live story workflow status" value={liveFilters.status} onChange={(event) => setLiveFilters({ ...liveFilters, status: event.target.value })} className="rounded-lg border border-slate-300 bg-white p-2 text-sm"><option value="new">New</option><option value="reviewed">Reviewed</option><option value="researching">Researching</option><option value="planned">Planned</option><option value="dismissed">Dismissed</option><option value="all">All statuses</option></select>
            </div>
            {liveLoading && <p className="rounded-xl bg-white p-5 text-center text-sm text-slate-600">Loading cached story opportunities…</p>}
            {!liveLoading && !filteredOpportunities.length && <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-600">{liveData.feedStatuses.some((item) => item.state === "available") ? "No target-keyword matches for these filters. Try another date/status or refresh later." : liveData.feedStatuses.some((item) => item.state === "stale" || item.state === "unavailable") ? "Current feeds are stale or unavailable. The status above shows each source’s last successful fetch; no new stories are being presented as current." : "No live feed data has been checked yet. Use Refresh news; if sources are unavailable, their status will be shown above."}</div>}
            <div className="space-y-4">
              {filteredOpportunities.map((item) => {
                const edit = opportunityEdits[item._id] || { primaryKeyword: item.primaryKeyword, secondaryKeywords: item.secondaryKeywords || [] };
                const olderThanDay = Date.now() - new Date(item.publishedAt).getTime() > 24 * 60 * 60 * 1000;
                return <article key={item._id} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2"><span className={`rounded-full px-2.5 py-1 text-xs font-bold ${item.opportunityLevel === "High opportunity" ? "bg-emerald-100 text-emerald-800" : item.opportunityLevel === "Medium opportunity" ? "bg-amber-100 text-amber-900" : "bg-slate-100 text-slate-700"}`}>{item.opportunityLevel}</span><span className="text-xs text-slate-500">Internal score {item.opportunityScore}/100 · relevance {item.relevanceScore}%</span><span className="rounded-full bg-slate-100 px-2 py-1 text-xs capitalize text-slate-600">{item.status}</span></div>
                      <h3 className="mt-3 text-lg font-bold text-slate-950">{item.title}</h3>
                      <p className="mt-1 text-sm text-slate-600">{item.publisher} · {item.category} · Published {formatDateTime(item.publishedAt)} · Fetched {formatDateTime(item.fetchedAt)}</p>
                      {olderThanDay && <p className="mt-2 text-xs font-semibold text-amber-800">Dated story — published over 24 hours ago; not labeled breaking.</p>}
                      {item.duplicateCount > 0 && <p className="mt-2 text-xs font-semibold text-blue-800">Grouped with {item.duplicateCount} similar publisher {item.duplicateCount === 1 ? "story" : "stories"} covering the same event.</p>}
                    </div>
                    <a href={item.sourceUrl} target="_blank" rel="noopener noreferrer" className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold text-blue-800 underline">Open original source</a>
                  </div>
                  <div className="mt-4 grid gap-3 border-t border-slate-100 pt-4 md:grid-cols-2">
                    <div><p className="text-xs font-bold uppercase tracking-wide text-slate-500">Keyword match</p><p className="mt-1 text-sm font-semibold text-slate-900">Primary: {item.primaryKeyword}</p><p className="mt-1 text-sm text-slate-600">Related: {item.secondaryKeywords.join(", ") || "No other target keyword matched"}</p><p className="mt-2 text-sm text-slate-700">{item.editorialReason}</p></div>
                    <div><p className="text-xs font-bold uppercase tracking-wide text-slate-500">Editorial angle</p><p className="mt-1 text-sm text-slate-700">{item.matchedKeywords.find((match) => match.keyword === item.primaryKeyword)?.angle || "Review the original reporting and determine whether an original, well-sourced angle is justified."}</p>
                      {item.matchingArticles.length > 0 && <div className="mt-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-950"><p className="font-semibold">Existing coverage found — review before planning an update.</p>{item.matchingArticles.map((article) => <p key={article.id} className="mt-1"><a href={article.url} target="_blank" rel="noopener noreferrer" className="underline">{article.title}</a> · last updated {formatDateTime(article.updatedAt)}</p>)}<p className="mt-1 text-xs">Update only if this source adds verified facts or material developments.</p></div>}
                    </div>
                  </div>
                  {item.sources.length > 1 && <div className="mt-3 text-xs text-slate-500">Other source links: {item.sources.filter((source) => source.sourceUrl !== item.sourceUrl).map((source) => <a key={source.sourceUrl} href={source.sourceUrl} target="_blank" rel="noopener noreferrer" className="ml-2 underline">{source.publisher} ({formatDateTime(source.publishedAt)})</a>)}</div>}
                  {canManage && <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-4">
                    <label className="text-xs font-semibold text-slate-600">Primary<select aria-label={`Primary keyword for ${item.title}`} value={edit.primaryKeyword} onChange={(event) => setOpportunityEdits({ ...opportunityEdits, [item._id]: { ...edit, primaryKeyword: event.target.value } })} className="ml-1 rounded border border-slate-300 p-1.5 text-sm">{item.matchedKeywords.map((match) => <option key={match.keyword}>{match.keyword}</option>)}</select></label>
                    <label className="text-xs font-semibold text-slate-600">Secondary<select aria-label={`Secondary keywords for ${item.title}`} multiple value={edit.secondaryKeywords} onChange={(event) => setOpportunityEdits({ ...opportunityEdits, [item._id]: { ...edit, secondaryKeywords: [...event.target.selectedOptions].map((option) => option.value) } })} className="ml-1 min-w-40 rounded border border-slate-300 p-1.5 text-sm">{item.matchedKeywords.filter((match) => match.keyword !== edit.primaryKeyword).map((match) => <option key={match.keyword} value={match.keyword}>{match.keyword}</option>)}</select></label>
                    <button type="button" onClick={() => assignOpportunityKeywords(item)} className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700">Save keywords</button>
                    <button type="button" disabled={item.articleGenerationStatus === "processing"} onClick={() => generateOpportunityArticle(item)} className="rounded-lg border border-sky-300 px-3 py-2 text-xs font-semibold text-sky-800 disabled:opacity-50">{item.generatedArticleIds?.length ? "Generate another draft" : "Generate article draft"}</button>
                    <button type="button" onClick={() => updateOpportunityStatus(item, "reviewed")} className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700">Mark reviewed</button>
                    <button type="button" onClick={() => updateOpportunityStatus(item, "researching")} className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700">Mark researching</button>
                    <button type="button" onClick={() => setCalendarForm({ item, primaryKeyword: item.primaryKeyword, secondaryKeywords: item.secondaryKeywords, plannedFor: toLocalInputDate(), assignedTo: "" })} className="rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white">Add to editorial calendar</button>
                    <button type="button" onClick={() => updateOpportunityStatus(item, "planned")} className="rounded-lg border border-blue-300 px-3 py-2 text-xs font-semibold text-blue-800">Mark planned</button>
                    <button type="button" onClick={() => updateOpportunityStatus(item, "dismissed")} className="rounded-lg border border-rose-200 px-3 py-2 text-xs font-semibold text-rose-700">Dismiss</button>
                  </div>}
                </article>;
              })}
            </div>
          </section>
        )}

        {activeTab === "Keywords" && (
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div><h2 className="text-xl font-bold text-slate-950">Keyword research database</h2><p className="mt-1 text-sm text-slate-500">Starter figures are preserved as supplied and are not guaranteed current.</p></div>
              <div className="flex gap-2">
                <button type="button" onClick={exportCsv} className="rounded-xl border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700">Export CSV</button>
                {canManage && <button type="button" onClick={() => setKeywordForm({ ...emptyKeyword })} className="rounded-xl bg-red-600 px-3 py-2 text-sm font-semibold text-white">Add keyword</button>}
              </div>
            </div>
            <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
              <select aria-label="Filter by priority" value={filters.priority} onChange={(event) => setFilters({ ...filters, priority: event.target.value })} className="rounded-lg border border-slate-300 p-2 text-sm"><option value="all">All priorities</option>{priorities.map((item) => <option key={item}>{item}</option>)}</select>
              <select aria-label="Filter by category" value={filters.category} onChange={(event) => setFilters({ ...filters, category: event.target.value })} className="rounded-lg border border-slate-300 p-2 text-sm"><option value="all">All categories</option>{[...new Set(keywords.map((item) => item.category))].sort().map((item) => <option key={item}>{item}</option>)}</select>
              <select aria-label="Filter by difficulty" value={filters.difficulty} onChange={(event) => setFilters({ ...filters, difficulty: event.target.value })} className="rounded-lg border border-slate-300 p-2 text-sm"><option value="all">All KD</option><option value="easy">KD 0–30</option><option value="medium">KD 31–60</option><option value="hard">KD 61–100</option></select>
              <select aria-label="Filter by content status" value={filters.contentStatus} onChange={(event) => setFilters({ ...filters, contentStatus: event.target.value })} className="rounded-lg border border-slate-300 p-2 text-sm"><option value="all">All content states</option>{["Uncovered", "Covered", "Targeted"].map((item) => <option key={item}>{item}</option>)}</select>
              <select aria-label="Sort keywords" value={filters.sort} onChange={(event) => setFilters({ ...filters, sort: event.target.value })} className="rounded-lg border border-slate-300 p-2 text-sm"><option value="volume">Sort: volume</option><option value="difficulty">Sort: KD</option><option value="cpc">Sort: CPC</option></select>
            </div>
            <div className="mt-4 overflow-x-auto rounded-xl border border-slate-200">
              <table className="min-w-full text-left text-sm">
                <thead className="bg-slate-50 text-xs uppercase text-slate-600"><tr>{["Keyword", "Volume*", "KD*", "CPC*", "Priority", "Category", "Coverage", "Assigned articles", "Updated", ...(canManage ? ["Actions"] : [])].map((item) => <th key={item} className="px-3 py-3">{item}</th>)}</tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredKeywords.map((item) => <tr key={item.key || item.keyword}>
                    <td className="px-3 py-3 font-semibold text-slate-900">{item.keyword}</td><td className="px-3 py-3">{formatNumber(item.volume)}</td><td className="px-3 py-3">{item.difficulty}</td><td className="px-3 py-3">{item.cpc == null ? "—" : `$${Number(item.cpc).toFixed(2)}`}</td><td className="px-3 py-3">{item.priority}</td><td className="px-3 py-3">{item.category}</td><td className="px-3 py-3">{item.cannibalization ? "Possible cannibalization" : item.contentStatus}</td>
                    <td className="max-w-64 px-3 py-3">{item.assignedArticles.length ? item.assignedArticles.map((article) => article.title).join("; ") : "—"}</td><td className="px-3 py-3">{formatDate(item.updatedAt)}</td>
                    {canManage && <td className="whitespace-nowrap px-3 py-3"><button type="button" onClick={() => setKeywordForm({ ...item, key: item.key || item.keyword, cpc: item.cpc ?? "" })} className="text-blue-700 underline">Edit</button><button type="button" onClick={() => removeKeyword(item.key || item.keyword)} className="ml-3 text-rose-700 underline">Delete</button></td>}
                  </tr>)}
                </tbody>
              </table>
            </div>
            <p className="mt-2 text-xs text-slate-500">* Initial research data supplied for this project; not live Google metrics. “Coverage” means a matching published article was found, not that it ranks.</p>
          </section>
        )}

        {activeTab === "Article coverage" && (
          <section className="space-y-5">
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <h2 className="text-xl font-bold text-slate-950">Published article keyword mapping</h2>
              <p className="mt-1 text-sm text-slate-500">Matching uses up to 5,000 most recently published articles, assigned keywords, existing article keywords and title text. Duplicate primary targets are flagged for editorial review.</p>
              <div className="mt-4 divide-y divide-slate-100">
                {keywords.filter((item) => item.assignedArticles.length || item.cannibalization).map((item) => <div key={item.key || item.keyword} className="py-3">
                  <p className="font-semibold text-slate-900">{item.keyword} {item.cannibalization && <span className="ml-2 text-xs font-semibold text-amber-700">Review possible cannibalization</span>}</p>
                  {item.assignedArticles.map((article) => <p key={article._id} className="mt-1 text-sm text-slate-600">{article.title} {article.primaryKeyword && `· primary: ${article.primaryKeyword}`}</p>)}
                </div>)}
                {!keywords.some((item) => item.assignedArticles.length) && <p className="py-4 text-sm text-slate-600">No published articles match these catalog keywords yet.</p>}
              </div>
            </div>
            {canManage && <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <h2 className="text-xl font-bold text-slate-950">Assign keywords to articles</h2>
              <div className="mt-4 space-y-3">
                {articles.map((article) => {
                  const edit = articleEdits[article.id] || { primaryKeyword: article.primaryKeyword, secondaryKeywords: "", editorialReason: article.keywordTargetReason || "" };
                  return <div key={article.id} className="grid gap-2 rounded-xl border border-slate-200 p-3 lg:grid-cols-[1.4fr_1fr_1.4fr_1.4fr_auto] lg:items-center">
                    <div><p className="font-semibold text-slate-900">{article.title}</p><p className="text-xs text-slate-500">{article.category} · published {formatDate(article.publishedAt)}</p></div>
                    <select aria-label={`Primary keyword for ${article.title}`} value={edit.primaryKeyword || ""} onChange={(event) => setArticleEdits({ ...articleEdits, [article.id]: { ...edit, primaryKeyword: event.target.value } })} className="rounded-lg border border-slate-300 p-2 text-sm"><option value="">No primary keyword</option>{keywords.map((item) => <option key={item.key || item.keyword} value={item.keyword}>{item.keyword}</option>)}</select>
                    <input aria-label={`Secondary keywords for ${article.title}`} placeholder="Secondary keywords, comma separated" value={edit.secondaryKeywords || ""} onChange={(event) => setArticleEdits({ ...articleEdits, [article.id]: { ...edit, secondaryKeywords: event.target.value } })} className="rounded-lg border border-slate-300 p-2 text-sm" />
                    <input aria-label={`Editorial reason for target keyword on ${article.title}`} placeholder="Reason if reusing a primary keyword" value={edit.editorialReason || ""} onChange={(event) => setArticleEdits({ ...articleEdits, [article.id]: { ...edit, editorialReason: event.target.value } })} className="rounded-lg border border-slate-300 p-2 text-sm" />
                    <button type="button" onClick={() => saveArticleKeywords(article)} className="rounded-lg bg-slate-900 px-3 py-2 text-sm font-semibold text-white">Save</button>
                    {article.suggestions.length > 0 && <p className="text-xs text-amber-800 lg:col-span-5">SEO review: {article.suggestions.join(" ")}</p>}
                    <p className="text-xs text-slate-500 lg:col-span-5">{article.imageAltStatus} {article.structuredDataStatus}</p>
                  </div>;
                })}
                {!articles.length && <p className="text-sm text-slate-600">No published articles available for review.</p>}
              </div>
            </div>}
            {!canManage && <p className="rounded-xl bg-slate-100 p-3 text-sm text-slate-600">Read-only access. Ask a content manager to change article keyword assignments.</p>}
          </section>
        )}

        {activeTab === "AI Automation" && (
          <section className="space-y-4">
            {!canManageAutomation ? (
              <p className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-600">Only an administrator or Super Admin can configure or view AI publishing automation.</p>
            ) : automationLoading ? (
              <p className="rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-600">Loading automation settings…</p>
            ) : (
              <>
                <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm leading-6 text-amber-950">
                  Automation is OFF by default. Manual mode creates RSS-based research drafts only. Automatic mode can publish only RSS drafts that pass every configured gate and have been explicitly fact-verified by an editor. The existing scheduled GNews importer is separate and unchanged.
                </div>
                <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div><h2 className="text-xl font-bold text-slate-950">AI RSS processing</h2><p className="mt-1 text-sm text-slate-500">Last run: {formatDateTime(automationSettings.lastRunAt)} · status: {automationSettings.lastRunStatus}</p></div>
                    <label className="flex items-center gap-2 text-sm font-bold text-slate-900">
                      <input type="checkbox" checked={automationSettings.enabled} onChange={(event) => setAutomationSettings({ ...automationSettings, enabled: event.target.checked })} />
                      {automationSettings.enabled ? "Enabled" : "Paused"}
                    </label>
                  </div>
                  <div className="mt-4 grid gap-3 md:grid-cols-2">
                    <label className="text-sm font-semibold text-slate-700">Publishing mode
                      <select value={automationSettings.mode} onChange={(event) => setAutomationSettings({ ...automationSettings, mode: event.target.value })} className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2">
                        <option value="manual">Manual approval — create drafts only</option><option value="automatic">Automatic — publish only after all gates pass</option>
                      </select>
                    </label>
                    <label className="text-sm font-semibold text-slate-700">Run frequency (minutes)
                      <input type="number" min="15" max="10080" value={automationSettings.frequencyMinutes} onChange={(event) => setAutomationSettings({ ...automationSettings, frequencyMinutes: Number(event.target.value) })} className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2" />
                    </label>
                    <label className="text-sm font-semibold text-slate-700">Minimum quality score (0–100)
                      <input type="number" min="0" max="100" value={automationSettings.minimumQualityScore} onChange={(event) => setAutomationSettings({ ...automationSettings, minimumQualityScore: Number(event.target.value) })} className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2" />
                    </label>
                    <fieldset className="rounded-lg border border-slate-200 p-3">
                      <legend className="px-1 text-sm font-semibold text-slate-700">Allowed categories</legend>
                      <div className="flex flex-wrap gap-3">{automationCategories.map((category) => <label key={category} className="flex items-center gap-1 text-sm text-slate-700">
                        <input type="checkbox" checked={automationSettings.allowedCategories.includes(category)} onChange={(event) => setAutomationSettings((current) => ({
                          ...current,
                          allowedCategories: event.target.checked
                            ? [...current.allowedCategories, category]
                            : current.allowedCategories.filter((item) => item !== category),
                        }))} />
                        {category}
                      </label>)}</div>
                    </fieldset>
                    <div className="rounded-lg bg-slate-50 p-3 text-sm text-slate-700 md:col-span-2">
                      Required and non-disableable: approved available sources, manual fact verification, SEO metadata, complete article, minimum quality score, duplicate checks, and category allow-list. Failed checks leave the article as a draft.
                    </div>
                  </div>
                  <button type="button" disabled={automationSaving} onClick={saveAutomationSettings} className="mt-4 rounded-xl bg-slate-950 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50">
                    {automationSaving ? "Saving…" : "Save automation settings"}
                  </button>
                </div>
                <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                  <h2 className="text-xl font-bold text-slate-950">Processing and publishing logs</h2>
                  <div className="mt-3 divide-y divide-slate-100">
                    {automationLogs.map((log) => <div key={log._id} className="py-3">
                      <div className="flex flex-wrap justify-between gap-2"><p className="font-semibold text-slate-800">{log.event} · {log.status}</p><time className="text-xs text-slate-500">{formatDateTime(log.createdAt)}</time></div>
                      <p className="mt-1 text-sm text-slate-600">{log.message}</p>
                    </div>)}
                    {!automationLogs.length && <p className="py-3 text-sm text-slate-500">No automation runs have been recorded.</p>}
                  </div>
                </div>
              </>
            )}
          </section>
        )}

        {activeTab === "Editorial calendar" && (
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-xl font-bold text-slate-950">Editorial news calendar</h2><p className="mt-1 text-sm text-slate-500">Planning only; nothing is automatically published.</p></div>{canManage && <button type="button" onClick={() => setPlanForm({ ...emptyPlan, plannedFor: toLocalInputDate() })} className="rounded-xl bg-red-600 px-3 py-2 text-sm font-semibold text-white">Plan a topic</button>}</div>
            <div className="mt-4 overflow-x-auto rounded-xl border border-slate-200">
              <table className="min-w-full text-left text-sm"><thead className="bg-slate-50 text-xs uppercase text-slate-600"><tr>{["Publish date", "Topic", "Target keyword", "Category", "Assigned editor", "Status", ...(canManage ? ["Actions"] : [])].map((item) => <th key={item} className="px-3 py-3">{item}</th>)}</tr></thead>
                <tbody className="divide-y divide-slate-100">{plans.map((plan) => <tr key={plan._id}><td className="px-3 py-3">{formatDate(plan.plannedFor)}</td><td className="px-3 py-3 font-semibold">{plan.title}</td><td className="px-3 py-3">{plan.primaryKeyword || "—"}</td><td className="px-3 py-3">{plan.category}</td><td className="px-3 py-3">{plan.assignedTo || "—"}</td><td className="px-3 py-3 capitalize">{plan.status}</td>{canManage && <td className="whitespace-nowrap px-3 py-3"><button type="button" onClick={() => setPlanForm({ ...plan, plannedFor: toLocalInputDate(plan.plannedFor) })} className="text-blue-700 underline">Edit</button><button type="button" onClick={() => removePlan(plan)} className="ml-3 text-rose-700 underline">Delete</button></td>}</tr>)}
                  {!plans.length && <tr><td colSpan={canManage ? 7 : 6} className="px-3 py-8 text-center text-slate-500">No topics planned yet.</td></tr>}
                </tbody></table>
            </div>
          </section>
        )}
      </div>

      {keywordForm && <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4" role="dialog" aria-modal="true" aria-labelledby="keyword-form-title">
        <form onSubmit={saveKeyword} className="max-h-[90vh] w-full max-w-2xl space-y-3 overflow-y-auto rounded-2xl bg-white p-5 shadow-xl">
          <div className="flex items-center justify-between"><h2 id="keyword-form-title" className="text-xl font-bold">{keywords.some((item) => item.keyword === keywordForm.keyword) ? "Edit keyword" : "Add keyword"}</h2><button type="button" onClick={() => setKeywordForm(null)} className="text-slate-500">Close</button></div>
          <label className="block text-sm font-semibold">Keyword<input required maxLength={120} value={keywordForm.keyword} onChange={(event) => setKeywordForm({ ...keywordForm, keyword: event.target.value })} className="mt-1 w-full rounded-lg border p-2" /></label>
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="text-sm font-semibold">Volume estimate<input required type="number" min="0" step="1" value={keywordForm.volume} onChange={(event) => setKeywordForm({ ...keywordForm, volume: event.target.value })} className="mt-1 w-full rounded-lg border p-2" /></label>
            <label className="text-sm font-semibold">KD<input required type="number" min="0" max="100" step="1" value={keywordForm.difficulty} onChange={(event) => setKeywordForm({ ...keywordForm, difficulty: event.target.value })} className="mt-1 w-full rounded-lg border p-2" /></label>
            <label className="text-sm font-semibold">CPC estimate<input type="number" min="0" step="0.01" value={keywordForm.cpc} onChange={(event) => setKeywordForm({ ...keywordForm, cpc: event.target.value })} className="mt-1 w-full rounded-lg border p-2" /></label>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-sm font-semibold">Priority<select value={keywordForm.priority} onChange={(event) => setKeywordForm({ ...keywordForm, priority: event.target.value })} className="mt-1 w-full rounded-lg border p-2">{priorities.map((item) => <option key={item}>{item}</option>)}</select></label>
            <label className="text-sm font-semibold">Category<input required maxLength={60} value={keywordForm.category} onChange={(event) => setKeywordForm({ ...keywordForm, category: event.target.value })} className="mt-1 w-full rounded-lg border p-2" /></label>
          </div>
          <label className="block text-sm font-semibold">Suggested article angle<textarea maxLength={1000} rows="3" value={keywordForm.angle || ""} onChange={(event) => setKeywordForm({ ...keywordForm, angle: event.target.value })} className="mt-1 w-full rounded-lg border p-2" /></label>
          <button disabled={saving} className="rounded-lg bg-red-600 px-4 py-2 font-semibold text-white disabled:opacity-50">{saving ? "Saving…" : "Save keyword"}</button>
        </form>
      </div>}

      {planForm && <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4" role="dialog" aria-modal="true" aria-labelledby="plan-form-title">
        <form onSubmit={savePlan} className="max-h-[90vh] w-full max-w-xl space-y-3 overflow-y-auto rounded-2xl bg-white p-5 shadow-xl">
          <div className="flex items-center justify-between"><h2 id="plan-form-title" className="text-xl font-bold">{planForm._id ? "Edit planned topic" : "Plan a topic"}</h2><button type="button" onClick={() => setPlanForm(null)} className="text-slate-500">Close</button></div>
          <label className="block text-sm font-semibold">Topic / headline<input required maxLength={200} value={planForm.title} onChange={(event) => setPlanForm({ ...planForm, title: event.target.value })} className="mt-1 w-full rounded-lg border p-2" /></label>
          <label className="block text-sm font-semibold">Primary keyword<select value={planForm.primaryKeyword} onChange={(event) => setPlanForm({ ...planForm, primaryKeyword: event.target.value })} className="mt-1 w-full rounded-lg border p-2"><option value="">None selected</option>{keywords.map((item) => <option key={item.key || item.keyword}>{item.keyword}</option>)}</select></label>
          <label className="block text-sm font-semibold">Secondary keywords<input value={(planForm.secondaryKeywords || []).join(", ")} onChange={(event) => setPlanForm({ ...planForm, secondaryKeywords: event.target.value.split(",").map((item) => item.trim()).filter(Boolean) })} className="mt-1 w-full rounded-lg border p-2" /></label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-sm font-semibold">Publish date/time<input required type="datetime-local" value={planForm.plannedFor} onChange={(event) => setPlanForm({ ...planForm, plannedFor: event.target.value })} className="mt-1 w-full rounded-lg border p-2" /></label>
            <label className="text-sm font-semibold">Assigned editor<input maxLength={120} value={planForm.assignedTo} onChange={(event) => setPlanForm({ ...planForm, assignedTo: event.target.value })} className="mt-1 w-full rounded-lg border p-2" /></label>
            <label className="text-sm font-semibold">Category<select value={planForm.category} onChange={(event) => setPlanForm({ ...planForm, category: event.target.value })} className="mt-1 w-full rounded-lg border p-2">{categories.map((item) => <option key={item}>{item}</option>)}</select></label>
            <label className="text-sm font-semibold">Status<select value={planForm.status} onChange={(event) => setPlanForm({ ...planForm, status: event.target.value })} className="mt-1 w-full rounded-lg border p-2">{planStatuses.map((item) => <option key={item} value={item}>{item[0].toUpperCase() + item.slice(1)}</option>)}</select></label>
          </div>
          <button disabled={saving} className="rounded-lg bg-red-600 px-4 py-2 font-semibold text-white disabled:opacity-50">{saving ? "Saving…" : "Save plan"}</button>
        </form>
      </div>}

      {calendarForm && <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4" role="dialog" aria-modal="true" aria-labelledby="live-plan-title">
        <form onSubmit={saveOpportunityToCalendar} className="max-h-[90vh] w-full max-w-xl space-y-3 overflow-y-auto rounded-2xl bg-white p-5 shadow-xl">
          <div className="flex items-center justify-between"><h2 id="live-plan-title" className="text-xl font-bold">Add opportunity to calendar</h2><button type="button" onClick={() => setCalendarForm(null)} className="text-slate-500">Close</button></div>
          <p className="rounded-lg bg-slate-50 p-3 text-sm text-slate-700">{calendarForm.item.title}<br /><span className="text-xs text-slate-500">Source headline copied as a planning reference; this does not create an article.</span></p>
          <label className="block text-sm font-semibold">Primary keyword<select value={calendarForm.primaryKeyword} onChange={(event) => setCalendarForm({ ...calendarForm, primaryKeyword: event.target.value })} className="mt-1 w-full rounded-lg border p-2">{calendarForm.item.matchedKeywords.map((match) => <option key={match.keyword}>{match.keyword}</option>)}</select></label>
          <label className="block text-sm font-semibold">Secondary keywords<select multiple value={calendarForm.secondaryKeywords} onChange={(event) => setCalendarForm({ ...calendarForm, secondaryKeywords: [...event.target.selectedOptions].map((option) => option.value) })} className="mt-1 min-h-24 w-full rounded-lg border p-2">{calendarForm.item.matchedKeywords.filter((match) => match.keyword !== calendarForm.primaryKeyword).map((match) => <option key={match.keyword} value={match.keyword}>{match.keyword}</option>)}</select></label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-sm font-semibold">Planned date/time<input required type="datetime-local" value={calendarForm.plannedFor} onChange={(event) => setCalendarForm({ ...calendarForm, plannedFor: event.target.value })} className="mt-1 w-full rounded-lg border p-2" /></label>
            <label className="text-sm font-semibold">Assigned editor<input maxLength={120} value={calendarForm.assignedTo} onChange={(event) => setCalendarForm({ ...calendarForm, assignedTo: event.target.value })} className="mt-1 w-full rounded-lg border p-2" /></label>
          </div>
          <button disabled={saving} className="rounded-lg bg-red-600 px-4 py-2 font-semibold text-white disabled:opacity-50">{saving ? "Saving…" : "Save to calendar"}</button>
        </form>
      </div>}
    </AdminLayout>
  );
}

export default AdminSeoOpportunities;
