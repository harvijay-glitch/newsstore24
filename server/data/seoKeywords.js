export const initialSeoKeywords = [
  { keyword: "iran us war news", volume: 90500, difficulty: 23, cpc: 1.37, priority: "Test first", category: "World", angle: "Continuously updated US–Iran news explainer with timely sourcing and original context." },
  { keyword: "us iran news", volume: 301000, difficulty: 24, cpc: 2.26, priority: "Test first", category: "World", angle: "US–Iran relations topic hub with dated updates and background links." },
  { keyword: "government shutdown news", volume: 110000, difficulty: 24, cpc: null, priority: "Test first", category: "World", angle: "Shutdown status, federal services, worker pay and timeline." },
  { keyword: "news about ripple", volume: 368000, difficulty: 25, cpc: 3.15, priority: "Test first", category: "Crypto", angle: "Ripple/XRP news tracker with specialist financial/crypto reporting." },
  { keyword: "small business news", volume: 720, difficulty: 29, cpc: 5.44, priority: "Test first", category: "Business", angle: "Small-business policy, lending, tax and market updates." },
  { keyword: "technology trends 2026", volume: 320, difficulty: 33, cpc: 5.88, priority: "Test first", category: "Technology", angle: "Evidence-led technology trend roundup; refresh or replace for 2027." },
  { keyword: "ai regulation news", volume: 1900, difficulty: 42, cpc: 6.46, priority: "Test first", category: "Technology", angle: "US AI policy and regulation tracker with primary-source links." },
  { keyword: "us china news", volume: 6600, difficulty: 44, cpc: 2.71, priority: "Test first", category: "World", angle: "Trade, technology and diplomacy coverage." },
  { keyword: "consumer finance news", volume: 40, difficulty: 48, cpc: null, priority: "Test first", category: "Business", angle: "Personal-finance subtopic." },
  { keyword: "inflation news", volume: 5400, difficulty: 50, cpc: 5.79, priority: "Test first", category: "Business", angle: "Inflation data, CPI explainers and household-impact analysis." },
  { keyword: "personal finance news", volume: 1000, difficulty: 59, cpc: 6.62, priority: "Build authority", category: "Business", angle: "Personal-finance news hub." },
  { keyword: "tech layoffs news", volume: 140, difficulty: 61, cpc: null, priority: "Build authority", category: "Technology", angle: "Company-by-company layoff tracker with dates and primary sources." },
  { keyword: "startup funding news", volume: 720, difficulty: 64, cpc: 5.29, priority: "Build authority", category: "Business", angle: "Funding rounds and startup ecosystem updates." },
  { keyword: "federal reserve news", volume: 4400, difficulty: 66, cpc: 3.89, priority: "Build authority", category: "Business", angle: "Fed decisions, interest-rate coverage and explainers." },
  { keyword: "semiconductor news", volume: 2900, difficulty: 67, cpc: 5.06, priority: "Build authority", category: "Technology", angle: "Chip industry, supply chains, policy and company developments." },
  { keyword: "streaming service news", volume: 110, difficulty: 72, cpc: null, priority: "Build authority", category: "Entertainment", angle: "Platform changes, release calendars and price updates." },
  { keyword: "artificial intelligence news", volume: 90500, difficulty: 82, cpc: 5.60, priority: "Long-term", category: "Technology", angle: "Broad AI news hub." },
  { keyword: "business news", volume: 33100, difficulty: 93, cpc: 4.70, priority: "Long-term", category: "Business", angle: "Long-term topic authority." },
  { keyword: "technology news", volume: 40500, difficulty: 98, cpc: 3.25, priority: "Long-term", category: "Technology", angle: "Broad technology section." },
  { keyword: "finance news", volume: 60500, difficulty: 100, cpc: 5.20, priority: "Long-term", category: "Business", angle: "Long-term finance topic authority." },
  { keyword: "entertainment news", volume: 135000, difficulty: 100, cpc: 0.31, priority: "Long-term", category: "Entertainment", angle: "Entertainment coverage with a differentiated angle." },
  { keyword: "celebrity news", volume: 201000, difficulty: 100, cpc: 0.16, priority: "Long-term", category: "Entertainment", angle: "Prioritize only when there is a meaningful news angle." },
];

export const normalizeKeyword = (value) =>
  String(value || "").trim().toLocaleLowerCase("en-US").replace(/\s+/g, " ");
