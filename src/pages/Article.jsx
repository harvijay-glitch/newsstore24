import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import SEO from "../components/SEO";
import { getNewsArticle, getRelatedNews } from "../services/newsService";
import { translateTexts } from "../services/translationService";
import { formatArticleDate } from "../utils/articleDate";
import { optimizeImage } from "../utils/optimizeImage";

const safeArticleHtml = (html = "") => {
  if (typeof window === "undefined") return "";

  const isSafeTextColor = (color) => (
    /^#[\da-f]{3,8}$/i.test(color)
    || /^rgba?\(\s*[\d.%\s,]+\)$/i.test(color)
    || /^hsla?\(\s*[\d.%\s,deg]+\)$/i.test(color)
  );

  const documentFragment = new DOMParser().parseFromString(String(html), "text/html");
  documentFragment.querySelectorAll("script, style, iframe, object, embed, form, input, button").forEach((element) => element.remove());

  documentFragment.querySelectorAll("*").forEach((element) => {
    [...element.attributes].forEach((attribute) => {
      const name = attribute.name.toLowerCase();
      if (name.startsWith("on") || name === "srcdoc") {
        element.removeAttribute(attribute.name);
      } else if (name === "style") {
        const color = element.style.color.trim();
        element.removeAttribute(attribute.name);
        if (isSafeTextColor(color)) element.style.color = color;
      }
    });
  });

  documentFragment.querySelectorAll("a").forEach((link) => {
    const href = link.getAttribute("href") || "";
    if (!/^(https?:|mailto:|tel:|\/)/i.test(href)) {
      link.removeAttribute("href");
      return;
    }
    link.setAttribute("target", "_blank");
    link.setAttribute("rel", "noopener noreferrer");
  });

  // URLs pasted as normal text in the editor should still be usable links.
  // Existing anchors are left alone so manually linked text retains its label.
  const textNodes = [];
  const walker = documentFragment.createTreeWalker(documentFragment.body, NodeFilter.SHOW_TEXT);
  let textNode = walker.nextNode();
  while (textNode) {
    if (!textNode.parentElement?.closest("a")) textNodes.push(textNode);
    textNode = walker.nextNode();
  }
  textNodes.forEach((node) => {
    const text = node.textContent || "";
    const urlPattern = /(https?:\/\/[^\s<]+|www\.[^\s<]+)/gi;
    if (!urlPattern.test(text)) return;
    urlPattern.lastIndex = 0;

    const replacement = document.createDocumentFragment();
    let previousIndex = 0;
    text.replace(urlPattern, (matched, index) => {
      replacement.append(text.slice(previousIndex, index));
      const visibleUrl = matched.replace(/[),.!?;:]+$/, "");
      const trailingText = matched.slice(visibleUrl.length);
      const link = document.createElement("a");
      link.href = visibleUrl.startsWith("www.") ? `https://${visibleUrl}` : visibleUrl;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = visibleUrl;
      replacement.append(link, trailingText);
      previousIndex = index + matched.length;
      return matched;
    });
    replacement.append(text.slice(previousIndex));
    node.replaceWith(replacement);
  });

  return documentFragment.body.innerHTML;
};

