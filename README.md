<picture>
  <source media="(prefers-color-scheme: dark)" srcset="readme-banner-dark.png" />
  <img src="readme-banner.png" alt="OpenSEOSuite: the site explorer showing clawnify.com's domain rank, referring domains, backlinks, organic keywords and traffic, how many keywords sit in each band of Google's results, and 12 months of organic traffic" width="100%" />
</picture>

# OpenSEOSuite: The Open-Source Ahrefs Alternative

[![Deploy with Clawnify](https://app.clawnify.com/deploy-button.svg)](https://app.clawnify.com/deploy?repo=clawnify/OpenSEOSuite)

Keyword research, any site's organic keywords, top pages, competitors and backlinks, content gap, link intersect, batch analysis, daily rank tracking and site audits. An open-source alternative to Ahrefs and Semrush that runs on your own [DataForSEO](https://dataforseo.com) account: you pay per request, usually a few cents a report, with no seat or subscription. Every report shows its cost before it runs and is saved, so opening it again is free.

An open-source app template provided by [Clawnify.com](https://clawnify.com).

## See it in action

Conceptual UI illustrations of the app's main capabilities, with fictional example data. Open an image to see the details.

| Find the keywords your rivals win | See the price before it runs |
|---|---|
| [![A content gap table of searches where two competitor sites rank in Google's top 20 and yours does not, with each competitor's position, in front of the competitor list with a third domain being typed](previews/content-gap.png)](previews/content-gap.png) | [![A dialog asking whether to fetch a report from DataForSEO for about $0.13, with the Spend button being clicked, in front of the app's log of every charge](previews/cost.png)](previews/cost.png) |
| **Track your rankings daily** | **Audit every page** |
| [![One tracked keyword's position now, best position and searches, with its position over 30 daily checks, in front of the list of tracked keywords](previews/rank-tracker.png)](previews/rank-tracker.png) | [![A site audit with its health score, errors and warnings and the issues by severity, in front of the site-wide checks such as HTTPS and sitemap](previews/site-audit.png)](previews/site-audit.png) |

## What it does

**Site explorer** (any domain)
- **Overview**: domain rank, referring domains, backlinks, organic keywords, estimated organic traffic and its value, how many keywords sit in each band of Google's results, and the 12-month traffic history.
- **Organic keywords**: every keyword the site ranks for, with position, volume, difficulty, cost per click, search intent, traffic and the ranking page. Filter by text or intent, sort any column.
- **Top pages** and **site structure**: the pages that bring the traffic, and traffic grouped by folder.
- **Competitors**: the sites that rank for the most of the same keywords.
- **Content gap**: keywords where your competitors are in Google's top 20 and you are not, with each competitor's position.
- **Backlinks**, **broken backlinks**, **referring domains** and **anchors**.
- **Link intersect**: sites that link to your competitors but not to you.

**Keywords explorer**
- Monthly searches, difficulty, cost per click, intent and the linking domains the top 10 have, with searches month by month.
- Who ranks now, the results page features (AI overview, people also ask, videos, ...), and the ranking history of the top sites.
- Matching terms, questions, related terms and ideas, grouped into **clusters** that one page can rank for together.

**Batch analysis**: paste up to 1,000 domains and compare their link strength, referring domains, organic keywords and traffic side by side.

**Rank tracker**: the keywords you choose, checked on Google daily or weekly, with every position kept, the best position, the ranking page and the results page of each check.

**Site audit**: a crawl of up to 25,000 pages (JavaScript rendering optional) that lists errors, warnings and notices, broken and outgoing links, pages search engines cannot index, duplicate titles and descriptions, and site-wide checks such as HTTPS, sitemap and robots.txt.

**Dashboard**: each of your sites with its traffic, keywords, referring domains and rank, a trend refreshed weekly, its tracked keyword positions and its audit score.

## What it costs

You pay DataForSEO directly, at their published prices. Some examples:

| Report | Cost |
|---|---|
| Site overview | about $0.04 |
| Organic keywords, 100 rows | about $0.02 (1,000 rows: $0.13) |
| Backlinks or referring domains, 100 rows | about $0.03 |
| Keyword overview | about $0.02 |
| Batch analysis, 1,000 domains | about $0.25 |
| Rank tracking, 200 keywords checked daily | about $3.60 a month |
| Site audit, 500 pages | about $0.08 (25,000 pages: $3.75) |

Most reports under a threshold you set ($0.50 by default) load as soon as you open them; the traffic history and batch analysis wait for a click. Anything over the threshold asks first. The app keeps a log of every charge.

## Honest limits

- Numbers are DataForSEO's. Traffic is an estimate from rankings and search volume, not measured visits, and the domain rank is DataForSEO's own 0 to 1,000 link score: it is not Ahrefs' Domain Rating and the two do not match.
- Organic search only: no estimate of traffic from other channels.
- Outgoing and broken links are listed for your own sites, through the audit. Other sites show their backlinks, not their outgoing links.
- Ranking history in the keywords explorer covers only the dates DataForSEO kept a snapshot of that results page.
- No content explorer, and no crawling of sites behind a login.

## Stack

| Layer | |
|---|---|
| UI | React 19, Tailwind CSS |
| API | Hono, typed OpenAPI routes |
| Database | SQLite |
| Data | DataForSEO (Labs, Backlinks, SERP and On-Page APIs) |
| Scheduling | Clawnify queue |

## Run it locally

```bash
pnpm install
pnpm dev        # UI on :5173, API on :8787
pnpm test
```

## License

MIT