function Article({ language = "en" }) {
  const { id } = useParams();
  const navigate = useNavigate();
  const [article, setArticle] = useState(null);
  const [relatedNews, setRelatedNews] = useState([]);
  const [error, setError] = useState("");
  const [translatedContent, setTranslatedContent] = useState(null);
  const [liked, setLiked] = useState(false);
  const [bookmarked, setBookmarked] = useState(false);
  const [showMore, setShowMore] = useState(false);
  const [comment, setComment] = useState("");
  const [comments, setComments] = useState([]);

  useEffect(() => {
    getNewsArticle(id).then((loadedArticle) => {
      setArticle(loadedArticle);
      if (loadedArticle?.slug && loadedArticle.slug !== id) {
        navigate(`/article/${loadedArticle.slug}`, { replace: true });
      }
    }).catch(() => setError("This news article could not be loaded."));
    getRelatedNews(id).then(setRelatedNews).catch(() => setRelatedNews([]));
    setLiked(localStorage.getItem(`newsstore24-liked-${id}`) === "true");
    setBookmarked(localStorage.getItem(`newsstore24-bookmarked-${id}`) === "true");
    setComments(JSON.parse(localStorage.getItem(`newsstore24-comments-${id}`) || "[]"));
  }, [id, navigate]);

  const toggleLike = () => {
    const next = !liked;
    setLiked(next);
    localStorage.setItem(`newsstore24-liked-${id}`, String(next));
  };

  const toggleSave = async () => {
    try {
      const response = await fetch(`${import.meta.env.VITE_API_URL || "https://newsstore24-1.onrender.com/api"}/news/bookmark/${article._id}`, { method: "PATCH" });
      if (response.ok) setBookmarked((current) => { const next = !current; localStorage.setItem(`newsstore24-bookmarked-${id}`, String(next)); return next; });
    } catch { setBookmarked((current) => !current); }
  };

  const shareArticle = async () => {
    const url = window.location.href;
    if (navigator.share) await navigator.share({ title: displayTitle, text: displayExcerpt, url });
    else await navigator.clipboard.writeText(url);
  };

  const submitComment = (event) => {
    event.preventDefault();
    const value = comment.trim();
    if (!value) return;
    const next = [...comments, { text: value, createdAt: new Date().toISOString() }];
    setComments(next);
    localStorage.setItem(`newsstore24-comments-${id}`, JSON.stringify(next));
    setComment("");
  };

  useEffect(() => {
    if (!article || language === "en") {
      setTranslatedContent(null);
      return;
    }

    let active = true;
    const translateArticle = async () => {
      const fields = [
        article.originalTitle || article.title || "",
        article.originalDescription || article.description || "",
        article.aiSummary || article.description || "",
        article.whyThisMatters || article.whyItMatters || "",
        ...keyPoints,
        ...keyFacts,
      ];
      try {
        const translated = await translateTexts(fields, language);
        if (!active) return;
        const keyPointCount = keyPoints.length;
        const keyFactCount = keyFacts.length;
        setTranslatedContent({
          title: translated[0] || fields[0],
          description: translated[1] || fields[1],
          summary: translated[2] || fields[2],
          whyItMatters: translated[3] || fields[3],
          keyPoints: translated.slice(4, 4 + keyPointCount).map((item, index) => item || fields[4 + index]),
          keyFacts: translated.slice(4 + keyPointCount, 4 + keyPointCount + keyFactCount).map((item, index) => item || fields[4 + keyPointCount + index]),
        });
      } catch {
        if (active) setTranslatedContent(null);
      }
    };
    translateArticle();
    return () => { active = false; };
  }, [article, language]);

  if (error) return <p className="mx-auto max-w-3xl px-6 py-20 text-center text-slate-600">{error}</p>;
  if (!article) return <p className="mx-auto max-w-3xl px-6 py-20 text-center text-slate-600">Loading article...</p>;

  const title = article.seoTitle || article.title;
  const visibleTitle = article.originalTitle || article.title || title;
  const sourceExcerpt = article.originalDescription || "";
  const author = "NewsStore24 Editorial Desk";
  const articleDetail = article.description || "Details are not available for this article yet.";
  const minimumLines = [articleDetail, "Additional details should be checked against the original source.", "The story may receive further updates.", "The report provides available context for readers.", "Important claims should be verified with the source.", "The publisher may add follow-up information.", "The article reflects the details currently available.", "Readers should check names, dates, and figures.", "Further reporting may clarify unresolved details.", "The original source remains the primary reference."];
  const keyPoints = [...(article.keyPoints || []), ...minimumLines].filter((item, index, items) => items.indexOf(item) === index).slice(0, 10);
  const keyFacts = [...(article.keyFacts || []), ...minimumLines].filter((item, index, items) => items.indexOf(item) === index).slice(0, 10);
  const displayTitle = translatedContent?.title || visibleTitle;
  const displayExcerpt = translatedContent?.description || sourceExcerpt;
  const summaryText = translatedContent?.summary || article.aiSummary || article.description || "Article summary is not available yet.";
  const summaryLines = String(summaryText).split(/(?<=[.!?])\s+/).filter(Boolean);
  const displaySummary = [...summaryLines, ...(translatedContent ? [] : ["Additional article context should be verified from the original source.", "The original report should be checked for later updates.", "Important details should be confirmed with the publisher.", "Readers should review the complete source article.", "Further reporting may add useful context.", "The available summary reflects the current article details.", "Source attribution should be considered when reading this summary.", "Any developing information may change as updates arrive.", "The original source remains the primary reference."])]
    .filter((item, index, items) => items.indexOf(item) === index)
    .slice(0, 10)
    .join("\n");
  const displayKeyPoints = translatedContent?.keyPoints?.length ? translatedContent.keyPoints : keyPoints;
  const displayKeyFacts = translatedContent?.keyFacts?.length ? translatedContent.keyFacts : keyFacts;
  const whyText = translatedContent?.whyItMatters || article.whyThisMatters || article.whyItMatters || "Review the original source for the latest context and updates.";
  const whyLines = String(whyText).split(/(?<=[.!?])\s+/).filter(Boolean);
  const displayWhyItMatters = [...whyLines, ...(translatedContent ? [] : ["The story may develop as more information becomes available.", "Its wider impact depends on verified details and responses.", "Check the original source for follow-up reporting.", "The report provides available context for readers.", "Important claims should be verified with the source.", "The publisher may add follow-up information.", "The article reflects the details currently available.", "Readers should check names, dates, and figures.", "The original source remains the primary reference."])]
    .filter((item, index, items) => items.indexOf(item) === index)
    .slice(0, 10)
    .join("\n");
  const displayTags = (article.keywords || []).filter(Boolean).length
    ? (article.keywords || []).filter(Boolean)
    : [...new Set(`${article.title || ""} ${article.description || ""}`.toLowerCase().match(/[a-z][a-z-]{3,}/g) || [])]
      .filter((tag) => !["about", "after", "before", "could", "their", "there", "which", "with", "from", "this", "that", "have", "news"].includes(tag))
      .slice(0, 8);
  const articleImage = article.generatedImageUrl || article.image;
  const articleContent = safeArticleHtml(article.content);
  const isManualPost = article.source === "Admin CMS";

  return (
    <>
      <SEO article={article} />
      <article className="mx-auto max-w-4xl px-4 py-8 sm:px-6 sm:py-12">
        <nav aria-label="Breadcrumb" className="text-sm font-medium text-slate-600">
          <Link to="/" className="text-blue-700 hover:underline">Home</Link><span className="mx-2">/</span>
          <Link to={`/${String(article.category || "general").toLowerCase()}`} className="text-blue-700 hover:underline">{article.category || "News"}</Link><span className="mx-2">/</span>
          <span className="text-slate-500">Article</span>
        </nav>
        <p className="mt-6 text-sm font-bold uppercase tracking-[0.16em] text-red-600">{article.category || "News"} · Reported by {article.source || "Original source"}</p>
        <h1 className="mt-3 text-3xl font-black leading-tight text-slate-950 sm:text-4xl md:text-5xl">{displayTitle}</h1>
        {displayExcerpt && <p className="mt-4 max-w-3xl text-lg leading-8 text-slate-700">{displayExcerpt}</p>}
        {articleImage && <a href={articleImage} target="_blank" rel="noopener noreferrer" className="mt-7 block" title="Open image"><img src={optimizeImage(articleImage, { width: 900 })} alt={displayTitle} width="900" height="506" fetchPriority="high" decoding="async" className="aspect-video w-full rounded-2xl object-cover shadow-sm transition hover:opacity-90" /></a>}

        <div className="mt-4 flex flex-wrap items-center gap-2 border-y border-slate-200 py-3">
          <a href="https://www.google.com/preferences/source?q=https://www.newsstore24.com/" target="_blank" rel="noopener noreferrer" className="inline-flex h-12 items-center gap-1 rounded-lg border border-red-500 px-4 text-sm font-bold text-slate-900 hover:bg-red-50">Prefer us on <span className="bg-gradient-to-r from-blue-600 via-red-500 to-yellow-500 bg-clip-text text-xl font-black text-transparent">G</span></a>
          <button type="button" onClick={toggleLike} aria-label="Like article" className={`grid h-12 w-12 place-items-center rounded-lg border text-lg ${liked ? "border-blue-300 bg-blue-50" : "border-slate-200 bg-white"}`}>👍</button>
          <button type="button" onClick={() => document.getElementById("article-comments")?.scrollIntoView({ behavior: "smooth" })} aria-label="Comment on article" className="grid h-12 w-12 place-items-center rounded-lg border border-slate-200 bg-white text-lg text-slate-700">▤</button>
          <a href={`https://wa.me/?text=${encodeURIComponent(`${displayTitle} ${window.location.href}`)}`} target="_blank" rel="noopener noreferrer" aria-label="Share on WhatsApp" className="grid h-12 w-12 place-items-center rounded-lg border border-slate-200 bg-white text-lg font-black text-green-600">●</a>
          <button type="button" onClick={shareArticle} aria-label="Share article" className="grid h-12 w-12 place-items-center rounded-lg border border-slate-200 bg-white text-lg font-bold text-slate-700">↗</button>
          <button type="button" onClick={toggleSave} aria-label="Bookmark article" className={`grid h-12 w-12 place-items-center rounded-lg border border-slate-200 bg-white text-lg ${bookmarked ? "text-red-600" : "text-slate-700"}`}>♡</button>
          <div className="relative"><button type="button" onClick={() => setShowMore((current) => !current)} aria-label="More article actions" className="grid h-12 w-12 place-items-center rounded-lg border border-slate-200 bg-white text-lg text-slate-700">⋮</button>{showMore && <div className="absolute right-0 top-14 z-10 w-44 rounded-xl border border-slate-200 bg-white p-2 text-sm shadow-xl"><button type="button" onClick={() => navigator.clipboard.writeText(window.location.href)} className="block w-full rounded-lg px-3 py-2 text-left hover:bg-slate-100">Copy link</button><Link to="/contact" className="block rounded-lg px-3 py-2 hover:bg-slate-100">Report / Contact</Link></div>}</div>
        </div>

        <div className="mt-6 grid gap-2 border-y border-slate-200 py-4 text-sm text-slate-600 sm:grid-cols-2 sm:gap-x-8">
          <p><span className="font-bold text-slate-900">By </span><Link to={`/author/${encodeURIComponent(author)}`} className="text-blue-600 hover:underline">{author}</Link></p>
          <p className="mt-1"><span className="font-bold text-slate-900">Reading time: </span>{article.readingTime || 1} min read</p>
          <p className="mt-1"><span className="font-bold text-slate-900">Published: </span>{formatArticleDate(article.publishedAt)}</p>
          <p className="mt-1"><span className="font-bold text-slate-900">Updated: </span>{formatArticleDate(article.updatedAt || article.publishedAt)}</p>
        </div>

        {!isManualPost && <section className="mt-8 border-l-4 border-red-600 pl-5">
          <p className="text-xs font-bold uppercase tracking-[0.16em] text-red-600">AI-assisted newsroom brief</p>
          <h2 className="text-2xl font-black">AI Summary</h2>
          <p className="mt-3 whitespace-pre-line text-base leading-8 text-slate-700 sm:text-lg">{displaySummary}</p>
        </section>}

        {articleContent && (
          <section className="prose prose-slate mt-8 max-w-none prose-a:text-blue-700 prose-a:underline prose-a:decoration-blue-300 hover:prose-a:text-blue-900">
            <div dangerouslySetInnerHTML={{ __html: articleContent }} />
          </section>
        )}

        {!isManualPost && <section className="mt-8 rounded-2xl bg-slate-50 p-6">
          <h2 className="text-2xl font-black">Key Points</h2>
          <ul className="mt-4 list-disc space-y-2 pl-5 text-slate-700">{displayKeyPoints.map((point) => <li key={point}>{point}</li>)}</ul>
        </section>}

        {!isManualPost && <section className="mt-8 rounded-2xl border border-sky-200 bg-sky-50 p-6">
          <h2 className="text-2xl font-black text-sky-950">Key Facts</h2>
          <ul className="mt-4 list-disc space-y-2 pl-5 text-sky-950">{displayKeyFacts.map((fact) => <li key={fact}>{fact}</li>)}</ul>
        </section>}

        {!isManualPost && <section className="mt-8 rounded-2xl border border-violet-200 bg-violet-50 p-6">
          <h2 className="text-2xl font-black text-violet-950">Why This Matters</h2>
          <p className="mt-3 whitespace-pre-line leading-7 text-violet-950">{displayWhyItMatters}</p>
        </section>}
        {!isManualPost && displayTags.length > 0 && <div className="mt-4 flex flex-wrap gap-2" aria-label="Related news tags">{displayTags.map((tag) => <Link key={tag} to={`/search?q=${encodeURIComponent(tag)}`} className="rounded-full bg-white px-3 py-1 text-xs font-black text-black ring-1 ring-violet-200 transition hover:bg-violet-100">{tag}</Link>)}</div>}

        {!isManualPost && <section className="mt-8 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="text-xl font-black">Original Source</h2>
          <p className="mt-2 text-slate-700">Reported by {article.source || "the original publisher"}. The AI Summary and analysis above are original AI-assisted editorial content, not a copy of the source report.</p>
          {article.url && <a href={article.url} target="_blank" rel="noopener noreferrer" className="mt-3 inline-block rounded-lg bg-blue-600 px-5 py-3 font-bold text-white hover:bg-blue-700">Read original article <span aria-hidden="true">↗</span></a>}
        </section>}
        <section id="article-comments" className="mt-8 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="text-xl font-black">Comments</h2>
          <form onSubmit={submitComment} className="mt-4 flex gap-2"><input value={comment} onChange={(event) => setComment(event.target.value)} placeholder="Write a comment" className="min-w-0 flex-1 rounded-lg border border-slate-200 px-3 py-2" /><button className="rounded-lg bg-red-600 px-4 py-2 font-semibold text-white">Post</button></form>
          {comments.map((item, index) => <p key={`${item.createdAt}-${index}`} className="mt-3 rounded-lg bg-slate-50 p-3 text-sm text-slate-700">{item.text}</p>)}
        </section>
        <p className="mt-8 rounded-xl bg-slate-100 p-4 text-sm leading-6 text-slate-600">Editorial disclosure: NewsStore24 generates original AI-assisted summaries, key facts, and context from attributed news sources. It does not claim to be the original reporter.</p>

        <section className="mt-12 border-t border-slate-200 pt-8">
          <h2 className="text-2xl font-black">Related News</h2>
          {relatedNews.length ? <div className="mt-5 grid gap-4 sm:grid-cols-2">{relatedNews.map((item) => <Link key={item._id} to={`/article/${item.slug || item._id}`} className="rounded-xl border border-slate-200 p-4 transition hover:border-blue-400 hover:shadow-sm"><p className="text-xs font-bold text-red-600">{item.source}</p><h3 className="mt-1 font-bold line-clamp-2">{item.seoTitle || item.title}</h3></Link>)}</div> : <p className="mt-4 text-slate-500">No related stories are available yet.</p>}
        </section>
      </article>
    </>
  );
}

export default Article;
